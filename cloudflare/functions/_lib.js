// Live partner data straight from Shopify (no waiting for the hourly build).
// Env: SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, ADMIN_PASSWORD, optional PIN_SECRET; KV binding PARTNERS.
const REPO_RAW = 'https://raw.githubusercontent.com/basar28/cga-affiliates/main/';
const enc = new TextEncoder();
export const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const r2 = n => Math.round(n * 100) / 100;
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// ---------- repo files (config, partner list, payments) ----------
async function raw(path) {
  const r = await fetch(REPO_RAW + path + '?t=' + Math.floor(Date.now() / 30000), { cf: { cacheTtl: 30 } });
  if (!r.ok) throw new Error('repo ' + path);
  return r.text();
}
function parseCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const keys = head.split(',').map(s => s.trim());
  return lines.filter(l => l.trim()).map(l => {
    const cells = l.split(','), o = {};
    keys.forEach((k, i) => { o[k] = (k === 'note' ? cells.slice(i).join(',') : cells[i] || '').trim(); });
    return o;
  });
}
export async function repo() {
  const [cfg, aff, pay] = await Promise.all([raw('config.json'), raw('affiliates.json'), raw('payouts.csv')]);
  return { cfg: JSON.parse(cfg), affiliates: JSON.parse(aff), payouts: parseCsv(pay) };
}

// ---------- Shopify ----------
async function token(env, cfg) {
  const cached = await env.PARTNERS.get('t:shopify3', 'json');
  if (cached && cached.exp > Date.now() + 60000) return cached.token;
  const r = await fetch(`https://${cfg.shop}/admin/oauth/access_token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.SHOPIFY_CLIENT_ID, client_secret: env.SHOPIFY_CLIENT_SECRET }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error('shopify token ' + r.status);
  const ttl = Math.max(300, (j.expires_in || 3600) - 300);
  await env.PARTNERS.put('t:shopify3', JSON.stringify({ token: j.access_token, exp: Date.now() + ttl * 1000 }), { expirationTtl: ttl });
  return j.access_token;
}
async function gql(env, cfg, query, variables) {
  const t = await token(env, cfg);
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`https://${cfg.shop}/admin/api/${cfg.apiVersion}/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': t }, body: JSON.stringify({ query, variables }),
    });
    const j = await r.json();
    if (r.status === 429 || j.errors?.some?.(e => e.extensions?.code === 'THROTTLED')) { await new Promise(s => setTimeout(s, 1000 * (i + 1))); continue; }
    if (j.errors) throw new Error(JSON.stringify(j.errors).slice(0, 300));
    return j.data;
  }
  throw new Error('throttled');
}
const ORDERS = `query($q:String!,$after:String){orders(first:250,after:$after,query:$q,sortKey:CREATED_AT,reverse:true){
  pageInfo{hasNextPage endCursor}
  nodes{name createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus discountCodes currentSubtotalPriceSet{shopMoney{amount}}}}}`;
async function orders(env, cfg, extra) {
  const out = []; let after = null;
  const q = `created_at:>=${cfg.start}` + (extra ? ' ' + extra : '');
  do {
    const d = await gql(env, cfg, ORDERS, { q, after });
    out.push(...d.orders.nodes);
    after = d.orders.pageInfo.hasNextPage ? d.orders.pageInfo.endCursor : null;
  } while (after);
  return out;
}
const DISCOUNTS = `query($after:String){discountNodes(first:100,after:$after){pageInfo{hasNextPage endCursor}
  nodes{discount{__typename
    ... on DiscountCodeBasic{status codes(first:20){nodes{code}}}
    ... on DiscountCodeBxgy{status codes(first:20){nodes{code}}}
    ... on DiscountCodeFreeShipping{status codes(first:20){nodes{code}}}
    ... on DiscountCodeApp{status codes(first:20){nodes{code}}}}}}}`;
