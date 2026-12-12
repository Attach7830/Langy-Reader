import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { imageBook } from '../src/image-book.js';

test('individual image scans retain edits, support reordering and produce one text EPUB', async (t) => {
  const dom = new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const { document, Event, File, Blob } = dom.window;
  const globals = { document, Option: dom.window.Option, FormData: dom.window.FormData,
    createImageBitmap: async () => ({ width: 1024, height: 1200, close() {} }) };
  for (const [name, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => saved ? Object.defineProperty(globalThis, name, saved) : delete globalThis[name]);
  }
  t.after(() => dom.window.close());
  t.mock.method(URL, 'createObjectURL', () => 'blob:preview');
  t.mock.method(dom.window.HTMLCanvasElement.prototype, 'getContext', () => ({ fillRect() {}, drawImage() {} }));
  t.mock.method(dom.window.HTMLCanvasElement.prototype, 'toBlob', (resolve) => resolve(new Blob(['page'], { type: 'image/jpeg' })));
  const results = ['Una historia', '', 'Otra página', 'Borrar'];
  t.mock.method(globalThis, 'fetch', async (path, { body }) => {
    assert.equal(path, '/api/imports/image-ocr');
    if (!body) return Response.json({ languages: ['eng', 'spa'] });
    assert.equal(body.get('language'), 'spa');
    assert.equal(body.getAll('image').length, 1);
    assert.equal(body.get('image').type, 'image/jpeg');
    return Response.json({ text: results.shift() });
  });
  const form = document.querySelector('#book-form'), ui = imageBook(form, () => ['es']);
  const file = document.querySelector('#image-file'), editor = document.querySelector('#image-text');
  const click = (selector) => document.querySelector(selector).click();
  const add = async (name) => {
    Object.defineProperty(file, 'files', { configurable: true, value: [new File(['page'], name, { type: 'image/png' })] });
    file.dispatchEvent(new Event('change'));
    await new Promise(setImmediate);
  };
  await ui.show(true);
  await add('Historia.png');
  assert.equal(editor.value, 'Una historia');
  editor.value = 'Primera <página> & más.'; editor.dispatchEvent(new Event('input'));
  await add('Dos.png');
  await assert.rejects(ui.epub(), /Page 2 has no text/u);
  click('#image-rescan'); await new Promise(setImmediate);
  assert.equal(editor.value, 'Otra página');
  click('#image-earlier');
  await add('Tres.png'); click('#image-remove');
  const result = await ui.epub(), zip = await JSZip.loadAsync(await result.arrayBuffer());
  assert.equal(result.name, 'Historia.epub');
  assert.equal(await zip.file('mimetype').async('string'), 'application/epub+zip');
  assert.match(await zip.file('EPUB/book.opf').async('string'), /<dc:language>es<\/dc:language>/u);
  assert.match(await zip.file('EPUB/page-1.xhtml').async('string'), /Otra página/u);
  assert.match(await zip.file('EPUB/page-2.xhtml').async('string'), /Primera &lt;página&gt; &amp; más/u);
  assert.equal(zip.file('EPUB/page-3.xhtml'), null);
  assert.deepEqual(results, []);
  ui.reset();
  await assert.rejects(ui.epub(), /Add a page/u);
});
