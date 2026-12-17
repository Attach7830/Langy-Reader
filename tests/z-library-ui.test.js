import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { libraryScreen } from '../src/ui-library.js';

async function fixture(t) {
  const dom = new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8'), { url: 'https://langy.test', pretendToBeVisual: true });
  const names = ['window', 'document', 'Option', 'Node', 'Element', 'HTMLElement', 'CustomEvent', 'FormData'];
  const previous = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: dom.window[name] });
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event('close')); };
  const oldFetch = globalThis.fetch, oldInterval = globalThis.setInterval, intervals = [];
  globalThis.setInterval = (...args) => { const id = oldInterval(...args); intervals.push(id); return id; };
  t.after(() => { intervals.forEach(clearInterval); globalThis.setInterval = oldInterval; globalThis.fetch = oldFetch; dom.window.close();
    for (const [name, value] of previous) { if (value) Object.defineProperty(globalThis, name, value); else delete globalThis[name]; } });
  globalThis.fetch = async (path, options) => {
    if (path === '/api/library') return Response.json({ books: [], categories: [], maxUpload: 120 * 1024 ** 2, storage: { available: false }, vocabulary: { byLanguage: [] } });
    assert.fail('Unexpected request: ' + path);
  };
  const ui = libraryScreen({ progress: {}, onRemove() {}, detectMetadata() {} }); await ui.refresh();
  t.after(() => ui.dispose());
  document.querySelector('#import-book').click(); const form = document.querySelector('#book-form');
  return { dom, form };
}

test('Z-Library search opens from the upload picker only after configuration', async t => {
  const f = await fixture(t);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: f.dom.window.localStorage });
  t.after(() => { if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage; });
  localStorage.setItem('langy-settings-v1', JSON.stringify({ zLibrarySite: 'https://books.test' }));
  const panel = document.querySelector('#z-library-import');
  assert.equal(panel.hidden, true);
  document.querySelector('#book-dialog').close();
  document.querySelector('#import-book').click();
  assert.equal(panel.hidden, false);
  const input = panel.querySelector('input');
  input.value = '星星 & 月亮';
  input.dispatchEvent(new f.dom.window.Event('input'));
  assert.equal(panel.querySelector('a').href, 'https://books.test/s/' + encodeURIComponent(input.value));
  assert.equal(document.querySelector('#book-upload').hidden, false);
  assert.equal(document.querySelector('#book-source').value, 'file');
});
