'use client';
import { useEffect, useState, useRef, useCallback } from 'react';
import { db } from '../lib/supabase';

export default function Page() {
  const [user, setUser] = useState(undefined);
  useEffect(() => {
    db.auth.getSession().then(({ data }) => setUser(data.session?.user || null));
    const { data } = db.auth.onAuthStateChange((_, s) => setUser(s?.user || null));
    return () => data.subscription.unsubscribe();
  }, []);
  if (user === undefined) return null;
  return user ? <Chat key={user.id} me={user} /> : <Login />;
}

function Login() {
  const [id, setId] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function go(mode) {
    setBusy(true); setMsg('');
    try {
      const r = await fetch('/api/auth', { method: 'POST', body: JSON.stringify({ mode, id, pin }) });
      const d = await r.json();
      if (d.error) setMsg(d.error); else await db.auth.setSession(d.session);
    } catch { setMsg('Gagal terhubung ke server.'); }
    setBusy(false);
  }
  return (
    <form className="login" onSubmit={e => { e.preventDefault(); go('masuk'); }}>
      <h1>Chathis</h1>
      <input placeholder="ID" value={id} maxLength={8} autoCapitalize="none" onChange={e => setId(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))} />
      <input placeholder="PIN" type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} />
      <button disabled={busy}>Masuk</button>
      <button type="button" className="soft" disabled={busy} onClick={() => go('daftar')}>Daftar</button>
      <p role="alert">{msg}</p>
    </form>
  );
}

// Perkecil gambar jadi maksimal 256px sebelum diunggah
async function shrink(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 256 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale) || 1;
  c.height = Math.round(img.height * scale) || 1;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/webp', 0.8));
}

// Ambil gambar dari penyimpanan privat lewat link sementara
function Sticker({ path, blur }) {
  const [url, setUrl] = useState(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    db.storage.from('media').createSignedUrl(path, 3600).then(({ data }) => setUrl(data?.signedUrl || null));
  }, [path]);
  const hidden = blur && !shown;
  return (
    <span className={hidden ? 'img blur' : 'img'} onClick={() => setShown(true)}>
      {url && <img src={url} alt="stiker" />}
      {hidden && <small>Ketuk untuk melihat</small>}
    </span>
  );
}

