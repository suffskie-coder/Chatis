import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const opt = { auth: { persistSession: false } };
const fail = (error) => Response.json({ error }, { status: 400 });

export async function POST(req) {
  const { mode, id, pin } = await req.json();
  if (!/^[a-z0-9]{5,8}$/.test(id) || !/^\d{4}$/.test(pin)) return fail('ID 5-8 huruf kecil/angka, PIN 4 angka.');
  const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, opt);
  const email = `${id}@chathis.example.com`;
  const password = crypto.createHmac('sha256', process.env.PIN_SECRET).update(id).digest('hex');

  if (mode === 'daftar') {
    if (/^(\d)\1{3}$/.test(pin) || ['1234', '4321', '0123'].includes(pin)) return fail('PIN terlalu mudah ditebak.');
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) return fail('Gagal daftar. ID mungkin sudah dipakai.');
    const a = await admin.from('profiles').insert({ id: data.user.id, username: id });
    const b = a.error || await admin.from('secrets').insert({ username: id, pin_hash: await bcrypt.hash(pin, 10) });
    if (a.error || b.error) {
      console.error(a.error || b.error);
      await admin.auth.admin.deleteUser(data.user.id);
      return fail('Gagal daftar. Coba lagi.');
    }
  } else {
    const { data: hash, error } = await admin.rpc('take_attempt', { u: id });
    if (error) return fail('Server bermasalah.');
    if (hash === 'LOCKED') return fail('Terlalu banyak salah. Coba lagi 15 menit.');
    if (!hash || !(await bcrypt.compare(pin, hash))) return fail('ID atau PIN salah.');
    await admin.from('secrets').update({ fails: 0, locked_until: null }).eq('username', id);
  }
  const pub = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_KEY, opt);
  const { data, error } = await pub.auth.signInWithPassword({ email, password });
  if (error) return fail('Gagal masuk.');
  return Response.json({ session: data.session });
}
