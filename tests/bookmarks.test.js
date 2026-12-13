import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { JSDOM } from 'jsdom';
import { openLibrary } from '../server/books.js';
import { bookmarkText, bookmarkFilename } from '../server/bookmark-export.js';
import { selectionLabel } from '../shared/bookmark-targets.js';
import { readingBookmarks } from '../src/bookmarks.js';

const cfi = 'epubcfi(/6/2!/4/2/1:7)';
test('bookmarks and notes persist, deduplicate a source position and never change the book bytes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-bookmarks-')); t.after(() => rm(dir, { recursive: true, force: true }));
  let library = await openLibrary(dir); const before = await readFile(library.filePath(library.getBook('sample')));
  library.saveBookmark('sample', { target: cfi, label: 'A useful passage', note: 'Read this again.' });
  library.saveBookmark('sample', { target: cfi, label: 'Renamed', note: 'A revised note.' });
  library.saveBookmark('sample', { target: cfi, label: 'Renamed' });
  library = await openLibrary(dir); const entries = library.bookmarks('sample');
  assert.equal(entries.length, 1); assert.equal(entries[0].target, cfi); assert.equal(entries[0].label, 'Renamed'); assert.equal(entries[0].note, 'A revised note.');
  assert.deepEqual(await readFile(library.filePath(library.getBook('sample'))), before);
  assert.throws(() => library.saveBookmark('sample', { target: 'https://other.example', label: 'Invalid' }), { status: 422 });
  library.removeBookmark('sample', entries[0].id); assert.equal(library.bookmarks('sample').length, 0);
});

test('PDF text bookmarks keep separate positions on the same page and reuse canonical destinations', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-pdf-bookmarks-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const library = await openLibrary(dir), bytes = Buffer.from('%PDF-1.4\n%%EOF\n');
  const path = join(library.uploads, 'book.pdf'); await writeFile(path, bytes);
  const book = await library.importBook('book', { path, size: bytes.length, originalname: 'book.pdf' }, { title: 'PDF', language: 'en' });
  const first = { text: true, key: 'pdf:1', from: 3 }, second = { ...first, from: 30 };
  library.saveBookmark(book.id, { target: 1, label: 'Page 1' });
  library.saveBookmark(book.id, { target: first, label: 'First selection', note: 'A note' });
  library.saveBookmark(book.id, { target: second, label: 'Second selection' });
  library.saveBookmark(book.id, { target: { from: 3, key: 'pdf:1', text: true }, label: 'First selection' });
  const entries = library.bookmarks(book.id);
  assert.equal(entries.length, 3);
  const text = bookmarkText(book, entries);
  assert.match(text, /Page 1 · text offset 3\n/u);
  assert.match(text, /Page 1 · text offset 30\n/u);
  assert.match(text, /Label: First selection\n\nNote:\nA note/u);
  assert.match(text, /Label: Page 1/u);
  assert.equal(text.match(/--- [1-3] ---/gu).length, 3);
  assert.deepEqual(entries.find((entry) => entry.note === 'A note')?.target, first);
  assert.deepEqual(entries.find((entry) => entry.label === 'Second selection')?.target, second);
  assert.throws(() => library.saveBookmark(book.id, { target: { ...first, from: -1 }, label: 'Invalid' }), { status: 422 });
});

test('demo bookmarks on the shared sample remain private to their visitor and expire', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-bookmark-privacy-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const library = await openLibrary(dir, { books: 4, upload: 20000000, storage: 100000000 });
  const a = { id: 'a', expires: Date.now() + 60000 }, b = { id: 'b', expires: Date.now() + 60000 };
  const saved = library.saveBookmark('sample', { target: cfi, label: 'Private', note: 'My note' }, a).bookmarks[0];
  assert.equal(library.bookmarks('sample', b).length, 0);
  assert.throws(() => library.removeBookmark('sample', saved.id, b), { status: 404 });
  const expired = { id: 'old', expires: Date.now() - 1 }; library.saveBookmark('sample', { target: cfi, label: 'Expired' }, expired);
  assert.equal(library.bookmarks('sample', expired).length, 0); assert.equal(library.bookmarks('sample', a).length, 1);
});

