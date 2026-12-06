// CGA partner sign-in server (Cloudflare Worker, free plan).
// Stores each partner's own password. Needs a KV namespace bound as PARTNERS.
// Partners prove who they are the first time with the PIN from their invite;
// after that they use their discount code + their own password.
const DATA = 'https://basar28.github.io/cga-affiliates/data/index.json';
const ALLOW = [/^https:\/\/(www\.)?curlygirlaccessories\.com$/, /^https:\/\/[a-z0-9-]+\.myshopify\.com$/, /^https:\/\/basar28\.github\.io$/, /^http:\/\/localhost(:\d+)?$/];
const ITER = 10000;
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

function cors(req) {
  const o = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOW.some(r => r.test(o)) ? o : 'https://curlygirlaccessories.com',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}
const json = (req, body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(req) } });

async function pbkdf(secret, salt, bits) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, k, bits));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
async function aes(keyBytes, usage) {
  return crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, [usage]);
}

// One PBKDF2 gives both the password check (first 32 bytes) and the key that locks the PIN (last 32).
async function lockPin(password, pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const d = await pbkdf(password, salt, 512);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(d.slice(32), 'encrypt'), enc.encode(pin));
  return { salt: b64(salt), check: b64(d.slice(0, 32)), iv: b64(iv), pin: b64(ct), at: Date.now() };
}
async function unlockPin(rec, password) {
  const d = await pbkdf(password, unb64(rec.salt), 512);
  if (!same(d.slice(0, 32), unb64(rec.check))) return null;
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, await aes(d.slice(32), 'decrypt'), unb64(rec.pin));
  return new TextDecoder().decode(pt);
}

async function pinIsRight(code, pin) {
  const r = await fetch(DATA + '?t=' + Date.now(), { cf: { cacheTtl: 0 } });
  if (!r.ok) throw new Error('data');
  const idx = await r.json();
  const v = idx.verify?.[code];
  if (!v) return 'nocode';
  const h = await pbkdf(pin, unb64(v.s), 256);
  return same(h, unb64(v.h)) ? 'ok' : 'bad';
}

// Simple brute-force guard: 8 wrong tries per code per 15 minutes.
async function tooMany(env, code) {
  const n = Number(await env.PARTNERS.get('f:' + code)) || 0;
  return n >= 8;
}
async function fail(env, code) {
  const n = Number(await env.PARTNERS.get('f:' + code)) || 0;
  await env.PARTNERS.put('f:' + code, String(n + 1), { expirationTtl: 900 });
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
    const url = new URL(req.url);
    if (req.method !== 'POST') return json(req, { ok: true, service: 'CGA partners' });
    let b;
    try { b = await req.json(); } catch { return json(req, { error: 'Bad request' }, 400); }
    const code = String(b.code || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,40}$/.test(code)) return json(req, { error: 'Enter your code.' }, 400);
    if (await tooMany(env, code)) return json(req, { error: 'Too many tries. Please wait 15 minutes and try again.' }, 429);

    try {
      if (url.pathname === '/status') {
        return json(req, { claimed: !!(await env.PARTNERS.get('u:' + code)) });
      }

      if (url.pathname === '/setup') {           // first time, or "forgot password"
        const pin = String(b.pin || '').trim().toUpperCase();
        const pw = String(b.password || '');
        if (pw.length < 6) return json(req, { error: 'Choose a password with at least 6 characters.' }, 400);
        const r = await pinIsRight(code, pin);
        if (r === 'nocode') { await fail(env, code); return json(req, { error: "We couldn't find that code." }, 404); }
        if (r !== 'ok') { await fail(env, code); return json(req, { error: 'That PIN is not right. Check your invite message.' }, 401); }
        await env.PARTNERS.put('u:' + code, JSON.stringify(await lockPin(pw, pin)));
        return json(req, { ok: true, pin });
      }

      if (url.pathname === '/login') {
        const rec = JSON.parse((await env.PARTNERS.get('u:' + code)) || 'null');
        if (!rec) return json(req, { error: 'No account yet for this code. Tap "First time here?" to create your password.', setup: true }, 404);
        const pin = await unlockPin(rec, String(b.password || ''));
        if (!pin) { await fail(env, code); return json(req, { error: 'Code or password is not right.' }, 401); }
        return json(req, { ok: true, pin });
      }

      if (url.pathname === '/password') {        // change password while signed in
        const rec = JSON.parse((await env.PARTNERS.get('u:' + code)) || 'null');
        const pin = rec && await unlockPin(rec, String(b.password || ''));
        if (!pin) { await fail(env, code); return json(req, { error: 'Your current password is not right.' }, 401); }
        const np = String(b.newPassword || '');
        if (np.length < 6) return json(req, { error: 'Choose a password with at least 6 characters.' }, 400);
        await env.PARTNERS.put('u:' + code, JSON.stringify(await lockPin(np, pin)));
        return json(req, { ok: true });
      }
    } catch (e) {
      return json(req, { error: 'Something went wrong. Please try again in a minute.' }, 500);
    }
    return json(req, { error: 'Not found' }, 404);
  },
};