// Shopify codes matching the pattern (default "ends in 10"), cached for 5 minutes.
async function shopifyCodes(env, cfg) {
  const c = await env.PARTNERS.get('c:codes', 'json');
  if (c) return c;
  const re = new RegExp(cfg.autoAddPattern || '10$', 'i'), found = {};
  let after = null;
  do {
    const d = await gql(env, cfg, DISCOUNTS, { after });
    for (const n of d.discountNodes.nodes) for (const x of n.discount?.codes?.nodes || []) {
      const code = x.code.trim().toLowerCase();
      if (re.test(code)) found[code] = found[code] || n.discount.status === 'ACTIVE' || n.discount.status === 'SCHEDULED';
    }
    after = d.discountNodes.pageInfo.hasNextPage ? d.discountNodes.pageInfo.endCursor : null;
  } while (after);
  await env.PARTNERS.put('c:codes', JSON.stringify(found), { expirationTtl: 300 });
  return found;
}
export async function partnerList(env, R) {
  const list = R.affiliates.map(a => ({ ...a, code: a.code.toLowerCase() }));
  if (R.cfg.autoAdd === false) return list;
  try {
    const have = new Set(list.map(a => a.code));
    for (const [code, active] of Object.entries(await shopifyCodes(env, R.cfg))) {
      if (have.has(code)) continue;
      const base = code.replace(/\d+$/, '') || code;
      list.push({ code, name: base[0].toUpperCase() + base.slice(1), rate: R.cfg.defaultRate ?? 0.1, active, auto: true });
    }
  } catch (e) {}
  return list;
}

// ---------- commission rules (same as scripts/sync.mjs) ----------
function statusOf(o) {
  if (o.test || o.cancelledAt) return 'cancelled';
  const f = o.displayFinancialStatus;
  if (f === 'REFUNDED' || f === 'VOIDED') return 'cancelled';
  if (f === 'PAID' || f === 'PARTIALLY_REFUNDED' || f === 'PARTIALLY_PAID') return 'confirmed';
  return 'pending';
}
export function build(list, ords, payouts, cfg) {
  const by = new Map(list.map(a => [a.code, []]));
  for (const o of ords) for (const c of o.discountCodes || []) {
    const k = String(c).toLowerCase(); if (!by.has(k)) continue;
    const a = list.find(x => x.code === k), sub = Number(o.currentSubtotalPriceSet?.shopMoney?.amount || 0), status = statusOf(o);
    if (status === 'cancelled') break;   // cancelled, voided, fully refunded or test: removed completely
    by.get(k).push({ order: o.name, date: o.createdAt, subtotal: r2(sub), commission: status === 'cancelled' ? 0 : r2(sub * (a.rate ?? 0.1)), status, delivery: o.displayFulfillmentStatus });
    break;
  }
  return list.map(a => {
    const l = by.get(a.code).sort((x, y) => y.date.localeCompare(x.date));
    const pl = payouts.filter(p => p.code.toLowerCase() === a.code).map(p => ({ date: p.date, amount: r2(Number(p.amount) || 0), note: p.note || '' }));
    const confirmed = r2(l.filter(x => x.status === 'confirmed').reduce((s, x) => s + x.commission, 0));
    const pending = r2(l.filter(x => x.status === 'pending').reduce((s, x) => s + x.commission, 0));
    const paid = r2(pl.reduce((s, p) => s + p.amount, 0));
    return {
      code: a.code, name: a.name, rate: a.rate ?? 0.1, active: a.active !== false, auto: !!a.auto,
      orders: l.filter(x => x.status !== 'cancelled').length,
      sales: r2(l.filter(x => x.status === 'confirmed').reduce((s, x) => s + x.subtotal, 0)),
      confirmed, pending, paid, balance: r2(confirmed - paid), list: l, payouts: pl,
      updated: new Date().toISOString(), start: cfg.start, currency: cfg.currency, live: true,
    };
  });
}
export async function partnerData(env, code) {
  const R = await repo();
  const list = await partnerList(env, R);
  const a = list.find(x => x.code === code);
  if (!a) return null;
  const ords = await orders(env, R.cfg, `discount_code:${code}`);
  return build([a], ords, R.payouts, R.cfg)[0];
}
export async function adminData(env) {
  const R = await repo();
  const list = await partnerList(env, R);
  const data = build(list, await orders(env, R.cfg), R.payouts, R.cfg);
  for (const a of data) {
    a.pin = await pinFor(env, a.code);
    a.link = `${R.cfg.partnerUrl || R.cfg.siteUrl}?c=${encodeURIComponent(a.code)}#login`;
  }
  return { updated: new Date().toISOString(), start: R.cfg.start, currency: R.cfg.currency, affiliates: data, live: true };
}

