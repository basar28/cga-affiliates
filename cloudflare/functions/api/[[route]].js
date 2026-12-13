// Partner sign-in + live data API: /api/login, /api/setup, /api/data, /api/password, /api/admin
import { partnerData, adminData, pinFor, sameStr, lockPin, unlockPin, bxgyOffers } from '../_lib.js';

const ALLOW = [/^https:\/\/(?:[a-z0-9-]+\.)?curlygirlaccessories\.com$/, /^https:\/\/[a-z0-9-]+\.myshopify\.com$/, /^https:\/\/basar28\.github\.io$/, /^https:\/\/(?:[a-z0-9-]+\.)?cga-partners\.pages\.dev$/, /^http:\/\/localhost(:\d+)?$/];
function cors(req) {
  const o = req.headers.get('Origin') || '';
  return { 'Access-Control-Allow-Origin': ALLOW.some(r => r.test(o)) ? o : 'https://cga-partners.pages.dev', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
}
const out = (req, body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(req) } });

async function tooMany(env, key) { return (Number(await env.PARTNERS.get('f:' + key)) || 0) >= 8; }
async function fail(env, key) { const n = Number(await env.PARTNERS.get('f:' + key)) || 0; await env.PARTNERS.put('f:' + key, String(n + 1), { expirationTtl: 900 }); }

// Public, read-only: active automatic Buy X get Y offers whose gift is 100% free. Cached 60 s at the edge.
async function gifts(req, env) {
  const cache = caches.default, key = new Request('https://cga-partners.pages.dev/__gifts_v1');
  let r = await cache.match(key);
  if (!r) {
    try {
      const offers = await bxgyOffers(env);
      r = new Response(JSON.stringify({ ok: true, offers, at: Date.now() }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' } });
      await cache.put(key, r.clone());
    } catch (e) {
      return out(req, { ok: false, error: String(e.message || e).slice(0, 200) }, 502);
    }
  }
  const h = new Headers(r.headers); Object.entries(cors(req)).forEach(([k, v]) => h.set(k, v)); h.set('Cache-Control', 'public, max-age=60');
  return new Response(r.body, { status: 200, headers: h });
}

export async function onRequest({ request: req, env, params }) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
  if (req.method === 'GET' && (params.route || []).join('/') === 'gifts') return gifts(req, env);
  if (req.method !== 'POST') return out(req, { ok: true, service: 'CGA partners live' });
  if (!env.SHOPIFY_CLIENT_SECRET || !env.PARTNERS) return out(req, { error: 'The live service is not set up yet.' }, 503);
  const route = (params.route || []).join('/');
  let b; try { b = await req.json(); } catch { return out(req, { error: 'Bad request' }, 400); }

  try {
    if (route === 'admin') {
      if (!env.ADMIN_PASSWORD) return out(req, { error: 'Admin password is not set up yet.' }, 503);
      if (await tooMany(env, '_admin')) return out(req, { error: 'Too many tries. Please wait 15 minutes.' }, 429);
      if (!sameStr(b.password || '', env.ADMIN_PASSWORD)) { await fail(env, '_admin'); return out(req, { error: 'Wrong password.' }, 401); }
      return out(req, await adminData(env));
    }

    const code = String(b.code || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,40}$/.test(code)) return out(req, { error: 'Enter your code.' }, 400);
    if (await tooMany(env, code)) return out(req, { error: 'Too many tries. Please wait 15 minutes and try again.' }, 429);

    if (route === 'data') {            // signed-in refresh: code + PIN
      const pin = String(b.pin || '').trim().toUpperCase();
      if (!sameStr(pin, await pinFor(env, code))) { await fail(env, code); return out(req, { error: 'Please sign in again.' }, 401); }
      const d = await partnerData(env, code);
      return d ? out(req, { ok: true, pin, data: d }) : out(req, { error: "We couldn't find that code." }, 404);
    }

    if (route === 'setup') {           // first time, or forgot password
      const pin = String(b.pin || '').trim().toUpperCase(), pw = String(b.password || '');
      if (pw.length < 6) return out(req, { error: 'Choose a password with at least 6 characters.' }, 400);
      if (!sameStr(pin, await pinFor(env, code))) { await fail(env, code); return out(req, { error: 'That PIN is not right. Check your invite message.' }, 401); }
      const d = await partnerData(env, code);
      if (!d) return out(req, { error: "We couldn't find that code." }, 404);
      await env.PARTNERS.put('u:' + code, JSON.stringify(await lockPin(pw, pin)));
      return out(req, { ok: true, pin, data: d });
    }

    if (route === 'login') {
      const rec = await env.PARTNERS.get('u:' + code, 'json');
      if (!rec) return out(req, { error: 'No account yet for this code. Tap "First time here?" to create your password.', setup: true }, 404);
      const pin = await unlockPin(rec, String(b.password || ''));
      if (!pin) { await fail(env, code); return out(req, { error: 'Code or password is not right.' }, 401); }
      return out(req, { ok: true, pin, data: await partnerData(env, code) });
    }

    if (route === 'password') {
      const rec = await env.PARTNERS.get('u:' + code, 'json');
      const pin = rec && await unlockPin(rec, String(b.password || ''));
      if (!pin) { await fail(env, code); return out(req, { error: 'Your current password is not right.' }, 401); }
      const np = String(b.newPassword || '');
      if (np.length < 6) return out(req, { error: 'Choose a password with at least 6 characters.' }, 400);
      await env.PARTNERS.put('u:' + code, JSON.stringify(await lockPin(np, pin)));
      return out(req, { ok: true });
    }
  } catch (e) {
    return out(req, { error: 'Something went wrong. Please try again in a minute.', detail: String(e.message || e).slice(0, 200) }, 500);
  }
  return out(req, { error: 'Not found' }, 404);
}
