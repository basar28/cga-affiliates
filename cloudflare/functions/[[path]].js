// Cloudflare Pages: serves the partner dashboard (built on GitHub Pages) at a neutral address.
const ORIGIN = 'https://basar28.github.io/cga-affiliates';

export async function onRequest({ request }) {
  const url = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const target = ORIGIN + (url.pathname === '/' ? '/' : url.pathname) + url.search;
  const fresh = url.pathname.startsWith('/data/') || url.pathname.endsWith('.html') || url.pathname === '/' || url.pathname.endsWith('sw.js');
  const r = await fetch(target, { headers: { 'User-Agent': 'cga-partners-pages' }, cf: fresh ? { cacheTtl: 0, cacheEverything: false } : { cacheTtl: 3600, cacheEverything: true }, redirect: 'manual' });
  // GitHub sends folder URLs to the trailing-slash version on its own domain; keep visitors here.
  if (r.status >= 300 && r.status < 400) {
    const loc = r.headers.get('Location') || '/';
    return Response.redirect(new URL(loc.replace(ORIGIN, '').replace('https://basar28.github.io', ''), url).toString(), r.status);
  }
  const h = new Headers(r.headers);
  h.delete('x-github-request-id'); h.delete('via'); h.delete('x-served-by'); h.delete('x-fastly-request-id');
  h.set('X-Robots-Tag', 'noindex');
  if (fresh) h.set('Cache-Control', 'no-cache');
  return new Response(r.body, { status: r.status, headers: h });
}
