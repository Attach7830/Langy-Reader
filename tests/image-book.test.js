import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { imageBook } from '../src/image-book.js';
import { windowPixels } from '../shared/ocr-layout.js';

test('the same OCR window scales to each source size without cutting off partial pixels', () => {
  const bounds = [.29,.14,.55,.57];
  assert.deepEqual(windowPixels(bounds,100,100),[29,14,26,43]);
  assert.deepEqual(windowPixels(bounds,201,101),[58,14,53,44]);
  assert.deepEqual(windowPixels(null,640,800),[0,0,640,800]);
});

async function setup(t, results, drafts) {
  const dom = new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const { document, Event, File, Blob } = dom.window;
  const globals = { document, Event, Option: dom.window.Option, FormData: dom.window.FormData,
    createImageBitmap: async () => ({ width: 1024, height: 1200, close() {} }) };
  for (const [name, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => saved ? Object.defineProperty(globalThis, name, saved) : delete globalThis[name]);
  }
  t.after(() => dom.window.close());
  t.mock.method(URL, 'createObjectURL', () => 'blob:preview');
  const crops = [];
  t.mock.method(dom.window.HTMLCanvasElement.prototype, 'getContext', () => ({
    fillRect() {}, drawImage(bitmap, ...args) { crops.push(args.slice(0, 4)); },
  }));
  t.mock.method(dom.window.HTMLCanvasElement.prototype, 'toBlob', (resolve) => resolve(new Blob(['page'], { type: 'image/jpeg' })));
  t.mock.method(globalThis, 'fetch', async (path, { body, method }) => {
    if (path === '/api/imports/image-drafts' && !method) return Response.json({ scans: drafts?.saved || [] });
    if (drafts && path.startsWith('/api/imports/image-drafts')) return drafts(path.slice('/api/imports/image-drafts'.length), method, body);
    assert.equal(path, '/api/imports/image-ocr');
    if (!body) return Response.json({ languages: ['eng', 'spa', 'por'] });
    assert.equal(body.get('language'), 'spa');
    assert.equal(body.getAll('image').length, 1);
    assert.equal(body.get('image').type, 'image/jpeg');
    const item = await results.shift();
    return item instanceof Response ? item : Response.json({ text: item });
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
  const field = selector => document.querySelector(selector);
  const change = (selector, value, event = 'input') => {
    field(selector).value = value;
    field(selector).dispatchEvent(new Event(event));
  };
  const upload = async paths => {
    const input = field('#image-folder');
    const files = paths.map(path => {
      const file = new File(['image'], path.split('/').at(-1));
      Object.defineProperty(file, 'webkitRelativePath', { value: path });
      return file;
    });
    Object.defineProperty(input, 'files', { configurable: true, value: files });
    input.dispatchEvent(new Event('change'));
    await new Promise(setImmediate);
  };
  return { form, ui, add, click, editor, Event, upload, field, change, crops,
    select: i => change('#image-pages', String(i), 'change'),
    zip: async () => JSZip.loadAsync(await (await ui.epub()).arrayBuffer()) };
}

test('OCR windows stage a selection before scanning, follow reordered pages and only rescan changed pages', async t => {
  const { ui, field, click, upload, add, select, change, crops, zip } = await setup(t,
    ['first', 'second', 'third', 'fourth', 'fifth', 'rescanned']);
  const edge = (n, v) => change('#image-window-precise label:nth-child(' + n + ') input', String(v), 'change');
  click('#image-windows');
  await upload(['Book/3.png','Book/2.png','Book/1.png','Book/4.png']);
  assert.deepEqual(crops, []);
  assert.equal(field('#image-pause').textContent,'Start OCR');
  edge(1,25); edge(2,10); edge(3,75); edge(4,90);
  click('#image-window-all');
  await add('5.png');
  assert.equal(field('#image-window-size').textContent,'50% × 80%');
  select(1); edge(2,20);
  click('#image-window-pick');
  change('#image-window-ranges','3,6');
  assert.equal(field('#image-window-apply').disabled,true);
  change('#image-window-ranges','3–4');
  click('#image-window-pages label:nth-child(3) input');
  assert.equal(field('#image-window-ranges').value,'4');
  click('#image-window-apply');
  click('#image-later'); // 1, 3, 2, 4, 5
  click('#image-prev');
  assert.equal(field('#image-window-size').textContent,'50% × 80%');
  click('#image-window-reset');
  await assert.rejects(ui.epub(), /Resume/);
  click('#image-pause'); await new Promise(setImmediate);
  const a = [256,120,512,960], b = [256,240,512,840];
  assert.deepEqual(crops, [a,[0,0,1024,1200],b,b,a]);
  click('#image-next'); edge(1,0);
  await assert.rejects(ui.epub(), /Resume/);
  const savedWindow = globalThis.window;
  globalThis.window = { confirm: () => false };
  try {
    click('#image-pause'); await new Promise(setImmediate);
    assert.equal(crops.length, 5);
    globalThis.window.confirm = () => true;
    click('#image-pause'); await new Promise(setImmediate);
  } finally {
    if (savedWindow) globalThis.window = savedWindow;
    else delete globalThis.window;
  }
  assert.equal(crops.length,6);
  assert.deepEqual(crops.at(-1),[0,240,768,840]);
  assert.match(await (await zip()).file('EPUB/page-3.xhtml').async('string'), /rescanned/);
  ui.reset(); await ui.show(true);
  await add('another.png');
  assert.deepEqual(crops.at(-1),[0,0,1024,1200]);
});

test('background scan transmits per-page windows and restores them for review', async t => {
  let manifest;
  const { ui, field, click, upload, change, crops } = await setup(t, [], async (path, method, body) => {
    if (path === '') { manifest = JSON.parse(body); return Response.json({ id: 'job' }); }
    if (path === '/job') return Response.json({ ...manifest, texts: ['First', 'Next'] });
    return new Response(null, { status: 204 });
  });
  field('#book-dialog').close = () => {};
  click('#image-background'); click('#image-review-first'); click('#image-windows');
  await upload(['Story/Chapter/10.png','Story/Chapter/1.png']);
  assert.equal(manifest, undefined);
  change('#image-window-precise label:nth-child(2) input','25','change');
  click('#image-later');
  click('#image-pause'); await new Promise(setImmediate);
  assert.deepEqual(manifest.windows, [null, [0,0.25,1,1]]);
  assert.deepEqual(crops, [[0,0,1024,1200],[0,0,1024,1200]]);
  ui.reset(); await ui.show(true,'job');
  assert.equal(field('#image-window-box').hidden,true);
  click('#image-next');
  assert.equal(field('#image-window-box').hidden,false);
  assert.equal(field('#image-window-size').textContent,'100% × 75%');
  assert.equal(field('#image-batch').hidden,true);
});

test('image OCR offers Portuguese outside the reading list and passes the chosen code to background scans', async t => {
  let manifest;
  const { field, change, click, upload } = await setup(t, [], async (path, method, body) => {
    if (path === '') { manifest = JSON.parse(body); return Response.json({ id: 'job' }); }
    return new Response(null, { status: 204 });
  });
  const picker = field('#image-language');
  assert.equal(picker.value, 'spa');
  assert.equal(picker.options[0].text, 'Spanish (spa)');
  assert.equal(picker.querySelector('[value="por"]').text, 'Portuguese (por)');
  field('#book-dialog').close = () => {};
  change('#image-language', 'por', 'change');
  click('#image-background');
  await upload(['Livro/1.png']);
  assert.equal(manifest.language, 'por');
});

test('background OCR defaults to automatic import and keeps the selected chapter numbering', async t => {
  let manifest, closed = false;
  const { click, upload, field } = await setup(t, [], async (path, method, body) => {
    if (path === '') { manifest = JSON.parse(body); return Response.json({ id: 'job' }); }
    return new Response(null, { status: 204 });
  });
  field('#book-dialog').close = () => { closed = true; };
  click('#image-background'); click('#image-numbered');
  await upload(['Story/Ten.png']);
  assert.equal(manifest.autoImport, true);
  assert.equal(manifest.numbered, true);
  assert.equal(closed, true);
});

test('saved scans can be imported together without choosing files or sending new images', async t => {
  const calls = [];
  const api = async (path, method, body) => {
    calls.push([path, method, JSON.parse(body)]);
    return Response.json({ queued: true });
  };
  api.saved = [{ id: 'a', title: 'Book One', total: 10 }, { id: 'b', title: 'Book Two', total: 6 }];
  const { field, click } = await setup(t, [], api);
  field('#book-dialog').close = () => {};
  assert.equal(field('#image-saved').hidden, false);
  assert.match(field('#image-saved').textContent, /Book One/);
  click('#image-import-all');
  await new Promise(setImmediate);
  assert.deepEqual(calls, [['/import', 'POST', { ids: ['a', 'b'] }]]);
});

test('background uploads pages in order, closes after acceptance and reopens for editing', async t => {
  const calls = [];
  let manifest, closed = false;
  const { ui, click, upload, field, editor, select, change, zip } = await setup(t, [], async (path, method, body) => {
    calls.push(path);
    if (path === '') { manifest = JSON.parse(body); return Response.json({ id: 'job' }); }
    if (path === '/job/start') { assert.equal(closed, false); return Response.json({ queued: true }); }
    if (path === '/job') return Response.json({ ...manifest, texts: ['First', 'Next'] });
    assert.equal(method, 'POST');
    assert.equal(body.get('image').type, 'image/jpeg');
    return new Response(null, { status: 204 });
  });
  field('#book-dialog').close = () => { closed = true; };
  click('#image-background'); click('#image-review-first'); click('#image-numbered');
  click('#image-layout [data-layout-chapters]');
  await upload(['Story/Ten/10.png', 'Story/Ten/2.png']);
  assert.deepEqual(calls, ['', '/job/pages/0', '/job/pages/1', '/job/start']);
  assert.equal(closed, true);
  assert.equal(manifest.autoImport, false);
  assert.equal(manifest.chapterBreaks, true);
  assert.deepEqual(manifest.chapters, [{ title: 'Ten', names: ['2.png', '10.png'] }]);
  ui.reset();
  await ui.show(true, 'job');
  assert.equal(ui.draftId, 'job');
  assert.equal(field('#image-layout [data-layout-chapters]').checked,true);
  assert.equal(field('#image-chapter-title').value, '1');
  assert.equal(editor.value, 'First');
  click('#image-numbered');
  change('#image-chapter-title', 'Chapter X');
  select(1);
  assert.equal(editor.value, 'Next');
  assert.equal(field('#image-preview').getAttribute('src'), '/api/imports/image-drafts/job/pages/1');
  assert.match(await (await zip()).file('EPUB/nav.xhtml').async('string'), /Chapter X/u);
});

test('individual image scans retain edits, support reordering and produce one text EPUB', async (t) => {
  const results = ['Una historia', '', 'Otra página', 'Borrar'];
  const { ui, add, click, editor, Event } = await setup(t, results);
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

test('story folders group and sort pages, preserve edits and export matching headings and navigation', async t => {
  const { field, form, upload, select, editor, change, click, zip, ui } = await setup(t, ['Dos', 'Diez', 'Final', 'Revisado']);
  await upload(['Cuentos/Capítulo 10/1.png', 'Cuentos/Capítulo 2/10.JPG', 'Cuentos/Capítulo 2/2.webp',
    'Cuentos/Capítulo 2/notes.txt', 'Cuentos/.hidden.png', 'Cuentos/__MACOSX/cache.png']);
  const title = field('#image-chapter-title');
  assert.equal(form.elements.title.value, 'Cuentos');
  assert.equal(field('#image-pages').options.length, 3);
  assert.match(field('#image-pages').options[0].text, /2.webp/u);
  assert.equal(title.value, 'Capítulo 2');
  change('#image-chapter-title', 'Dos & <tres>');
  select(1);
  assert.equal(title.value, 'Dos & <tres>');
  assert.equal(editor.value, 'Diez');
  change('#image-text', '');
  click('#image-rescan'); await new Promise(setImmediate);
  assert.equal(title.value, 'Dos & <tres>');
  click('#image-earlier');
  let epub = await zip();
  assert.equal(epub.file('EPUB/page-3.xhtml'), null);
  assert.match(await epub.file('EPUB/page-1.xhtml').async('string'), /<h1[^>]*>Dos &amp; &lt;tres&gt;<\/h1>.*Revisado.*Dos/u);
  assert.match(await epub.file('EPUB/nav.xhtml').async('string'), />Dos &amp; &lt;tres&gt;<.*>Capítulo 10</u);
  click('#image-chapter-later');
  epub = await zip();
  assert.match(await epub.file('EPUB/page-1.xhtml').async('string'), /Final/u);
  assert.match(await epub.file('EPUB/page-2.xhtml').async('string'), /Revisado.*Dos/u);
  change('#image-chapter-title', '   ');
  await assert.rejects(ui.epub(), /chapter title/u);
});

test('flat folders use file stems and can switch to ascending chapter names without losing custom titles', async t => {
  const { field, form, upload, select, editor, change, click, zip, ui } = await setup(t, ['Uno','Dos','Tres']);
  form.elements.title.value = 'Custom book';
  await upload(['Book/Story.10.png','Book/Story.2.jpeg','Book/Story.1.png']);
  const title = field('#image-chapter-title');
  assert.equal(form.elements.title.value, 'Custom book');
  assert.equal(title.value, 'Story.1');
  select(2);
  assert.equal(title.value, 'Story.10');
  change('#image-chapter-title','Final');
  click('#image-numbered');
  assert.equal(title.value, '3');
  click('#image-earlier');
  assert.equal(title.value, '2');
  assert.equal(editor.value, 'Tres');
  select(0); click('#image-remove');
  assert.equal(title.value, '1');
  const epub = await zip();
  assert.match(await epub.file('EPUB/nav.xhtml').async('string'), /page-1.xhtml">1<.*page-2.xhtml">2</u);
  assert.match(await epub.file('EPUB/page-1.xhtml').async('string'), /<h1[^>]*>1<\/h1>.*Tres/u);
  click('#image-numbered'); assert.equal(title.value, 'Final');
  ui.reset();
  assert.equal(field('#image-numbered').checked, false);
});

test('paused folder scans retain completed work, resume pending pages and flag failures', async t => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { upload, click, ui, field, editor, change, zip } = await setup(t, ['Finished', pending, '', 'Last']);
  await upload(['Root/1.png', 'Root/2.png', 'Root/3.png']);
  click('#image-pause'); release('Interrupted'); await new Promise(setImmediate);
  await assert.rejects(ui.epub(), /Resume scanning/u);
  assert.equal(editor.value, 'Finished');
  click('#image-pause'); await new Promise(setImmediate);
  assert.equal(field('#image-pages').selectedIndex, 1);
  await assert.rejects(ui.epub(), /Page 2 has no text/u);
  change('#image-text','Corrected');
  const epub = await zip();
  assert.match(await epub.file('EPUB/page-1.xhtml').async('string'), /Finished/u);
  assert.match(await epub.file('EPUB/page-2.xhtml').async('string'), /Corrected/u);
  assert.match(await epub.file('EPUB/page-3.xhtml').async('string'), /Last/u);
});

test('a busy OCR service pauses the folder before any more images are sent', async t => {
  const results = [Response.json({error:'Busy'}, {status:409}), 'Introduction\nFirst paragraph', 'Last paragraph'];
  const { upload, click, ui, field, zip, change } = await setup(t, results);
  await upload(['Story/1.png','Story/2.png']);
  assert.equal(results.length, 2);
  assert.equal(field('#image-error').textContent, 'Busy');
  await assert.rejects(ui.epub(), /Resume scanning/u);
  click('#image-pause'); await new Promise(setImmediate);
  change('#image-chapter-title', 'Introduction');
  const page = await (await zip()).file('EPUB/page-1.xhtml').async('string');
  assert.equal(page.match(/Introduction/gu).length, 2, 'title and heading without duplicate body text');
  assert.match(page, /First paragraph/u);
});

test('image layout stores one-based scan exceptions and independent number filtering', async t => {
  let manifest;
  const { ui, field, click, change, upload } = await setup(t, [], async (path, method, body) => {
    if (!path) { manifest = JSON.parse(body); return Response.json({id:'job'}); }
    if (path === '/job') return Response.json({ ...manifest, texts: ['First','Second','Third'] });
    return new Response(null, {status:204});
  });
  field('#book-dialog').close = () => {};
  click('#image-background');
  click('#image-layout [data-layout-split]');
  change('#image-layout [data-layout-single]', '1, 2–3');
  change('#image-layout [data-layout-divider]', '57');
  click('#image-layout [data-layout-numbers]');
  await upload(['Story/1.png','Story/2.png','Story/3.png']);
  assert.deepEqual(manifest.layout, { divider:57, single:[1,2,3], rtl:false, removePageNumbers:true });
  ui.reset();
  await ui.show(true, 'job');
  assert.equal(field('#image-layout [data-layout-except]').checked,true);
  click('#image-layout [data-layout-except]');
  assert.equal(field('#image-layout [data-layout-single]').value,'2–3');
});

test('uploaded scans use optional heading spacing even after editing the recognized text', async t => {
  const { click, add, zip, editor, Event } = await setup(t,['Some text.']);
  click('#image-layout [data-layout-chapters]');
  await add('Historia.png');
  editor.value='Capítulo IV\nTexto de la página.';
  editor.dispatchEvent(new Event('input'));
  assert.match(await (await zip()).file('EPUB/page-1.xhtml').async('string'),/<h2 dir="auto">Capítulo IV<\/h2><p dir="auto">Texto/u);
});
