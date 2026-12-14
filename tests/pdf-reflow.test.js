import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import JSZip from 'jszip';
import { openLibrary } from '../server/books.js';
import { openPDFOCR } from '../server/pdf-ocr.js';
import { formatPages, pageLines, reflowPDF } from '../server/pdf-reflow.js';
import { openLearning } from '../server/learning.js';
import { pdfEpub } from '../shared/pdf-epub.js';

// Invisible positioned text, as in an already scanned PDF. Interleave the two
// columns in the stream so reading order has to come from the page geometry.
function document(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (4 + 2 * i) + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const lines of pages) {
    const stream = lines.map(([x, y, text, size = 12]) => 'BT 3 Tr /F1 ' + size + ' Tf ' + x + ' ' + y + ' Td (' + text + ') Tj ET\n').join('');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (objects.length + 2) + ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  }
  let data = '%PDF-1.4\n', entries = '0000000000 65535 f \n';
  for (const [i, object] of objects.entries()) {
    entries += String(data.length).padStart(10, '0') + ' 00000 n \n';
    data += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const start = data.length;
  return Buffer.from(data + 'xref\n0 ' + (objects.length + 1) + '\n' + entries +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF');
}

const source = document([
  [[134, 750, 'I'], [97, 708, 'Early voyages', 17], [340, 708, 'Right begins.'],
    [28, 580, 'The crossing and its'], [340, 580, 'Right continues.'], [28, 564, 'consequences'],
    [28, 520, '1. Travellers arrived.'], [28, 504, 'Some stayed.'], [28, 420, 'A second topic', 16],
    [28, 384, 'Later in the story.'], [120, 22, '25'], [470, 22, '26']],
  [[55, 560, 'Left'], [374, 560, 'Right'], [70, 524, 'Next line.']],
]);

test('existing text retains several headings on one scan with separate sides, exceptions, order and page numbers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pdf-reflow-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'source.pdf');
  await writeFile(path, source);
  const layout = { divider: 47, rtl: true, single: [2], removePageNumbers: true };
  const signal = new AbortController().signal;
  const pages = await reflowPDF(path, { layout, sectionHeadings: true }, signal);
  assert.deepEqual(pages[0].text.split('\n\n'), ['Right begins. Right continues.', 'I', 'Early voyages',
    'The crossing and its consequences', '1. Travellers arrived. Some stayed.', 'A second topic', 'Later in the story.']);
  assert.deepEqual(pages[0].headings, [1, 2, 3, 5]);
  assert.equal(pages[1].text, 'Left Right Next line.');
  const plain = await reflowPDF(path, { layout: { ...layout, rtl: false }, sectionHeadings: false }, signal);
  assert.equal(plain[0].headings.length, 0);
  assert.equal(plain[0].text.split('\n\n').length, 2);
  assert.ok(plain[0].text.startsWith('I Early voyages'));
  await assert.rejects(reflowPDF(path, { layout: { divider: 50, single: [3] } }, signal), /outside the PDF/u);
  await writeFile(path, document([[]]));
  await assert.rejects(reflowPDF(path, {}, signal), /No readable text/u);
});

test('section headings coexist with recurring titles and never require three pages themselves', () => {
  const make = () => Array.from({ length: 3 }, (_, i) => pageLines([
    { text: 'Running title ' + (i + 1), x: 20, y: 34, size: 10, width: 100 },
    { text: 'La lectura y', x: 20, y: 204, size: 12, width: 100 },
    { text: 'la escritura', x: 20, y: 220, size: 12, width: 100 },
    { text: '1. Esta es una oración.', x: 20, y: 256, size: 12, width: 195 },
    { text: 'El texto continúa.', x: 20, y: 272, size: 12, width: 170 },
  ], 580, 800, {}, i + 1));
  const [clean] = formatPages(make(), { sectionHeadings: true, headerMode: 'remove' });
  assert.deepEqual(clean.headings, [0]);
  assert.equal(clean.text, 'La lectura y la escritura\n\n1. Esta es una oración. El texto continúa.');
  const [spaced] = formatPages(make(), { sectionHeadings: true, headerMode: 'separate' });
  assert.deepEqual(spaced.headings, [1]);
  assert.equal(spaced.text, 'Running title 1\n\n' + clean.text);
});

async function until(read) {
  for (let i = 0; i < 400; i++) {
    const value = read();
    if (value) return value;
    await delay(30);
  }
  throw new Error('Layout job timed out');
}