test('bookmark UI freezes the saved page while audio advances, renders notes safely and navigates to the stored target', async (t) => {
  const dom = new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8'), { url: 'https://langy.test' });
  const previous = globalThis.document; globalThis.document = dom.window.document;
  t.after(() => { dom.window.close(); if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  const dialog = document.querySelector('#bookmarks-dialog'); dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  let position = { target: cfi, label: 'Page 4' }, entries = []; const visited = [], calls = [];
  const ui = readingBookmarks({ book: () => ({ id: 'book' }), position: () => position, go: (target) => { visited.push(target); }, request: async (path, options = {}) => {
    calls.push({ path, ...options }); if (options.method === 'POST') entries = [{ id: 'one', ...options.body }]; return { bookmarks: entries };
  } });
  await ui.open(); position = { target: 'epubcfi(/6/4!/4/2/1:0)', label: 'Page 5' };
  const download = document.querySelector('#bookmark-export');
  assert.equal(download.disabled, true);
  const form = document.querySelector('#bookmark-form'); form.elements.note.value = '<img src=x onerror=alert(1)> Important passage';
  form.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true })); await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.find((call) => call.method === 'POST').body.target, cfi);
  assert.equal(document.querySelector('#bookmark-list img'), null); assert.match(document.querySelector('#bookmark-list').textContent, /Important passage/u);
  const urls = [];
  dom.window.HTMLAnchorElement.prototype.click = function () { urls.push(this.getAttribute('href')); };
  assert.equal(download.disabled, false);
  download.click();
  assert.deepEqual(urls, ['/api/books/book/bookmarks.txt']);
  document.querySelector('.bookmark-entry button').click(); assert.deepEqual(visited, [cfi]); assert.equal(dialog.open, false);
  const passage = 'A longer selection. '.repeat(25) + 'Última línea.';
  ui.openSelection(cfi, passage);
  assert.equal(download.hidden, true);
  form.requestSubmit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.at(-1).body.excerpt, passage);
  assert.equal(calls.at(-1).body.label.length, 200);
  assert.equal(urls.length, 1);
  ui.reset();
  assert.equal(download.disabled, true);
});

test('single-book text export preserves passages and edited annotations without duplicating previews', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-export-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let library = await openLibrary(dir);
  const excerpt = '¡Hola! '.repeat(40) + '\n第二段', label = selectionLabel(excerpt);
  const note = 'Ação e reflexão\n第二行\n\nA final paragraph.';
  library.saveBookmark('sample', { target: cfi, label, excerpt, note });
  const other = 'epubcfi(/6/4!/4/2/1:2)';
  library.saveBookmark('sample', { target: other, label: 'Old bookmark' });
  library = await openLibrary(dir);
  const book = library.getBook('sample');
  const exported = () => bookmarkText(book, library.bookmarks(book.id, undefined, { includeExcerpts: true }));
  const first = exported();
  assert.ok(first.includes(book.title) && first.includes(cfi) && first.includes(other));
  assert.ok(first.includes(excerpt) && first.includes(note) && first.includes('Old bookmark'));
  assert.ok(!first.includes(label));
  assert.equal(library.bookmarks(book.id).some(row => 'excerpt' in row), false);
  library.saveBookmark('sample', { target: cfi, label: 'Updated heading', note: 'Corrected note.' });
  const changed = exported();
  assert.ok(changed.includes(excerpt) && changed.includes('Updated heading') && changed.includes('Corrected note.'));
  assert.ok(!changed.includes(note));
  library.removeBookmarkTarget('sample', cfi);
  assert.ok(!exported().includes('Corrected note.'));
  assert.throws(() => library.saveBookmark('sample', { target: cfi, label, excerpt: 'x'.repeat(32001) }), { status: 422 });
});

test('export filenames keep Unicode titles and remove path and control characters', () => {
  assert.equal(bookmarkFilename('Español / 中文: A\nB'), 'Langy - Español 中文 A B - Bookmarks.txt');
  assert.equal(bookmarkFilename('...'), 'Langy - Book - Bookmarks.txt');
  assert.ok(Buffer.byteLength(bookmarkFilename('📖'.repeat(250))) <= 255);
});
