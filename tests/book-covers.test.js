import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { openLibrary } from '../server/books.js';
import { sampleBook } from '../server/sample.js';
import { bookCovers } from '../shared/book-covers.js';
import { bookCover, bookCoverPicker } from '../src/book-covers.js';
import { titleLines } from '../server/default-cover.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';

test('library artwork is one persistent PNG per book design, independent of thumbnail size', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-artwork-'));
  t.after(() => rm(dir, { recursive:true, force:true }));
  let library = await openLibrary(dir);
  const epub = await sampleBook(), path = join(library.uploads, 'book.epub');
  await writeFile(path, epub);
  const book = await library.importBook('peach', { path, originalname:'book.epub', size:epub.length },
    { title:'The Peach Colony — demo', author:'Ana', language:'es', coverStyle:'terracotta' });
  const artwork = () => library.defaultCover(library.getBook(book.id));
  const files = async () => (await readdir(join(dir,'books'))).filter(name => name.startsWith('peach.') && name.endsWith('.png'));
  const [a,b] = await Promise.all([artwork(), artwork()]);
  assert.deepEqual(a,b);
  assert.equal(a.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([a.readUInt32BE(16),a.readUInt32BE(20)], [760,1000]);
  const names = await files();
  assert.equal(names.length,1);
  const saved = join(dir,'books',names[0]);
  const small = () => library.shelfCover(library.getBook(book.id));
  const [thumb, duplicate] = await Promise.all([small(), small()]);
  assert.deepEqual(thumb, duplicate);
  assert.equal(thumb.toString('ascii',8,12),'WEBP');
  const { width, height } = await loadImage(thumb);
  assert.deepEqual([width,height], [456,600]);
  const cache = saved + '.shelf.webp';
  assert.deepEqual(await readFile(cache), thumb);
  const cacheTime = (await stat(cache)).mtimeMs;
  assert.deepEqual(await readFile(saved),a);
  const timestamp = (await stat(saved)).mtimeMs;
  library = await openLibrary(dir);
  library.editBook(book.id,{...book, series:'Short stories', seriesIndex:1});
  assert.deepEqual(await artwork(),a);
  assert.equal((await stat(saved)).mtimeMs,timestamp);
  assert.deepEqual(await small(),thumb);
  assert.equal((await stat(cache)).mtimeMs,cacheTime);
  library.editBook(book.id,{...book,title:'我是猫', coverStyle:'ocean', language:'zh'});
  assert.ok(!(await small()).equals(thumb));
  await assert.rejects(stat(cache), {code:'ENOENT'});
  assert.ok(!(await artwork()).equals(a));
  assert.equal((await files()).length,1);
  assert.notDeepEqual(await files(),names);
  assert.deepEqual(await readFile(library.filePath(library.getBook(book.id))), epub);
  await library.removeBook(book.id);
  assert.deepEqual(await files(),[]);
  assert.ok(!(await readdir(join(dir,'books'))).some(name => name.endsWith('.shelf.webp')));
});

test('default cover titles fit below the corner controls without breaking words', () => {
  const ctx = createCanvas(760,1000).getContext('2d');
  for (const title of ['The Peach Colony — demo','La basura y el pensamiento','A importância do ato de ler','X'.repeat(250)]) {
    const {lines,step} = titleLines(ctx,title);
    assert.ok(lines.every(line => ctx.measureText(line).width <= 600));
    assert.ok(lines.length * step <= 462);
    if (title.length < 250) assert.equal(lines.join(' '),title);
    else assert.match(lines.at(-1),/…$/);
  }
  assert.equal(titleLines(ctx,'La basura y el pensamiento').lines.length,2);
});

test('book cover choices persist with library metadata without modifying the EPUB or existing original cover', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-covers-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const library = await openLibrary(dir), epub = await sampleBook(), path = join(library.uploads, 'book.epub'); await writeFile(path, epub);
  let book = await library.importBook('covered', { path, originalname: 'book.epub', size: epub.length }, { coverStyle: 'ocean' });
  assert.equal(book.coverStyle, 'ocean'); const raw = library.getBook(book.id); await writeFile(library.coverPath(raw), 'original cover');
  for (const coverStyle of Object.keys(bookCovers)) {
    book = library.editBook(book.id, { ...book, coverStyle }); assert.equal(book.coverStyle, coverStyle);
    assert.equal((await openLibrary(dir)).getBook(book.id).coverStyle, coverStyle);
  }
  assert.throws(() => library.editBook(book.id, { ...book, coverStyle: '<script>' }), { status: 422 });
  assert.deepEqual(await readFile(library.filePath(raw)), epub); assert.equal(await readFile(library.coverPath(raw), 'utf8'), 'original cover');
});

test('cover previews are keyboard-accessible and an embedded image can be replaced and restored', (t) => {
  const dom = new JSDOM('<form><input name="title" value="有意思的案子"><input name="author" value="Author"><div id="covers"></div></form>', { url: 'https://langy.test' });
  const previous = globalThis.document; globalThis.document = dom.window.document;
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; dom.window.close(); });
  const form = document.querySelector('form'), picker = bookCoverPicker(form, document.querySelector('#covers'));
  const book = { id: 'one', title: 'A book', author: 'Author', format: 'epub', thumbnailType: 'image/jpeg', coverStyle: 'auto' };
  picker.set(book); assert.equal(form.elements.coverStyle.value, 'auto');
  assert.equal(document.querySelectorAll('[name="coverStyle"]').length, 7);
  assert.equal(document.querySelectorAll('.book-cover-preview img').length, 1);
  form.elements.coverStyle.value = 'midnight'; assert.equal(new dom.window.FormData(form).get('coverStyle'), 'midnight');
  assert.ok(bookCover({ ...book, coverStyle: 'forest' }).querySelector('img'));
  assert.equal(bookCover({ ...book, coverStyle: 'forest' },{preview:true}).querySelector('img'), null);
  assert.ok(bookCover(book).querySelector('img'));
  picker.set({ ...book, coverStyle: 'plum' }); assert.equal(form.elements.coverStyle.value, 'plum');
  assert.ok([...document.querySelectorAll('input[type="radio"]')].every((input) => input.getAttribute('aria-label')));
});