// ---------- PINs + passwords (compatible with scripts/sync.mjs and worker/worker.js) ----------
async function hmac(secret, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
export async function pinFor(env, code) {
  const h = await hmac(env.PIN_SECRET || env.SHOPIFY_CLIENT_SECRET, 'pin:' + code.toLowerCase());
  return Array.from(h.slice(0, 8), b => ALPHA[b % ALPHA.length]).join('');
}
export function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export const sameStr = (a, b) => same(enc.encode(String(a)), enc.encode(String(b)));
async function pbkdf(secret, salt, bits) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' }, k, bits));
}
const aes = (k, u) => crypto.subtle.importKey('raw', k, 'AES-GCM', false, [u]);
export async function lockPin(password, pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const d = await pbkdf(password, salt, 512);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(d.slice(32), 'encrypt'), enc.encode(pin));
  return { salt: b64(salt), check: b64(d.slice(0, 32)), iv: b64(iv), pin: b64(ct), at: Date.now() };
}
export async function unlockPin(rec, password) {
  const d = await pbkdf(password, unb64(rec.salt), 512);
  if (!same(d.slice(0, 32), unb64(rec.check))) return null;
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, await aes(d.slice(32), 'decrypt'), unb64(rec.pin)));
}

// ---------- live Buy X get Y offers for the storefront (free-gift auto-add) ----------
const BXGY = `query($after:String){discountNodes(first:50,after:$after,query:"status:active AND method:automatic AND type:bxgy"){pageInfo{hasNextPage endCursor}
  nodes{id discount{__typename ... on DiscountAutomaticBxgy{title context{__typename} usesPerOrderLimit
    customerBuys{value{__typename ... on DiscountQuantity{quantity} ... on DiscountPurchaseAmount{amount}}
      items{__typename ... on DiscountProducts{products(first:250){nodes{legacyResourceId}} productVariants(first:250){nodes{legacyResourceId}}} ... on DiscountCollections{collections(first:50){nodes{handle}}}}}
    customerGets{value{__typename ... on DiscountOnQuantity{quantity{quantity} effect{__typename ... on DiscountPercentage{percentage}}}}
      items{__typename ... on DiscountProducts{products(first:50){nodes{legacyResourceId}} productVariants(first:100){nodes{legacyResourceId}}} ... on DiscountCollections{collections(first:10){nodes{handle}}}}}}}}}}`;
const itemSet = it => ({
  products: (it?.products?.nodes || []).map(n => +n.legacyResourceId),
  variants: (it?.productVariants?.nodes || []).map(n => +n.legacyResourceId),
  collections: (it?.collections?.nodes || []).map(n => n.handle),
});
export async function bxgyOffers(env) {
  const { cfg } = await repo();
  const offers = []; let after = null;
  do {
    const d = await gql(env, cfg, BXGY, { after });
    for (const n of d.discountNodes.nodes) {
      const x = n.discount;
      if (x?.__typename !== 'DiscountAutomaticBxgy') continue;
      if (x.context && x.context.__typename !== 'DiscountBuyerSelectionAll') continue;   // only offers open to everyone
      const gv = x.customerGets?.value;
      if (gv?.__typename !== 'DiscountOnQuantity' || gv.effect?.__typename !== 'DiscountPercentage' || Number(gv.effect.percentage) < 1) continue; // only 100% free gifts
      const bv = x.customerBuys?.value || {};
      offers.push({
        id: n.id.split('/').pop(), title: x.title, limit: x.usesPerOrderLimit ? +x.usesPerOrderLimit : 0,
        buy: { type: bv.__typename === 'DiscountPurchaseAmount' ? 'amount' : 'qty', n: Number(bv.quantity || bv.amount || 1), ...itemSet(x.customerBuys.items) },
        get: { qty: Number(gv.quantity?.quantity || 1), ...itemSet(x.customerGets.items) },
      });
    }
    after = d.discountNodes.pageInfo.hasNextPage ? d.discountNodes.pageInfo.endCursor : null;
  } while (after);
  return offers;
}
