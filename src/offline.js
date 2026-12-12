import { offlineChanges, offlineOwner, packCaches, cachedResponse, cacheJSON, savedPack } from './offline-store.js';
import { offlineLookup } from './offline-data.js';
import { learningLanguages } from '../shared/learning-languages.js';
import { bookmarkTargetKey } from '../shared/bookmark-targets.js';
import { accountHeaders, accountSession } from './auth.js';

let activeBook, flushing, notifiedOwner;
function statusChange(book, operation, body, created) {
  if (operation === 'read-status') book.readAt = body.read ? created : null;
  if (operation === 'currently-reading') { book.starredAt = body.currentlyReading ? created : null; if (body.currentlyReading) book.setAsideAt = null; }
  if (operation === 'set-aside') { book.setAsideAt = body.setAside ? created : null; if (body.setAside) book.starredAt = null; }
}
async function rememberStatus(id, result) {
  for (const name of await packCaches()) {
    const cache = await caches.open(name), response = await cache.match('/api/library'); if (!response) continue;
    const snapshot = await response.json(), book = snapshot.books.find((entry) => entry.id === id);
    if (book) Object.assign(book, result);
    await cache.put('/api/library', Response.json(snapshot));
  }
}
export const setOfflineBook = (id) => { activeBook = id; };
export async function setOfflineAccount(id) {
  if (!globalThis.caches || !id) return;
  const session = accountSession();
  if (session?.enabled && (session.readerAccountId !== id || !localStorage.getItem('langy-auth-account'))) return;
  localStorage.setItem('langy-offline-owner', id);
  const registration = await navigator.serviceWorker?.getRegistration?.();
  if (offlineOwner() !== id) return;
  (navigator.serviceWorker?.controller || registration?.active)?.postMessage({ type: 'ACCOUNT', id });
  // Keep other accounts' downloads and outboxes; every access remains scoped
  // to the authenticated owner, including when that owner returns later.
  if (notifiedOwner !== id && typeof window !== 'undefined' && window.CustomEvent) {
    notifiedOwner = id; window.dispatchEvent(new window.CustomEvent('langy-offline-account', { detail: { id } }));
  }
}
async function bookmarkList(path) {
  const response = await cachedResponse(path), entries = response ? (await response.json()).bookmarks : [];
  const queued = (await offlineChanges.all()).filter((item) => item.owner === offlineOwner() && item.base === path).sort((a, b) => a.created - b.created);
  let result = entries;
  for (const item of queued) {
    const target = bookmarkTargetKey(item.body.target);
    const previous = result.find((entry) => bookmarkTargetKey(entry.target) === target);
    result = result.filter((entry) => entry !== previous);
    if (item.kind === 'bookmark-save') {
      const note = item.body.note === undefined ? previous?.note || '' : (item.body.note || '').trim();
      result = [{ id: item.id, ...item.body, note, created: item.created }, ...result];
    }
  }
  return { bookmarks: result };
}
export async function offlineRequest(path, { body, method = body ? 'POST' : 'GET', onProgress } = {}) {
  if (!globalThis.caches || !offlineOwner()) throw new Error('Connect to Langy and download an offline reading pack first.');
  const bookmark = /^\/api\/books\/([^/]+)\/bookmarks(?:\/([^/]+))?$/u.exec(path);
  const pinyin = /^\/api\/books\/([^/]+)\/pinyin$/u.exec(path);
  if (pinyin && method === 'POST') {
    const pack = await savedPack(pinyin[1]);
    if (pack) {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.text));
      const hash = [...new Uint8Array(bytes)].map((value) => value.toString(16).padStart(2, '0')).join('');
      let cache;
      for (const entry of await packCaches()) { const candidate = await caches.open(entry); if (await candidate.match(`/api/books/${pinyin[1]}/offline-data`)) { cache = candidate; break; } }
      if (!cache) throw new Error('Download this book for offline reading first.');
      const key = `/__langy_pinyin_v1__/${hash}`;
      const existing = await cache.match(key); if (existing) return existing.json();
      const result = offlineLookup(pack, '/api/mandarin/pinyin', body);
      try { await cache.put(key, Response.json(result)); } catch { /* Reading still works when device storage is full. */ }
      return result;
    }
  }
  if (method === 'GET') {
    if (path === '/api/library') {
      const owner = offlineOwner(), packs = new Map();
      onProgress?.({ label: 'Checking saved books…' });
      const names = await packCaches(); let response, checked = 0;
      for (const name of names) {
        const cache = await caches.open(name), entry = await cache.match('/__langy_pack_ready__');
        if (entry) {
          const marker = await entry.json();
          if (!marker.owner || marker.owner === owner) {
            packs.set(marker.book, cache);
            response = await cache.match(path) || response;
          }
        }
        onProgress?.({ label: 'Checking saved books…', complete: ++checked, total: names.length });
      }
      if (!response) throw new Error('Download a book for offline reading first.');
      const snapshot = await response.json(), savedBooks = snapshot.books.filter((item) => packs.has(item.id));
      let native = ''; try { native = JSON.parse(localStorage.getItem('langy-settings-v1') || '{}').nativeLanguage || ''; } catch {}
      const books = [];
      const queued = (await offlineChanges.all()).filter((item) => item.owner === owner && item.kind === 'book-status').sort((a, b) => a.created - b.created);
      onProgress?.({ label: 'Loading saved books…', complete: 0, total: savedBooks.length });
      for (const book of savedBooks) {
        // Open each known pack directly rather than scanning every cache again
        // for every book. Large libraries otherwise perform quadratic scans.
        const data = await packs.get(book.id).match(`/api/books/${book.id}/offline-data`);
        if (!data) throw new Error('A saved book is incomplete. Reconnect to Langy and download it again.');
        const pack = await data.json(), current = { ...book, learning: learningLanguages(pack.analysis, native) };
        for (const change of queued.filter((item) => item.book === book.id)) statusChange(current, change.operation, change.body, change.created);
        books.push(current);
        onProgress?.({ label: 'Loading saved books…', complete: books.length, total: savedBooks.length });
      }
      if (offlineOwner() !== owner) throw new Error('The signed-in account changed while opening the library.');
      return { ...snapshot, books, archive: { available: false, jobs: [], job: null }, offline: true };
    }
    if (bookmark && !bookmark[2]) return bookmarkList(path);
    if (path.includes('/search?')) { const id = /^\/api\/books\/([^/]+)/u.exec(path)?.[1], pack = id && await savedPack(id); if (pack) return offlineLookup(pack, path); }
    const response = await cachedResponse(path); if (response) return response.json();
  }
  const lifecycle = /^\/api\/books\/([^/]+)\/(read-status|currently-reading|set-aside)$/u.exec(path);
  const statistic = /^\/api\/books\/([^/]+)\/(reading-time|vocabulary\/seen)$/u.exec(path);
  if (method === 'POST' && statistic && await savedPack(statistic[1])) {
    if ((await offlineChanges.all()).length >= 100000) throw new Error('Reconnect to sync saved reading activity before continuing offline tracking.');
    // Persist before acknowledging to the small browser outboxes. Long offline
    // books must not lose earlier pages when those bounded outboxes roll over.
    await offlineChanges.put({ id: crypto.randomUUID(), owner: offlineOwner(), created: Date.now(), kind: 'reading-statistic', path, method, body });
    return { saved: true, queued: true };
  }
  if (method === 'PATCH' && lifecycle && await savedPack(lifecycle[1])) {
    const field = { 'read-status': 'read', 'currently-reading': 'currentlyReading', 'set-aside': 'setAside' }[lifecycle[2]];
    if (typeof body?.[field] !== 'boolean') throw new Error('Choose a valid book status.');
    const created = Date.now(), change = { id: crypto.randomUUID(), owner: offlineOwner(), created, kind: 'book-status', book: lifecycle[1], operation: lifecycle[2], path, method, body };
    const existing = await offlineChanges.all(); if (existing.length >= 2000) throw new Error('Reconnect to sync pending changes first.');
    await offlineChanges.put(change);
    const result = { id: lifecycle[1], queued: true }; statusChange(result, lifecycle[2], body, created); return result;
  }
  if (bookmark && (method === 'DELETE' || method === 'POST' && (!bookmark[2] || bookmark[2] === 'remove'))) {
    const base = `/api/books/${bookmark[1]}/bookmarks`;
    const saving = method === 'POST' && !bookmark[2];
    const target = method === 'POST' ? body.target : (await bookmarkList(base)).bookmarks.find((entry) => entry.id === bookmark[2])?.target;
    if (target == null) return bookmarkList(base);
    const changes = await offlineChanges.all(); if (changes.length >= 2000) throw new Error('Reconnect to sync pending offline changes before adding more.');
    await offlineChanges.put({ id: crypto.randomUUID(), owner: offlineOwner(), created: Date.now(), base, kind: saving ? 'bookmark-save' : 'bookmark-remove',
      path: saving ? base : `${base}/remove`, method: 'POST', body: saving ? body : { target } });
    return { ...await bookmarkList(base), queued: true };
  }
  if (['/api/ai/word', '/api/mandarin/word', '/api/mandarin/pinyin', '/api/mandarin/readings'].includes(path)) {
    const pack = activeBook && await savedPack(activeBook); if (pack) return offlineLookup(pack, path, body);
  }
  throw new Error('This feature needs a connection to your Langy server. Your reading position and statistics stay on this device until it reconnects.');
}
export async function flushOfflineChanges() {
  if (flushing || !globalThis.indexedDB || !offlineOwner()) return flushing;
  flushing = (async () => {
    let changes; try { changes = await offlineChanges.all(); } catch { return; }
    let synced = 0;
    for (const change of changes.sort((a, b) => a.created - b.created)) {
      if (change.owner !== offlineOwner()) continue;
      let response;
      try { response = await fetch(change.path, { method: change.method, headers: { ...accountHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(change.body) }); } catch { break; }
      if (!response.ok) {
        let detail; try { detail = await response.json(); } catch {}
        if ([404, 410].includes(response.status) || change.kind === 'reading-statistic' && (response.status === 422 || response.status === 409 && /text changed/iu.test(detail?.error || ''))) {
          await offlineChanges.remove(change.id); continue;
        }
        break;
      }
      const result = await response.json(); if (result.bookmarks) await cacheJSON(change.base, result);
      if (change.kind === 'book-status') await rememberStatus(change.book, result);
      await offlineChanges.remove(change.id);
      synced++;
    }
    if (synced && typeof window !== 'undefined' && window.CustomEvent) window.dispatchEvent(new window.CustomEvent('langy-offline-synced', { detail: { synced } }));
  })().finally(() => { flushing = undefined; }); return flushing;
}
export async function offlineStatus() { return { packs: await packCaches(), pending: (await offlineChanges.all()).filter((item) => item.owner === offlineOwner()).length }; }