function Chat({ me }) {
  const [list, setList] = useState([]);
  const [peer, setPeer] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [blocked, setBlocked] = useState([]);
  const [text, setText] = useState('');
  const [find, setFind] = useState('');
  const [reply, setReply] = useState(null);
  const [menu, setMenu] = useState(null);
  const input = useRef(null);
  const [stickers, setStickers] = useState(null);
  const [perm, setPerm] = useState(() => window.Notification?.permission);
  const end = useRef(null);
  const current = useRef(null);
  const myId = me.email.split('@')[0];

  const load = useCallback(async () => {
    const { data = [] } = await db.from('messages').select('*').order('id', { ascending: false }).limit(1000);
    const last = new Map();
    (data || []).forEach(m => { const o = m.sender === me.id ? m.receiver : m.sender; if (!last.has(o)) last.set(o, m.body); });
    const { data: p } = await db.from('profiles').select('*').in('id', [...last.keys()]);
    setList([...last].map(([id, body]) => ({ id, body, username: p?.find(x => x.id === id)?.username })));
    const { data: b } = await db.from('blocks').select('blocked');
    setBlocked((b || []).map(x => x.blocked));
    const c = current.current;
    if (c) {
      const r = await db.from('messages').select('*').or(`sender.eq.${c},receiver.eq.${c}`).order('id', { ascending: false }).limit(500);
      if (current.current === c) setMsgs((r.data || []).reverse());
    }
  }, [me.id]);

  useEffect(() => {
    load();
    async function incoming({ new: m }) {
      load();
      if (m.sender === me.id || (!document.hidden && current.current === m.sender)) return;
      if (window.Notification?.permission !== 'granted') return;
      const { data: p } = await db.from('profiles').select('*').eq('id', m.sender).single();
      if (!p) return;
      const reg = await navigator.serviceWorker?.getRegistration();
      reg?.showNotification('@' + p.username, { body: m.image ? 'Mengirim stiker' : m.body, tag: m.sender, renotify: true, data: p });
    }
    const ch = db.channel('pesan').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, incoming).subscribe();
    window.addEventListener('focus', load);
    // Service worker dibutuhkan agar notif muncul di Android
    navigator.serviceWorker?.register('/sw.js');
    const clicked = e => { if (current.current !== e.data.id) open(e.data); };
    navigator.serviceWorker?.addEventListener('message', clicked);
    return () => { db.removeChannel(ch); window.removeEventListener('focus', load); navigator.serviceWorker?.removeEventListener('message', clicked); };
  }, [load]);
  useEffect(() => { end.current?.scrollIntoView(); }, [msgs]);

  function open(p) { current.current = p?.id || null; setPeer(p); setMsgs([]); setText(''); setReply(null); setMenu(null); setStickers(null); load(); }
  async function search(e) {
    e.preventDefault();
    const { data } = await db.rpc('find_user', { u: find.replace('@', '').trim().toLowerCase() });
    if (data?.[0]) { setFind(''); open(data[0]); } else alert('ID tidak ditemukan.');
  }
  async function post(body, image) {
    const row = { sender: me.id, receiver: peer.id, body, reply_to: reply?.id || null };
    if (image) row.image = image;
    const { error } = await db.from('messages').insert(row);
    if (error) { alert('Pesan tidak terkirim. Mungkin salah satu pihak memblokir.'); return false; }
    setReply(null); load(); return true;
  }
  async function send(e) {
    e.preventDefault();
    const body = text.trim();
    if (body && await post(body)) setText('');
  }
  const folder = me.id + '/stiker';
  async function loadStickers() {
    const { data } = await db.storage.from('media').list(folder, { limit: 100, sortBy: { column: 'created_at', order: 'desc' } });
    setStickers((data || []).map(f => folder + '/' + f.name));
  }
  async function addSticker(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const blob = await shrink(file);
      const name = folder + '/' + Date.now() + (blob.type === 'image/webp' ? '.webp' : '.png');
      const { error } = await db.storage.from('media').upload(name, blob, { contentType: blob.type });
      if (error) throw error;
      loadStickers();
    } catch { alert('Stiker gagal ditambahkan. Coba gambar JPG atau PNG.'); }
  }
  async function sendSticker(path) {
    if (await post('[stiker]', path)) setStickers(null);
  }
  const newPeer = !msgs.some(m => m.sender === me.id);
  const who = m => m.sender === me.id ? 'Kamu' : '@' + peer.username;
  function quote(id) {
    const q = msgs.find(x => x.id === id);
    return <div className="quote">{q ? <><b>{who(q)}</b><span>{q.body}</span></> : <span>Pesan lama</span>}</div>;
  }
  const isBlocked = peer && blocked.includes(peer.id);
  async function block() {
    if (isBlocked) await db.from('blocks').delete().eq('blocked', peer.id);
    else if (confirm('Blokir @' + peer.username + '?')) await db.from('blocks').insert({ blocker: me.id, blocked: peer.id });
    load();
  }
  async function report() {
    const reason = prompt('Alasan melapor:');
    if (!reason) return;
    const { error } = await db.from('reports').insert({ reporter: me.id, reported: peer.id, reason: reason.slice(0, 500) });
    alert(error ? 'Laporan gagal.' : 'Laporan terkirim.');
  }

  return (
    <main className={peer ? 'app open' : 'app'}>
      <aside>
        <header><b>@{myId}</b>{perm === 'default' && <button className="soft" onClick={() => Notification.requestPermission().then(setPerm)}>Aktifkan notif</button>}<button className="soft" onClick={() => db.auth.signOut()}>Keluar</button></header>
        <form onSubmit={search}><input placeholder="Cari ID" value={find} onChange={e => setFind(e.target.value)} /><button>Cari</button></form>
        <nav>
          {list.map(c => <button key={c.id} className={peer?.id === c.id ? 'on' : ''} onClick={() => open(c)}><b>@{c.username}</b><span>{c.body}</span></button>)}
          {!list.length && <p>Belum ada chat. Cari ID teman untuk mulai.</p>}
        </nav>
      </aside>
      {peer ? (
        <section>
          <header>
            <button className="soft back" onClick={() => open(null)}>Kembali</button>
            <b>@{peer.username}</b>
            <button className="soft" onClick={block}>{isBlocked ? 'Buka blokir' : 'Blokir'}</button>
            <button className="soft" onClick={report}>Lapor</button>
          </header>
          <div className="msgs">
            {msgs.map(m => (
              <div key={m.id} className={(m.sender === me.id ? 'bubble mine' : 'bubble') + (m.image ? ' sticker' : '')}>
                {m.reply_to && quote(m.reply_to)}
                {m.image ? <Sticker path={m.image} blur={m.sender !== me.id && newPeer} /> : m.body}
                <button type="button" className="more" aria-label="Opsi pesan" onClick={() => setMenu(menu === m.id ? null : m.id)} />
                {menu === m.id && <button type="button" className="menu" onClick={() => { setReply(m); setMenu(null); input.current?.focus(); }}>Balas</button>}
              </div>
            ))}
            <div ref={end} />
          </div>
          {stickers && (
            <div className="stickers">
              <label className="add">+<input type="file" accept="image/*" hidden onChange={addSticker} /></label>
              {stickers.map(p => <button type="button" key={p} onClick={() => sendSticker(p)}><Sticker path={p} /></button>)}
            </div>
          )}
          <div className="emoji"><button type="button" className="soft" onClick={() => stickers ? setStickers(null) : loadStickers()}>Stiker</button>{['😀', '😂', '🥰', '😢', '👍', '🙏', '❤️', '🔥'].map(x => <button key={x} onClick={() => setText(t => t + x)}>{x}</button>)}</div>
          {reply && (
            <div className="replying">
              <div className="quote"><b>Membalas {who(reply)}</b><span>{reply.body}</span></div>
              <button type="button" className="soft" onClick={() => setReply(null)}>Batal</button>
            </div>
          )}
          <form onSubmit={send}><input ref={input} placeholder="Tulis pesan" maxLength={2000} value={text} onChange={e => setText(e.target.value)} /><button>Kirim</button></form>
        </section>
      ) : <section className="empty">Pilih chat atau cari ID.</section>}
    </main>
  );
}