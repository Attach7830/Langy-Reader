import { getSettings } from './settings.js';

export function createCoverCache({ enabled = () => getSettings().cacheCovers !== false,
  owner = () => { try { return localStorage.getItem('langy-auth-account') || localStorage.getItem('langy-offline-owner') || ''; } catch { return ''; } },
  storage = () => globalThis.caches, request = (...args) => fetch(...args), limit = 300 } = {}) {
  let revision = 0; const pending = new Map();
  const urlFor = (book) => `/api/books/${encodeURIComponent(book.id)}/cover?revision=${encodeURIComponent(book.updatedAt || book.addedAt || 0)}`;
  async function source(book, generated = false) {
    const url = urlFor(book) + (generated ? '&display=1' : '') + '&thumb=1', account = owner();
    if (!enabled() || !account || !storage()) return url;
    const key = `${account}:${url}`; if (pending.has(key)) return pending.get(key);
    const version = revision;
    const operation = (async () => {
      try {
        const cache = await storage().open(`langy-covers-${account}`);
        let response = await cache.match(url);
        if (!response) {
          response = await request(url, { credentials: 'same-origin', cache: 'no-cache' });
          if (!response.ok || !/^image\/(?:png|jpeg|webp|gif|avif)(?:;|$)/iu.test(response.headers.get('Content-Type') || '')) return url;
          const blob = await response.blob(); if (blob.size > 4 * 1024 ** 2) return url;
          response = new Response(blob, { headers: { 'Content-Type': blob.type } });
          if (version !== revision || owner() !== account || !enabled()) return url;
          // Remove superseded revisions of this book, then evict oldest covers.
          const current = new URL(url,'https://local');
          await cache.put(url, response);
          const keys = await cache.keys();
          const superseded = keys.filter(old => {
            const previous = new URL(old.url);
            return previous.pathname === current.pathname && (previous.searchParams.get('revision') !== current.searchParams.get('revision')
              || !previous.searchParams.has('thumb'));
          });
          const keep = keys.filter(old => !superseded.includes(old));
          await Promise.all([...superseded, ...keep.slice(0, Math.max(0, keep.length - limit))].map(old => cache.delete(old)));
          return version === revision && owner() === account ? blob : '';
        }
        const blob = await response.blob();
        return version === revision && owner() === account ? blob : '';
      } catch { return url; } // Storage limits must never prevent showing covers.
    })().finally(() => { if (pending.get(key) === operation) pending.delete(key); });
    pending.set(key, operation); return operation;
  }
  async function clear() { revision++; pending.clear(); const store = storage(); if (store) for (const key of await store.keys()) if (key.startsWith('langy-covers-')) await store.delete(key); }
  return { source, clear };
}
export const coverCache = createCoverCache();
