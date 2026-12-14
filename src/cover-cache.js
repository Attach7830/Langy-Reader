import { getSettings } from './settings.js';

export function createCoverCache({ enabled = () => getSettings().cacheCovers !== false,
  owner = () => { try { return localStorage.getItem('langy-auth-account') || localStorage.getItem('langy-offline-owner') || ''; } catch { return ''; } },
  storage = () => globalThis.caches, request = (...args) => fetch(...args), limit = 300 } = {}) {
  let revision = 0; const pending = new Map();
  const urlFor = (book) => `/api/books/${encodeURIComponent(book.id)}/cover?revision=${encodeURIComponent(book.updatedAt || book.addedAt || 0)}`;
  // One slot per artwork revision. If a thumbnail won't decode, replace it
  // with the full image, so the next visit doesn't hit the same broken file.
  async function source(book, generated = false, { original = false, render } = {}) {
    const full = urlFor(book) + (generated ? '&display=1' : '');
    const slot = full + '&thumb=1', url = original ? full : slot, account = owner();
    const key = JSON.stringify([account, url, !!render]);
    if (pending.has(key)) return pending.get(key);
    const version = revision;
    const current = () => version === revision && owner() === account;
    const operation = (async () => {
      let cache;
      try {
        if (enabled() && account) cache = await storage()?.open('langy-covers-' + account);
        if (cache && !original && !render) {
          const saved = await cache.match(slot);
          if (saved) {
            const blob = await saved.blob();
            return current() ? blob : '';
          }
        } else if (cache && original) await cache.delete(slot);
      } catch { cache = null; }
      if (!current()) return '';
      if (!cache && !render) return url;
      let blob;
      if (render) blob = await render();
      else {
        try {
          const response = await request(url, { credentials: 'same-origin', cache: 'no-cache' });
          if (!response.ok || !/^image\/(?:png|jpeg|webp|gif|avif)(?:;|$)/iu.test(response.headers.get('Content-Type') || '')) return null;
          blob = await response.blob();
        } catch { return null; }
      }
      if (!current()) return '';
      if (!blob?.size) return null;
      if (cache && enabled() && blob.size <= 4 * 1024 ** 2) {
        try {
          await cache.put(slot, new Response(blob, { headers: { 'Content-Type': blob.type } }));
          const path = new URL(slot, 'https://local');
          const keys = await cache.keys();
          const superseded = keys.filter(old => {
            const previous = new URL(old.url);
            return previous.pathname === path.pathname && (previous.searchParams.get('revision') !== path.searchParams.get('revision')
              || !previous.searchParams.has('thumb'));
          });
          const keep = keys.filter(old => !superseded.includes(old));
          await Promise.all([...superseded, ...keep.slice(0, Math.max(0, keep.length - limit))].map(old => cache.delete(old)));
        } catch { /* Quota errors shouldn't prevent displaying a downloaded image. */ }
      }
      return current() ? blob : '';
    })().finally(() => { if (pending.get(key) === operation) pending.delete(key); });
    pending.set(key, operation); return operation;
  }
  async function clear() { revision++; pending.clear(); const store = storage(); if (store) for (const key of await store.keys()) if (key.startsWith('langy-covers-')) await store.delete(key); }
  return { source, clear };
}
export const coverCache = createCoverCache();
