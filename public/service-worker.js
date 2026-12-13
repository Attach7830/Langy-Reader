import { cachedRange } from './offline-range.js';
const shell = 'langy-shell-v1', control = 'langy-offline-control';
const accountURL = '/__langy_offline_account__';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('message', (event) => {
  if (event.data?.type === 'ACCOUNT' && typeof event.data.id === 'string') event.waitUntil(caches.open(control).then((cache) => cache.put(accountURL, new Response(event.data.id))));
});
function readerPage(request, url) {
  return request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html');
}
async function loadPage(request) {
  // An older document can point to scripts removed by a reader update.
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response.status !== 200 || response.headers.has('X-Langy-Reader') ||
        !response.headers.get('Content-Type')?.startsWith('text/html')) return response;
    // An old proxy response can still be HTTP 200 with a retired script URL.
    // Leave sign-in pages and unrelated HTML alone.
    if (!(await response.clone().text()).includes('id="mobile-download-count"')) return response;
    return fetch('/open-reader', { mode: 'same-origin', cache: 'no-store', redirect: 'error', signal: request.signal });
  }
  catch (error) {
    if (request.signal.aborted || self.navigator.onLine === false) throw error;
    // Retry only the public page after a connection failure, never an API or a login.
    const retry = new URL(request.url);
    retry.searchParams.set('langy-retry', String(Date.now()));
    return fetch(retry, { mode: 'same-origin', cache: 'no-store', redirect: 'error', signal: request.signal });
  }
}
async function usablePage(app, page) {
  if (!page?.ok) return false;
  const html = await page.clone().text();
  const entry = html.match(/<script\b[^>]*\bsrc="(\/assets\/index-[\w-]+\.js)"/iu)?.[1];
  if (!entry) return false;
  const script = await app.match(entry);
  return script?.ok && /^(text|application)\/javascript\b/iu.test(script.headers.get('Content-Type') || '');
}
async function fallback(request) {
  const url = new URL(request.url), account = await (await caches.open(control)).match(accountURL), id = account && await account.text();
  if (id) for (const name of await caches.keys()) if (name.startsWith(`langy-pack-${id}-`)) {
    const cache = await caches.open(name); if (!await cache.match('/__langy_pack_ready__')) continue;
    const response = await cache.match(request.url, { ignoreVary: true, ignoreSearch: /\/api\/books\/[^/]+\/cover$/u.test(url.pathname) });
    if (response) { const headers = new Headers(response.headers); headers.set('X-Langy-Cached', '1');
      return cachedRange(new Response(response.body, { status: response.status, headers }), request.headers.get('Range')); }
  }
  const page = readerPage(request, url);
  const app = await caches.open(shell), cached = await app.match(page ? '/' : url.href);
  if (page && !await usablePage(app, cached)) {
    return new Response('Langy could not reach your server and the saved reader is incomplete. Reconnect and reload this page. Your saved data has not been cleared.',
      { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Langy-Offline': '1' } });
  }
  if (cached) { const headers = new Headers(cached.headers); headers.set('X-Langy-Cached', '1'); return new Response(cached.body, { status: cached.status, headers }); }
  return new Response('Offline. Download this book in Langy while online first.', { status: 503, headers: { 'Content-Type': 'text/plain', 'X-Langy-Offline': '1' } });
}
self.addEventListener('fetch', (event) => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      let response = await (readerPage(request, url) ? loadPage(request) : fetch(request));
      // An edge cache can retain a 404 even when the new release is live.
      // Retry only static code, once, without changing the canonical offline key.
      if (response.status === 404 && /^\/assets\/[^/]+\.(js|css)$/u.test(url.pathname) && !request.headers.has('Range')) {
        const fresh = new URL(url);
        fresh.searchParams.set('langy-retry', String(Date.now()));
        const retry = await fetch(fresh, { mode: 'same-origin', redirect: 'error', cache: 'no-store' });
        const mime = retry.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
        if (retry.status === 200 && (url.pathname.endsWith('.css') ? mime === 'text/css'
          : mime === 'text/javascript' || mime === 'application/javascript')) response = retry;
      }
      if (response.headers.get('X-Langy-Offline') === '1') return fallback(request);
      if (response.ok && !request.headers.has('Range') && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/pdf-assets/'))) {
        const copy = response.clone(); event.waitUntil(caches.open(shell).then((cache) => cache.put(url.pathname === '/' ? '/' : url.href, copy)));
      }
      return response;
    } catch { return fallback(request); }
  })());
});
