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
    const ch = db.channel('pesan').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, load).subscribe();
    window.addEventListener('focus', load);
    return () => { db.removeChannel(ch); window.removeEventListener('focus', load); };
  }, [load]);
  useEffect(() => { end.current?.scrollIntoView(); }, [msgs]);

  function open(p) { current.current = p?.id || null; setPeer(p); setMsgs([]); setText(''); setReply(null); setMenu(null); load(); }
  async function search(e) {
    e.preventDefault();
    const { data } = await db.rpc('find_user', { u: find.replace('@', '').trim().toLowerCase() });
    if (data?.[0]) { setFind(''); open(data[0]); } else alert('ID tidak ditemukan.');
  }
  async function send(e) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    const { error } = await db.from('messages').insert({ sender: me.id, receiver: peer.id, body, reply_to: reply?.id || null });
    if (error) alert('Pesan tidak terkirim. Mungkin salah satu pihak memblokir.'); else { setText(''); setReply(null); load(); }
  }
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
        <header><b>@{myId}</b><button className="soft" onClick={() => db.auth.signOut()}>Keluar</button></header>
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
              <div key={m.id} className={m.sender === me.id ? 'bubble mine' : 'bubble'}>
                {m.reply_to && quote(m.reply_to)}
                {m.body}
                <button type="button" className="more" aria-label="Opsi pesan" onClick={() => setMenu(menu === m.id ? null : m.id)} />
                {menu === m.id && <button type="button" className="menu" onClick={() => { setReply(m); setMenu(null); input.current?.focus(); }}>Balas</button>}
              </div>
            ))}
            <div ref={end} />
          </div>
          <div className="emoji">{['😀', '😂', '🥰', '😢', '👍', '🙏', '❤️', '🔥'].map(x => <button key={x} onClick={() => setText(t => t + x)}>{x}</button>)}</div>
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