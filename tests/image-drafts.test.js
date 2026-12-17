import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { openLibrary } from '../server/books.js';
import { extractBook } from '../server/book-text.js';
import { openImageDrafts } from '../server/image-drafts.js';
import { openProcessScheduler } from '../server/process-scheduler.js';

const jpeg = createCanvas(64, 64).toBuffer('image/jpeg');
const input = { title: 'Story', language: 'eng', numbered: true, fields: { author: 'Writer' },
  chapters: [{ title: 'Chapter 2', names: ['1.jpg', '10.jpg'] }] };
const owner = 'reader';
async function until(check) {
  for (let i = 0; i < 250; i++) { if (check()) return; await delay(10); }
  assert.fail('Timed out waiting for scan');
}
async function setup(t, extractPage, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'langy-scans-'));
  const scheduler = openProcessScheduler(dir, { paused: true });
  const ocr = { extractPage, fingerprint: () => 'same' };
  const library = await openLibrary(dir);
  const imported = [];
  const open = () => openImageDrafts(dir, { ocr, scheduler, library, visitorForOwner: id => ({ id }),
    onImport: (book, fields) => imported.push({ book, fields }), policy: () => ({ active: true }), reserveStorage: async () => () => {} });
  let service = open();
  t.after(async () => {
    await until(() => !scheduler.snapshot().active);
    await scheduler.close(); service.close(); await rm(dir, { recursive: true, force: true });
  });
  const { id } = service.create(owner, { ...input, ...options });
  return { id, service, scheduler, ocr, library, imported,
    async start() {
      for (let i = 0; i < 2; i++) await service.upload(id, owner, i, jpeg);
      service.start(id, owner);
    },
    async restart() {
      service.close();
      await until(() => !scheduler.snapshot().active);
      return service = open();
    },
  };
}

test('queued OCR crops by page before splitting and retains whole images and windows across a restart', async t => {
  const windows = [[0.5,0,1,0.75], [0,0.25,0.5,1]];
  const scanned = [];
  const f = await setup(t, async (image, language, signal, settings) => {
    const page = await loadImage(image);
    const ctx = createCanvas(1,1).getContext('2d');
    ctx.drawImage(page,0,0);
    const [r,,b] = ctx.getImageData(0,0,1,1).data;
    scanned.push([page.width,page.height,r > b ? 'red' : 'blue',settings.layout?.divider]);
    return 'A page.';
  }, { windows, layout: { divider: 45, single: [2] } });
  for (const bad of [[], {}, [null], [null,[0,0,0,1]], [null,[0,-1,1,1]], [[0,0,1,2],null], [true,null]]) {
    assert.throws(() => f.service.create(owner,{ ...input, windows: bad }), { status: 422 });
  }
  for (const [i, width] of [160, 96].entries()) {
    const canvas = createCanvas(width,128), ctx = canvas.getContext('2d');
    ctx.fillStyle = 'red'; ctx.fillRect(0,0,width / 2,128);
    ctx.fillStyle = 'blue'; ctx.fillRect(width / 2,0,width / 2,128);
    await f.service.upload(f.id,owner,i,canvas.toBuffer('image/jpeg'));
  }
  f.service.start(f.id,owner);
  const service = await f.restart();
  f.scheduler.resume();
  await until(() => service.list()[0].state === 'ready');
  assert.deepEqual(scanned, [[80,96,'blue',45],[48,96,'red',undefined]]);
  assert.deepEqual(service.review(f.id,owner).windows,windows);
  assert.equal((await loadImage(service.page(f.id,owner,0))).width,160);
});

test('only the owner can upload, read, retry or discard a scan, and a partial upload cannot run', async t => {
  const { service, id, scheduler } = await setup(t, async () => 'private text');
  await assert.rejects(service.upload(id, 'other', 0, jpeg), { status: 404 });
  await assert.rejects(service.upload(id, owner, 0, Buffer.from('bad')), { status: 422 });
  await service.upload(id, owner, 0, jpeg);
  await assert.rejects(service.upload(id, owner, 0, jpeg), { status: 409 });
  assert.throws(() => service.start(id, owner), { status: 409 });
  await service.upload(id, owner, 1, jpeg);
  assert.equal(service.bytes(owner), 2 * jpeg.length);
  assert.throws(() => service.start(id, 'other'), { status: 404 });
  service.start(id, owner);
  service.discard(id, owner, true);
  assert.equal(service.list()[0].state, 'queued');
  scheduler.resume();
  await until(() => service.list()[0].state === 'ready');
  assert.throws(() => service.review(id, 'other'), { status: 404 });
  assert.throws(() => service.page(id, 'other', 0), { status: 404 });
  assert.throws(() => service.discard(id, 'other'), { status: 404 });
  assert.deepEqual(service.page(id, owner, 1), jpeg);
  assert.deepEqual(service.review(id, owner), { ...input, total: 2, texts: ['private text', 'private text'] });
  assert.ok(!JSON.stringify(service.list()).includes('private text'));
  service.discard(id, owner);
  assert.equal(service.bytes(owner), 0);
  assert.throws(() => service.page(id, owner, 1), { status: 404 });
});

test('interrupted OCR resumes at the first unfinished page after restart and retries service errors', async t => {
  let attempts = 0;
  const { service, id, scheduler, restart, start, ocr } = await setup(t, async (image, language, signal) => {
    assert.equal(language, 'eng');
    if (++attempts === 1) return 'first';
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  });
  await start();
  scheduler.resume();
  await until(() => attempts === 2 && service.list()[0].complete === 1);
  ocr.extractPage = async () => { throw new Error('offline'); };
  const restored = await restart();
  await until(() => restored.list()[0].state === 'error');
  assert.equal(restored.list()[0].complete, 1);
  ocr.extractPage = async () => 'second';
  restored.start(id, owner);
  await until(() => restored.list()[0].state === 'ready');
  assert.deepEqual(restored.review(id, owner).texts, ['first', 'second']);
});

