import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { repairSplitWords, ocrSentenceText } from '../shared/ocr-words.js';
import { sentences } from '../server/sentence-translations.js';
import { pdfEdition, pdfEpub } from '../src/pdf-epub.js';

const book = { id: 'test', format: 'pdf', title: 'Lectura', language: 'es', sectionHeadings: true };

test('spacing the saved OCR edition respects the original page map, split titles and explicit section headings', async () => {
  const pages = [
    { number: 1, text: 'El último párrafo termina en' },
    { number: 2, text: 'otra página.\n\nCapítulo IV\nUn día nuevo.\n\nUn subtítulo\n\nSigue la historia.', headings: [2] },
    { number: 4, text: '2\n车老师\n第二天，来了一个小学老师。' },
  ];
  const original = structuredClone(pages);
  const edition = { pages, total: 4, spaceHeadings: true };
  const { archive, pdfSource } = await pdfEdition(book, edition);
  assert.deepEqual(pdfSource.sections, [[1, 2], [4]]);
  const reader = await JSZip.loadAsync(archive), saved = await JSZip.loadAsync(await pdfEpub(book, edition));
  const page = (zip, n) => zip.file('EPUB/page-' + n + '.xhtml').async('text');
  const first = await page(reader, 1);
  assert.equal(first, await page(saved, 1));
  assert.match(first, /data-pdf-page="2"/);
  assert.match(first, /<h2 dir="auto">Capítulo IV<\/h2><p dir="auto">Un día nuevo\.<\/p><h2 dir="auto">Un subtítulo<\/h2>/);
  assert.match(await page(saved, 4), /<h2 dir="auto">2\n车老师<\/h2><p dir="auto">第二天/);
  assert.deepEqual(pages, original);
});

test('spaced hyphens, wrapped words, nonbreaking spaces and discretionary hyphens in Spanish OCR', () => {
  const source = 'La lectura co- mienza. Po-\u00a0demos leer to- das las pa-\r\n labras\n' +
    'en el con- texto: tele‐ visión, intertex- tura, tam- bién, condi- ciones, expre- sión,\n' +
    're- trospectivamente, te- le- visión, ilus\u00ad tración y pá\u00adgina.';
  const expected = 'La lectura comienza. Podemos leer todas las palabras\n' +
    'en el contexto: televisión, intertextura, también, condiciones, expresión,\n' +
    'retrospectivamente, televisión, ilustración y página.';
  assert.equal(repairSplitWords(source, 'es-MX'), expected);
  assert.equal(repairSplitWords(expected, 'es'), expected);
});

test('protect compounds, dialogue, paragraph breaks, ranges and suspended hyphens', () => {
  const source = '—Hola. 2010-2012, 10- 12, x - y. Teórico-práctico y well-known.\n' +
    'pre- y posguerra, mono- o bilingüe, e-mail, siglas ABC- DEF, fin-\n\nnuevo.';
  assert.equal(repairSplitWords(source, 'es'), source);
  assert.equal(repairSplitWords('teórico- práctico', 'es'), 'teórico-práctico');
  const lookup = ({ word }) => ({ senses: ['well-known', 'computer'].includes(word) ? [{}] : [] });
  assert.equal(repairSplitWords('A well- known com- puter.', 'en', lookup), 'A well-known computer.');
  assert.equal(repairSplitWords('pre- and post-war', 'en', lookup), 'pre- and post-war');
});

