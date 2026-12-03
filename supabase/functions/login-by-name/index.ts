// Supabase Edge Function "login-by-name" (Release 2, Sprint 2).
// Logs in with a display name + password without ever sending anyone's email to the browser.
// Settings: Verify JWT = OFF (the app calls it before anyone is logged in).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'unknown' }, 405);
  let name = '', password = '';
  try { ({ name, password } = await req.json()); } catch { return reply({ error: 'bad_login' }); }
  if (!name || !password) return reply({ error: 'bad_login' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, key, opts);

  const { data: profile } = await admin.from('profiles').select('email').eq('name_key', String(name).trim().toLowerCase()).maybeSingle();
  if (!profile) return reply({ error: 'bad_login' }); // same answer as a wrong password

  const { data, error } = await createClient(url, key, opts).auth.signInWithPassword({ email: profile.email, password });
  if (error) {
    const m = `${error.code ?? ''} ${error.message}`;
    return reply({ error: /not.confirmed/i.test(m) ? 'not_confirmed' : 'bad_login' });
  }
  return reply({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
});