test('background OCR yields between pages and cancelling aborts the current page', async t => {
  const events = [], gate = Promise.withResolvers();
  const { service, id, scheduler, start } = await setup(t, async (_image, _language, signal) => {
    if (!events.length) { events.push('first'); return gate.promise; }
    events.push('second');
    return new Promise((_, reject) => signal.addEventListener('abort', () => { events.push('abort'); reject(signal.reason); }));
  });
  await start(); scheduler.resume();
  await until(() => events.length);
  const priority = scheduler.run('web-import:other', async () => { events.push('other'); });
  scheduler.top('web-import:other');
  gate.resolve('done');
  await priority;
  await until(() => events.includes('second'));
  service.discard(id, owner);
  assert.deepEqual(events, ['first', 'other', 'second', 'abort']);
  assert.deepEqual(service.list(), []);
});

test('background OCR imports an owned, numbered EPUB with its metadata and releases draft storage', async t => {
  const text = ['Capítulo IV\nA first paragraph.', 'End of the story.'];
  const { service, id, library, scheduler, start, imported } = await setup(t, async (_image,_language,_signal,options) => {
    assert.equal(options.chapterBreaks,true);
    return text.shift();
  }, {
    autoImport: true, chapterBreaks: true, language: 'spa', fields: { author: 'Author', categoryId: 'novels', series: 'Books', seriesIndex: '2' },
    importFields: { autoAudiobook: true, audiobookDelayMinutes: 7 },
    chapters: [{ title: 'A', names: ['1.png'] }, { title: 'B', names: ['2.png'] }],
  });
  library.saveCategory('novels', { name: 'Novels' }, true, { id: owner });
  await start(); scheduler.resume();
  await until(() => !service.list().length);
  const book = library.getBook(id, { id: owner });
  assert.equal(book.format, 'epub');
  assert.equal(book.language, 'es');
  assert.equal(book.author, 'Author');
  assert.equal(book.categoryId, 'novels');
  assert.equal(book.seriesIndex, 2);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].fields.audiobookDelayMinutes, 7);
  assert.throws(() => library.getBook(id, { id: 'someone-else' }), { status: 404 });
  assert.equal(service.bytes(owner), 0);
  const chapters = await extractBook(book, library.filePath(book));
  assert.deepEqual(chapters.map(c => c.title), ['1', '2']);
  assert.match(chapters[0].text, /first paragraph/);
  const chapter = chapters[0];
  assert.ok(chapter.speechBlocks.some(block=>block.kind==='heading' && chapter.text.slice(block.from,block.to)==='Capítulo IV'));
  assert.match(chapters[1].text, /End of the story/);
});

test('a single bulk request recovers legacy saved scans without rescanning, crossing accounts or duplicating books', async t => {
  let calls = 0;
  const { service, id, library, scheduler, start } = await setup(t, async () => 'Page ' + (++calls));
  const second = service.create(owner, { ...input, title: 'Another', numbered: false }).id;
  await start();
  for (const index of [0, 1]) await service.upload(second, owner, index, jpeg);
  service.start(second, owner);
  scheduler.resume();
  await until(() => service.saved(owner).length === 2);
  assert.deepEqual(service.saved('other'), []);
  assert.throws(() => service.importSaved([id], 'other'), { status: 404 });
  assert.throws(() => service.importSaved([id, 'missing'], owner), { status: 404 });
  assert.equal(service.saved(owner).length, 2);
  service.importSaved([id, second, id], owner);
  assert.throws(() => service.importSaved([id], owner), { status: 409 });
  await until(() => !service.list().length);
  assert.equal(calls, 4);
  assert.deepEqual(library.snapshot({ id: owner }).books.map(book => book.title).sort(), ['Another', 'Story']);
  const book = library.getBook(second, { id: owner });
  const chapters = await extractBook(book, library.filePath(book));
  assert.equal(chapters[0].title, 'Chapter 2');
  assert.match(chapters[0].text, /Page \d.*Page \d/s);
});

test('blank OCR pages stay reviewable and failed imports preserve their scans', async t => {
  const { service, id, scheduler, start, library, ocr } = await setup(t, async () => '', { autoImport: true });
  const badFolder = service.create(owner, { ...input, autoImport: true, fields: { categoryId: 'deleted' } }).id;
  await start(); scheduler.resume();
  await until(() => service.saved(owner).length === 1);
  assert.match(service.saved(owner)[0].error, /Page 1/);
  assert.deepEqual(service.review(id, owner).texts, ['', '']);
  assert.throws(() => library.getBook(id), { status: 404 });
  ocr.extractPage = async () => 'Text saved';
  for (const index of [0, 1]) await service.upload(badFolder, owner, index, jpeg);
  service.start(badFolder, owner);
  await until(() => service.saved(owner).length === 2);
  assert.match(service.saved(owner).find(row => row.id === badFolder).error, /category/i);
  assert.equal(service.review(badFolder, owner).texts[0], 'Text saved');
});

test('image OCR applies one divider across a background scan and keeps single pages full width', async t => {
  const sent = [], layout = { divider: 54, rtl: true, single: [1], removePageNumbers: true };
  const { service, scheduler, id, start } = await setup(t, async (_image, _language, _signal, options) => {
    sent.push(options.layout);
    return 'Text';
  }, { layout });
  await start();
  scheduler.resume();
  await until(() => service.list()[0].state === 'ready');
  assert.deepEqual(sent, [{ removePageNumbers: true }, { ...layout, single: [] }]);
  assert.deepEqual(service.review(id, owner).layout, layout);
});