test('the EPUB joins continuations and retains each source page for contents, lookup and navigation', async () => {
  const pages = [
    { number: 1, text: 'Galeno aplicaba a los' },
    { number: 2, text: 'venenos.\n\nOtro apartado\n\nLa lectura co-', headings: [1] },
    { number: 3, text: 'mienza aquí.\n\nTexto sin terminar' },
    { number: 4, text: 'nuevo apartado\n\nTexto', headings: [0] },
    { number: 6, text: 'otro texto completo.' },
    { number: 7, text: 'otro apartado', headings: [0] },
    { number: 8, text: 'nuevo texto.' },
    { number: 9, text: 'otra página.' },
  ];
  const edition = { pages, total: 9 };
  const { archive, pdfSource } = await pdfEdition(book, edition);
  assert.deepEqual(pdfSource.sections, [[1, 2, 3], [4], [6], [7], [8], [9]]);
  assert.deepEqual(pdfSource.locate(2), { number: 2, index: 0 });
  assert.deepEqual(pdfSource.locate(5), { number: 6, index: 2 });
  assert.deepEqual(pdfSource.contents.map(item => item.target), pages.map(p => p.number));
  const zip = await JSZip.loadAsync(archive);
  assert.equal(zip.file('EPUB/page-2.xhtml'), null);
  const xhtml = await zip.file('EPUB/page-1.xhtml').async('string');
  const dom = new JSDOM(xhtml, { contentType: 'application/xhtml+xml' });
  const { body } = dom.window.document;
  assert.match(body.textContent, /Galeno aplicaba a los venenos\./);
  assert.match(body.textContent, /La lectura comienza aquí\./);
  assert.equal(body.querySelector('h2').textContent, 'Otro apartado');
  const root = pdfSource.root(body, 2);
  assert.equal(root.firstElementChild.textContent, 'venenos.');
  assert.equal(pdfSource.pageAt(root.firstElementChild.firstChild, 0), 2);
  assert.equal(pdfSource.pageAt(null, 2), 6);
  dom.window.close();
  assert.match(await zip.file('EPUB/nav.xhtml').async('string'), /page-1\.xhtml#page-2/);
  const exported = await JSZip.loadAsync(await pdfEpub(book, edition));
  assert.equal(await exported.file('EPUB/page-1.xhtml').async('string'), xhtml);
  assert.doesNotMatch(await exported.file('EPUB/page-4.xhtml').async('string'), /data-pdf-page/);
});

test('image chapters are distinct even if the text looks like a continuation', async () => {
  const pages = [{ number: 1, text: 'Una frase' }, { number: 2, text: 'sin título' }];
  const zip = await JSZip.loadAsync(await pdfEpub(book, { pages, chapterHeadings: true }));
  assert.match(await zip.file('EPUB/page-2.xhtml').async('string'), /<h1 dir="auto">Page 2<\/h1>/);
});

test('in-page OCR gaps after articles reflow without changing the source, page anchors or headings', async () => {
  const text = 'De otro modo: la basura es el\n\nconcepto de un fenómeno.\n\nOtro párrafo.\n\nVuelve a la\n\nsección especial\n\ncontinúa aquí.';
  const pages = [{ number: 3, text, headings: [4] }];
  for (const chapterHeadings of [false, true]) {
    const zip = await JSZip.loadAsync(await pdfEpub(book, { pages, chapterHeadings }));
    const xhtml = await zip.file('EPUB/page-3.xhtml').async('string');
    const dom = new JSDOM(xhtml, { contentType: 'application/xhtml+xml' });
    const { body } = dom.window.document;
    assert.match(body.textContent, /la basura es el concepto de un fenómeno/);
    const paragraphs = [...body.querySelectorAll('p')];
    assert.deepEqual(paragraphs.map(p => p.style.display), ['inline','inline','','','']);
    assert.equal(body.querySelector('h2').textContent, 'sección especial');
    assert.equal(pages[0].text, text);
    dom.window.close();
  }
});

test('the same OCR gap produces one translatable sentence without moving the next sentence', () => {
  const original = 'La basura es el\r\n\r\nconcepto de un fenómeno. Otra frase.';
  const text = ocrSentenceText(original,'es');
  assert.equal(text.length,original.length);
  const pairs = sentences({ text },'es');
  assert.deepEqual(pairs.map(({from,to}) => original.slice(from,to)),['La basura es el\r\n\r\nconcepto de un fenómeno.','Otra frase.']);
  assert.equal(ocrSentenceText(original,'es',[0]),original);
  assert.equal(ocrSentenceText(original,'es',[1]),original);
  assert.equal(ocrSentenceText('Abrió la\n\nPuerta del Sol','es'),'Abrió la\n\nPuerta del Sol');
});

test('Mandarin dialogue keeps an OCR line wrap inside a single translation without shifting offsets', () => {
  for (const gap of ['\n','\r\n','\n\n','\r\n  \r\n']) {
    const first = '他说：“这' + gap + '只小猫真大！', next = '它有多重？”';
    const original = first + next;
    const text = ocrSentenceText(original, 'zh-Hans');
    assert.equal(text.length, original.length);
    assert.deepEqual(sentences({ text }, 'zh-Hans').map(p => original.slice(p.from,p.to)), [first, next]);
  }
  for (const text of ['他说：“真大！\n它有多重？”', '第一章\n\n小猫', '她说：“走吧。”\n\n他说：“好！”']) {
    assert.equal(ocrSentenceText(text, 'zh'), text);
  }
  const title = '他说：“这\n\n第二章';
  assert.equal(ocrSentenceText(title, 'zh', [1]), title);
});
