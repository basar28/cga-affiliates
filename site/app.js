// Shared helpers for the partner pages. Decryption must match scripts/sync.mjs.
window.CGA = (() => {
  const dec = new TextDecoder(), enc = new TextEncoder();
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function open(box, password) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(box.salt), iterations: box.iterations, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.data));
    return JSON.parse(dec.decode(pt));
  }
  async function get(path) {
    const r = await fetch(path + '?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('not found');
    return r.json();
  }
  const money = (n, cur = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency: cur }).format(n || 0);
  const day = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const ago = iso => {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    return m < 2 ? 'just now' : m < 90 ? m + ' min ago' : Math.round(m / 60) + ' h ago';
  };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const label = { confirmed: 'Earned', pending: 'Pending', cancelled: 'Cancelled' };
  const save = (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v) } catch (e) {} };
  const load = k => { try { return sessionStorage.getItem(k) } catch (e) { return null } };
  // remembered on this device (installed app stays signed in)
  const keep = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch (e) {} };
  const recall = k => { try { return localStorage.getItem(k) } catch (e) { return null } };
  // Android app bridge (see android/), falls back to the browser
  const bridge = window.CGAApp;
  const inApp = !!bridge;
  async function copy(text) {
    if (bridge) { try { bridge.copy(text); return true } catch (e) {} }
    try { await navigator.clipboard.writeText(text); return true } catch (e) {}
    try { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok } catch (e) { return false }
  }
  function download(name, text, type) {
    if (bridge) { try { bridge.save(name, text, type); return } catch (e) {} }
    const u = URL.createObjectURL(new Blob([text], { type })), l = document.createElement('a');
    l.href = u; l.download = name; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000);
  }
  // Live API (Cloudflare Pages). Same origin on cga-partners.pages.dev, absolute elsewhere.
  const API = location.hostname.endsWith('cga-partners.pages.dev') ? '/api/' : 'https://cga-partners.pages.dev/api/';
  async function api(path, body) {
    const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Something went wrong.'); e.status = r.status; e.setup = j.setup; throw e; }
    return j;
  }
  return { open, get, money, day, ago, esc, label, save, load, keep, recall, copy, download, inApp, api };
})();
