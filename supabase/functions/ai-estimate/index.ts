// Supabase Edge Function "ai-estimate" (Release 2, Sprint 4).
// Takes a food photo (or, later, a nutrition label photo) and asks Google Gemini (free tier)
// for the nutrition of one portion. Each person may use 20 answers per day (Bangkok date).
// Failed or unsure answers are not counted. The Gemini key lives only in the server secret GEMINI_API_KEY.
// Deployed with Verify JWT off; the person's login token is checked here instead.
import { createClient } from 'npm:@supabase/supabase-js@2';

const LIMIT = 20;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const bangkokDay = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

const PROMPTS: Record<string, string> = {
  meal: `You are a nutrition assistant for a Thai food diary. Look at the photo.
If it does not show food or drink, set is_food=false.
Otherwise name the dish in Thai (short, as a Thai person would type it), describe the portion you see in Thai
(e.g. "ประมาณ 1 จาน"), and estimate the nutrition of the WHOLE portion shown: kcal, protein g, carbs g, fat g.
Use typical Thai recipes and portion sizes. confidence = high, medium or low.`,
  label: `This is a photo of a food package. Read its nutrition facts label (Thai or English).
If no nutrition label is readable, set is_food=false.
Otherwise give the product name in Thai if shown (else as printed), the serving in Thai
(e.g. "1 ซอง (30 g)"), and kcal, protein g, carbs g, fat g for ONE serving as printed. confidence = high, medium or low.`,
};
// Answer format, asked for in words (works on every model, unlike a strict schema).
const FORMAT = `Answer with JSON only, exactly these keys:
{"is_food": true|false, "name": string, "portion": string, "kcal": number, "protein": number, "carbs": number, "fat": number, "confidence": "high"|"medium"|"low"}`;

// Free-tier models, tried in order until one answers. GEMINI_MODEL (server secret) can put one first.
// Checked 2026-12-03 with the ai-check workflow: 2.5 models are closed to new keys; the "latest" aliases
// follow Google's current free models. The model that last worked is tried first.
const API = 'https://generativelanguage.googleapis.com/v1beta';
const MODELS = ['gemini-flash-latest', 'gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
let lastGood = '';
async function ask(key: string, kind: string, image: string, mime: string) {
  const extra = Deno.env.get('GEMINI_MODEL');
  const order = [...new Set([lastGood, extra, ...MODELS].filter(Boolean) as string[])];
  let busy = false;
  for (const model of order.slice(0, 5)) {
    const r = await fetch(`${API}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: mime, data: image } }, { text: `${PROMPTS[kind]}\n${FORMAT}` }] }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
      }),
    });
    if (!r.ok) {
      if (r.status === 429 || r.status === 503) busy = true;
      console.error('gemini', model, r.status, (await r.text()).slice(0, 200));
      continue; // try the next model
    }
    const body = await r.json();
    const text = body?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '';
    const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
    try { const answer = JSON.parse(json); lastGood = model; return { model, answer }; }
    catch { console.error('gemini', model, 'not JSON', text.slice(0, 200)); }
  }
  return { error: busy ? 'ai_busy' : 'ai_failed' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'unknown' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: who } = await admin.auth.getUser(token);
  if (!who?.user) return reply({ error: 'signed_out' }, 401);
  const user = who.user.id, day = bangkokDay();

  const { data: row } = await admin.from('ai_usage').select('count').eq('user_id', user).eq('day', day).maybeSingle();
  const used = row?.count || 0;
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  if (body.usage) return reply({ used, limit: LIMIT });
  if (used >= LIMIT) return reply({ error: 'quota', used, limit: LIMIT });

  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) return reply({ error: 'not_configured', used, limit: LIMIT });
  const kind = body.kind === 'label' ? 'label' : 'meal';
  const image = String(body.image || '').replace(/^data:[^,]+,/, '');
  if (!image || image.length > 7_000_000) return reply({ error: 'bad_image', used, limit: LIMIT });

  const res: any = await ask(key, kind, image, String(body.mime || 'image/jpeg'));
  if (res.error) return reply({ error: res.error, used, limit: LIMIT });
  const a = res.answer || {};
  const n = (v: unknown) => Math.max(0, Math.round((Number(v) || 0) * 10) / 10);
  if (!a.is_food || !(n(a.kcal) > 0)) return reply({ error: kind === 'label' ? 'no_label' : 'not_food', used, limit: LIMIT });
  if (a.confidence === 'low') return reply({ error: 'unsure', used, limit: LIMIT, guess: String(a.name || '') });

  const { data: count, error } = await admin.rpc('ai_use', { p_user: user, p_day: day, p_limit: LIMIT });
  if (error) { console.error('ai_use', error.message); return reply({ error: 'ai_failed', used, limit: LIMIT }); }
  if (count == null) return reply({ error: 'quota', used: LIMIT, limit: LIMIT });
  return reply({
    used: count, limit: LIMIT, model: res.model,
    result: { name: String(a.name || '').slice(0, 60), portion: String(a.portion || '').slice(0, 60),
      kcal: n(a.kcal), protein: n(a.protein), carbs: n(a.carbs), fat: n(a.fat), confidence: a.confidence },
  });
});
