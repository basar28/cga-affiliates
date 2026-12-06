// Pulls orders from Shopify, works out each affiliate's commission and
// writes the encrypted data files the website reads.
// Runs in GitHub Actions (see .github/workflows/sync.yml). Node 20+, no packages.
import { readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';

const cfg = JSON.parse(await readFile('config.json', 'utf8'));
let affiliates = JSON.parse(await readFile('affiliates.json', 'utf8'));
const payouts = parseCsv(await readFile('payouts.csv', 'utf8'));

const env = process.env;
// PINs are derived from PIN_SECRET; if it isn't set, the Shopify client secret is used instead.
env.PIN_SECRET ||= env.SHOPIFY_CLIENT_SECRET;
for (const k of ['ADMIN_PASSWORD', 'PIN_SECRET']) {
  if (!env[k]) throw new Error(`Missing GitHub secret ${k}`);
}

// ---------- Shopify ----------
async function getToken() {
  if (env.SHOPIFY_ADMIN_TOKEN) return env.SHOPIFY_ADMIN_TOKEN;
  if (!env.SHOPIFY_CLIENT_ID || !env.SHOPIFY_CLIENT_SECRET)
    throw new Error('Missing GitHub secrets SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET');
  const r = await fetch(`https://${cfg.shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: env.SHOPIFY_CLIENT_ID,
      client_secret: env.SHOPIFY_CLIENT_SECRET,
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Shopify token request failed (${r.status}): ${JSON.stringify(j)}`);
  return j.access_token;
}

async function gql(token, query, variables) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`https://${cfg.shop}/admin/api/${cfg.apiVersion}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    });
    const j = await r.json();
    const throttled = j.errors?.some?.(e => e.extensions?.code === 'THROTTLED');
    if (throttled || r.status === 429) { await new Promise(s => setTimeout(s, 2000 * (attempt + 1))); continue; }
    if (j.errors) throw new Error(JSON.stringify(j.errors));
    return j.data;
  }
  throw new Error('Shopify kept throttling');
}

const ORDERS = `query($q:String!,$after:String){orders(first:100,after:$after,query:$q,sortKey:CREATED_AT){
  pageInfo{hasNextPage endCursor}
  nodes{name createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus discountCodes
    currentSubtotalPriceSet{shopMoney{amount}}}}}`;

async function fetchOrders(token) {
  const out = [];
  let after = null;
  const q = `created_at:>=${cfg.start}`;
  do {
    const d = await gql(token, ORDERS, { q, after });
    out.push(...d.orders.nodes);
    after = d.orders.pageInfo.hasNextPage ? d.orders.pageInfo.endCursor : null;
  } while (after);
  return out;
}

// New Shopify codes ending in the pattern (default "10") join automatically.
// affiliates.json still wins for anyone listed there (name, rate, active).
const DISCOUNTS = `query($after:String){discountNodes(first:100,after:$after){
  pageInfo{hasNextPage endCursor}
  nodes{discount{__typename
    ... on DiscountCodeBasic{status codes(first:20){nodes{code}}}
    ... on DiscountCodeBxgy{status codes(first:20){nodes{code}}}
    ... on DiscountCodeFreeShipping{status codes(first:20){nodes{code}}}
    ... on DiscountCodeApp{status codes(first:20){nodes{code}}}}}}}`;

async function autoAdd(token) {
  const re = new RegExp(cfg.autoAddPattern || '10$', 'i');
  const have = new Set(affiliates.map(a => a.code.toLowerCase()));
  const found = new Map();
  let after = null;
  do {
    const d = await gql(token, DISCOUNTS, { after });
    for (const n of d.discountNodes.nodes) {
      const dc = n.discount;
      for (const c of dc?.codes?.nodes || []) {
        const code = c.code.trim().toLowerCase();
        if (!re.test(code) || have.has(code)) continue;
        const active = dc.status === 'ACTIVE' || dc.status === 'SCHEDULED';
        found.set(code, (found.get(code) || false) || active);
      }
    }
    after = d.discountNodes.pageInfo.hasNextPage ? d.discountNodes.pageInfo.endCursor : null;
  } while (after);
  const added = [...found].map(([code, active]) => {
    const base = code.replace(/\d+$/, '') || code;
    return { code, name: base.charAt(0).toUpperCase() + base.slice(1), rate: cfg.defaultRate ?? 0.1, active, auto: true };
  });
  affiliates = affiliates.concat(added);
  console.log(`Auto-added ${added.length} new code(s) from Shopify${added.length ? ': ' + added.map(a => a.code).join(', ') : ''}`);
}

// ---------- commission rules ----------
// confirmed: paid (cash on delivery orders are marked paid once collected)
// pending:   placed but not paid yet
// excluded:  cancelled, voided, fully refunded, test orders
function statusOf(o) {
  if (o.test || o.cancelledAt) return 'cancelled';
  const f = o.displayFinancialStatus;
  if (f === 'REFUNDED' || f === 'VOIDED') return 'cancelled';
  if (f === 'PAID' || f === 'PARTIALLY_REFUNDED' || f === 'PARTIALLY_PAID') return 'confirmed';
  return 'pending';
}

const r2 = n => Math.round(n * 100) / 100;

function build(orders) {
  const byCode = new Map(affiliates.map(a => [a.code.toLowerCase(), a]));
  const rows = new Map(affiliates.map(a => [a.code.toLowerCase(), []]));
  for (const o of orders) {
    for (const c of o.discountCodes || []) {
      const a = byCode.get(String(c).toLowerCase());
      if (!a) continue;
      const sub = Number(o.currentSubtotalPriceSet?.shopMoney?.amount || 0);
      const status = statusOf(o);
      if (status === 'cancelled') break; // cancelled, voided, fully refunded or test: removed completely
      rows.get(a.code.toLowerCase()).push({
        order: o.name,
        date: o.createdAt,
        subtotal: r2(sub),
        commission: status === 'cancelled' ? 0 : r2(sub * (a.rate ?? 0.1)),
        status,
        delivery: o.displayFulfillmentStatus,
      });
      break; // one affiliate per order
    }
  }
  return affiliates.map(a => {
    const list = rows.get(a.code.toLowerCase()).sort((x, y) => y.date.localeCompare(x.date));
    const paidList = payouts.filter(p => p.code.toLowerCase() === a.code.toLowerCase())
      .map(p => ({ date: p.date, amount: r2(Number(p.amount) || 0), note: p.note || '' }));
    const confirmed = r2(list.filter(x => x.status === 'confirmed').reduce((s, x) => s + x.commission, 0));
    const pending = r2(list.filter(x => x.status === 'pending').reduce((s, x) => s + x.commission, 0));
    const paid = r2(paidList.reduce((s, p) => s + p.amount, 0));
    const sales = r2(list.filter(x => x.status === 'confirmed').reduce((s, x) => s + x.subtotal, 0));
    return {
      code: a.code, name: a.name, rate: a.rate ?? 0.1, active: a.active !== false, auto: !!a.auto,
      orders: list.filter(x => x.status !== 'cancelled').length,
      sales, confirmed, pending, paid, balance: r2(confirmed - paid),
      list, payouts: paidList,
    };
  });
}

// ---------- crypto (must match site/app.js) ----------
const enc = new TextEncoder();
const b64 = buf => Buffer.from(buf).toString('base64');
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

async function hmac(secret, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
async function pinFor(code) {
  const h = await hmac(env.PIN_SECRET, 'pin:' + code.toLowerCase());
  return Array.from(h.slice(0, 8), b => ALPHA[b % ALPHA.length]).join('');
}
async function fileId(code) {
  const h = await hmac(env.PIN_SECRET, 'file:' + code.toLowerCase());
  return Buffer.from(h.slice(0, 12)).toString('hex');
}
async function seal(obj, password, iterations = 250000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { v: 1, iterations, salt: b64(salt), iv: b64(iv), data: b64(ct) };
}

// Lets the sign-in server check a PIN without knowing it (PBKDF2, 10k rounds).
async function verifier(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const h = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' }, base, 256);
  return { s: b64(salt), h: b64(h) };
}

function parseCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const keys = head.split(',').map(s => s.trim());
  return lines.filter(l => l.trim()).map(l => {
    const cells = l.split(',');
    const o = {};
    keys.forEach((k, i) => { o[k] = (k === 'note' ? cells.slice(i).join(',') : cells[i] || '').trim(); });
    return o;
  });
}

// ---------- main ----------
const token = await getToken();
if (cfg.autoAdd !== false) {
  try { await autoAdd(token); }
  catch (e) { console.warn('Could not read Shopify discount codes (does the app have read_discounts?):', String(e.message || e).slice(0, 300)); }
}
const orders = await fetchOrders(token);
const data = build(orders);
const updated = new Date().toISOString();

await rm('_site', { recursive: true, force: true });
await cp('site', '_site', { recursive: true });
await mkdir('_site/data/a', { recursive: true });

const index = {}, verify = {};
for (const a of data) {
  const id = await fileId(a.code);
  index[a.code.toLowerCase()] = id;
  const pin = await pinFor(a.code);
  verify[a.code.toLowerCase()] = await verifier(pin);
  await writeFile(`_site/data/a/${id}.json`, JSON.stringify(await seal({ ...a, updated, start: cfg.start, currency: cfg.currency }, pin, 150000)));
  a.pin = pin;
  a.link = `${cfg.partnerUrl || cfg.siteUrl}?c=${encodeURIComponent(a.code)}#login`;
}
// public: code -> file name only (no numbers)
await writeFile('_site/data/index.json', JSON.stringify({ updated, files: index, verify }));
await writeFile('_site/data/admin.json', JSON.stringify(await seal({ updated, start: cfg.start, currency: cfg.currency, affiliates: data }, env.ADMIN_PASSWORD)));

const tot = data.reduce((s, a) => s + a.confirmed, 0);
console.log(`Orders since ${cfg.start}: ${orders.length}. Affiliate orders: ${data.reduce((s, a) => s + a.orders, 0)}. Confirmed commission: ${r2(tot)} ${cfg.currency}`);