test('rebuilding an EPUB uses no OCR request, keeps the original PDF and reviewed text, and persists across restarts', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-reflow-'));
  const library = await openLibrary(dir), path = join(library.uploads, 'original.pdf');
  await writeFile(path, source);
  let book = await library.importBook('reflow', { path, size: source.length, originalname: 'story.pdf' }, { language: 'en' });
  library.saveBookmark(book.id, { target: 1, label: 'Start here', note: 'Saved' });
  const ocr = await openPDFOCR(dir, { library, request() { assert.fail('Reflow must not call the OCR engine'); } });
  let learning;
  t.after(async () => { ocr.close(); await learning?.remove(book.id); await rm(dir, { recursive: true, force: true }); });
  const options = { mode: 'reflow', layout: { divider: 47, single: [2], removePageNumbers: true }, sectionHeadings: true, chapterBreaks: true };
  assert.throws(() => ocr.queue({ ...book, canEdit: false }, options), { status: 403 });
  assert.throws(() => ocr.queue(book, { ...options, sectionHeadings: 'true' }), { status: 422 });
  assert.throws(() => ocr.queue(book, { ...options, chapterBreaks: 'true' }), { status:422 });
  const apply = async () => {
    ocr.queue(book, options);
    await until(() => {
      const job = ocr.status(book);
      assert.notEqual(job.state, 'error', job.error);
      return job.state === 'ready';
    });
    book = library.getBook(book.id);
  };
  await apply();
  assert.equal(book.contentRevision, '');
  assert.ok(book.pdfLayoutRevision);
  assert.equal(ocr.status(book).scannedPages, 0);
  assert.equal(ocr.status(book).sectionHeadings, true);
  assert.equal(library.bookmarks(book.id)[0].note, 'Saved');
  assert.deepEqual(await readFile(library.filePath(book)), source);
  const reopened = await openLibrary(dir);
  assert.equal(reopened.getBook(book.id).chapterBreaks,1);
  assert.equal(ocr.status(book).chapterBreaks,true);
  assert.deepEqual(reopened.pdfLayout(reopened.getBook(book.id)), library.pdfLayout(book));
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).pathname, '/analyze');
    return Response.json({ tokens: [], lemmas: [], method: 'contextual' });
  });
  learning = await openLearning(dir, library, false, {}, { autoRepair: false });
  const indexed = () => until(() => learning.pdfReview(book, 2).state === 'ready');
  await indexed();
  const review = learning.pdfReview(book, 2);
  learning.savePdfReview(book, { revision: review.revision, edits: [{ page: 2, text: 'A manual correction.' }], excluded: [] });
  await indexed();
  const first = learning.epubRevision(book);
  options.layout.rtl = true;
  await apply();
  await indexed();
  assert.notEqual(learning.epubRevision(book), first);
  assert.equal(learning.pdfReview(book, 2).page.text, 'A manual correction.');
  const zip = await JSZip.loadAsync(await pdfEpub(book, learning.epubText(book)));
  const html = await zip.file('EPUB/page-1.xhtml').async('text');
  assert.ok(html.includes('<h2 dir="auto">The crossing and its consequences</h2><p dir="auto">1. Travellers arrived. Some stayed.</p>'));
  assert.ok(html.includes('margin: 1.4em 0 1em'));
  assert.ok(html.indexOf('Right begins.') < html.indexOf('Early voyages'));
  assert.deepEqual(await readFile(library.filePath(book)), source);
});

test('tight chapter lines get an optional paragraph break for embedded text and image scans', async t => {
  const scan = document([[[60,700,'Chapter IV'],[60,684,'The river ran.'],[60,668,'Another line.']]]);
  const signal = new AbortController().signal;
  const [normal] = await reflowPDF(scan,{},signal);
  assert.equal(normal.text,'Chapter IV The river ran. Another line.');
  const [spaced] = await reflowPDF(scan,{chapterBreaks:true},signal);
  assert.equal(spaced.text,'Chapter IV\n\nThe river ran. Another line.');
  assert.deepEqual(spaced.headings,[0]);
  const dir = await mkdtemp(join(tmpdir(),'langy-chapter-breaks-'));
  const library = await openLibrary(dir);
  const service = await openPDFOCR(dir,{ library, request: async url => {
    if (url.pathname==='/ocr/languages') return Response.json({languages:['eng']});
    assert.notEqual(url.pathname,'/pdf');
    return new Response(scan);
  } });
  t.after(async()=>{await service.close(); library.close?.(); await rm(dir,{recursive:true,force:true});});
  const {createCanvas} = await import('@napi-rs/canvas');
  const result = await service.extractPage(createCanvas(64,64).toBuffer('image/jpeg'),'eng',signal,{chapterBreaks:true});
  assert.equal(result,spaced.text);
});
