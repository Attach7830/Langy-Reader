import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import * as xml from '@xmldom/xmldom';
import { exportEpub } from '../shared/epub-export.js';
import { formatEpub } from '../src/epub-format.js';
import { spaceChapterHeadings } from '../src/epub-outline.js';
import { chapterHeadingCandidates, chapterTitleRange, headingSpeechBlocks, markHeadingBreaks, spokenHeadings, withChapterTitle } from '../shared/epub-headings.js';
import { applyChapterTitle } from '../shared/epub-title-layout.js';
import { applyPageTitles, pdfEpub } from '../shared/pdf-epub.js';
import { readingText, readingBlocks } from '../shared/reading-text.js';
import { maskMatches, patternMatcher, withoutMatches } from '../shared/exclusion-patterns.js';
import { epubPatternMatcher, filterEpubPages, removeEpubMatches } from '../shared/epub-patterns.js';

test('printed patterns handle adjacent and split inline notes without changing nearby text or markup', t => {
  const dom = new JSDOM('<p>小学<a id="note" href="#back">[3<em>4</em>]</a>老师［ ３５ ］【36】，来了。</p>' +
    '<p id="back">See [1] [2] <b>these</b> (3), please.</p><p>Page 4 of 8</p><p>https://example.org/5</p>');
  t.after(() => dom.window.close());
  const { body } = dom.window.document;
  const forSection = epubPatternMatcher({ patterns: ['[number]', '(number)', 'Page number of number'], sectionKeys: ['epub:0'] });
  assert.equal(removeEpubMatches(body, forSection('epub:1')), false);
  assert.equal(removeEpubMatches(body, forSection('epub:0')), true);
  assert.deepEqual([...body.children].map(p => p.textContent), ['小学老师，来了。','See these, please.','','https://example.org/5']);
  assert.equal(body.querySelector('#note').getAttribute('href'), '#back');
  assert.equal(body.querySelector('b').textContent, 'these');
  assert.equal(removeEpubMatches(body, forSection('epub:0')), false);
});

test('pattern removal keeps the page numbers and moves headings after a whole OCR paragraph disappears', () => {
  const pages = [{ number: 1, text: '[2]\n\nChapter 1\n\nParagraph [3].', headings: [1] },
    { number: 2, text: '[1]' }, { number: 3, text: 'Other [4].' }];
  const options = { patterns: ['[number]'], sectionKeys: ['pdf:1','pdf:2'] };
  assert.deepEqual(filterEpubPages(pages, options), [
    { number: 1, text: 'Chapter 1\n\nParagraph.', headings: [0] }, { number: 3, text: 'Other [4].' },
  ]);
  assert.equal(pages[0].text, '[2]\n\nChapter 1\n\nParagraph [3].');
  assert.equal(filterEpubPages(pages, {}), pages);
});

test('a split Chinese chapter gets one gap after the complete title without shifting exclusions', t => {
  const dom = new JSDOM('<h1>2</h1><p><b>车老师</b></p><p>第二天[33]，来了一个小学老师。</p>');
  t.after(() => dom.window.close());
  const { body } = dom.window.document;
  const original = readingText(body);
  const headings = chapterHeadingCandidates(original.text, readingBlocks(original), '2 车老师');
  assert.deepEqual(headings, [{ from: 0, to: 5 }]);
  const visible = markHeadingBreaks(original.text, headings);
  assert.equal(visible, '2 车老师\n第二天[33]，来了一个小学老师。');
  assert.equal(visible.indexOf('[33]'),original.text.indexOf('[33]'));
  assert.equal(spaceChapterHeadings(body, '2 车老师'), 1);
  assert.equal(body.querySelector('h1').style.marginBottom, '');
  assert.equal(body.querySelector('p').style.marginBottom, '1.25em');
  assert.equal(readingText(body).text,original.text);
  body.innerHTML = '<p>2 车老师</p><p>第二天，来了一个小学老师。</p>';
  assert.equal(spaceChapterHeadings(body),1);
  body.innerHTML = '<p>2</p><p>第二天，来了一个小学老师。</p>';
  assert.equal(spaceChapterHeadings(body,'2 车老师'),1);
  assert.equal(body.querySelector('p').style.marginBottom, '1.25em');
});

test('converter placeholders allow a full numbered Han heading without absorbing the first sentence', t => {
  const dom = new JSDOM('<title>Converted Ebook</title><p>1</p><p><b>去山上找花</b></p><p>山 西 有 很 多 山，很 多 山 西 人 都 住 在 [1]山 上 [2]。</p>');
  t.after(() => dom.window.close());
  const { body } = dom.window.document;
  const content = readingText(body), blocks = readingBlocks(content);
  const headings = chapterHeadingCandidates(content.text, blocks, 'Converted Ebook');
  assert.deepEqual(headings, [{ from: 0, to: '1 去山上找花'.length }]);
  assert.equal(spokenHeadings(headings, content.text, [], [], () => true)[0].title, '1 去山上找花');
  assert.ok(markHeadingBreaks(content.text, headings).startsWith('1 去山上找花\n山 西'));
  assert.equal(spaceChapterHeadings(body), 1);
  assert.equal(body.querySelector('[style]').textContent, '去山上找花');
  assert.equal(readingText(body).text, content.text);
  assert.deepEqual(chapterHeadingCandidates(content.text, blocks, '另一章'), [{ from: 0, to: 1 }]);
  body.innerHTML = '<p>1</p><p>山西有很多山，很多山西人都住在山上。</p>';
  const prose = readingText(body);
  assert.deepEqual(chapterHeadingCandidates(prose.text, readingBlocks(prose), 'Converted Ebook'), [{ from: 0, to: 1 }]);
});

test('selecting a repeated title joins its number and splits inline prose without changing the text', t => {
  const dom = new JSDOM('<h1>1</h1><p><b>我是</b>猫我是猫。<a href="#a">我一岁了。</a></p><h2>Chapter Two</h2>');
  t.after(() => dom.window.close());
  const { body } = dom.window.document;
  const indexed = readingText(body), blocks = readingBlocks(indexed);
  const title = chapterTitleRange(indexed.text, 2, 5);
  assert.deepEqual(title, { from: 0, to: 5, title: '1 我是猫' });
  const headings = withChapterTitle(chapterHeadingCandidates(indexed.text, blocks), title);
  assert.equal(headings.length, 2);
  const speech = headingSpeechBlocks(blocks, headings);
  assert.deepEqual(speech.map(b => [b.kind, indexed.text.slice(b.from, b.to)]),
    [['heading', '1 我是猫'], ['paragraph', '我是猫。我一岁了。'], ['heading', 'Chapter Two']]);
  assert.equal(applyChapterTitle(body, { ...title, title: 'changed' }), false);
  assert.equal(applyChapterTitle(body, title), true);
  assert.equal(applyChapterTitle(body, title), false);
  assert.equal(spaceChapterHeadings(body), 1);
  assert.equal(body.querySelector('h1').style.display, 'inline');
  assert.equal(body.querySelector('[data-langy-title-gap]').nextSibling.data, '我是猫。');
  assert.equal(body.querySelector('a').getAttribute('href'), '#a');
  assert.equal(readingText(body).text, indexed.text);
  assert.equal(chapterTitleRange('1  文', 1, 3), null);
  assert.equal(chapterTitleRange('猫𠮷', 0, 2), null);
  assert.equal(chapterTitleRange('猫'.repeat(201), 0, 201), null);
});

test('manual titles suppress breaks inside the title while keeping unrelated line breaks', t => {
  const dom = new JSDOM('<p>1<br><b>我是猫</b><br>我是猫。<br>我一岁了。</p>');
  t.after(() => dom.window.close());
  const { body } = dom.window.document;
  const { text } = readingText(body);
  applyChapterTitle(body, chapterTitleRange(text, 0, 5));
  assert.equal(readingText(body).text, text);
  assert.equal(body.querySelectorAll('[data-langy-title-gap]').length, 1);
  assert.deepEqual(Array.from(body.querySelectorAll('br'), br => br.style.display), ['none', 'none', '']);
});

test('manual title applies to a reviewed PDF page without changing the stored OCR text', async () => {
  const text = '1\n我是猫 我是猫。我一岁了。';
  const pages = [{ number: 7, text, title: 'Page 7' }];
  const formatted = applyPageTitles(pages, { 'pdf:7': chapterTitleRange(text, 0, 5) });
  assert.equal(pages[0].text, text);
  assert.equal(formatted[0].text, '1 我是猫\n\n我是猫。我一岁了。');
  const zip = await JSZip.loadAsync(await pdfEpub({ title: 'Test', language: 'zh' }, { pages: formatted, spaceHeadings: true }));
  const files = await Promise.all(zip.file(/\.xhtml$/).map(file => file.async('string')));
  assert.ok(files.some(file => /<h2[^>]*>1 我是猫<\/h2>\s*<p[^>]*>我是猫。/u.test(file)));
});

test('export replaces the chapter label in EPUB 2 and 3 contents without renaming subsections or pages', async () => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file('book.opf', '<package><manifest><item id="c" href="text/c.xhtml" media-type="application/xhtml+xml"/>' +
    '<item id="t" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>' +
    '<item id="n" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine><itemref idref="c"/></spine></package>');
  zip.file('text/c.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>1</title></head><body>' +
    '<p>1</p><p id="s">我是猫 我是猫。</p></body></html>');
  zip.file('nav.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>' +
    '<nav epub:type="page-list"><a href="text/c.xhtml">1</a></nav>' +
    '<nav epub:type="toc"><a href="text/c.xhtml">1</a><a href="text/c.xhtml#s">Sub</a></nav></body></html>');
  zip.file('toc.ncx', '<ncx><navMap><navPoint><navLabel><text>1</text></navLabel><content src="text/c.xhtml"/></navPoint></navMap></ncx>');
  const chapterTitles = { 'epub:0': { from: 0, to: 5, title: '1 我是猫' } };
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const result = await JSZip.loadAsync(await exportEpub(bytes, { spaceHeadings: true, chapterTitles },
    { parser: new xml.DOMParser(), serializer: new xml.XMLSerializer() }));
  assert.match(await result.file('text/c.xhtml').async('string'), /<title>1 我是猫<\/title>/u);
  assert.match(await result.file('toc.ncx').async('string'), /<text>1 我是猫<\/text>/u);
  const nav = await result.file('nav.xhtml').async('string');
  assert.match(nav, /page-list"><a href="text\/c.xhtml">1<\/a>/u);
  assert.match(nav, /toc"><a href="text\/c.xhtml">1 我是猫<\/a><a href="text\/c.xhtml#s">Sub<\/a>/u);
});

test('formatted copy separates titles and removes link actions without losing labels, notes, navigation or assets',async t=>{
  const dom=new JSDOM();
  for (const name of ['DOMParser','XMLSerializer']) {
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    globalThis[name]=dom.window[name];
    t.after(()=>old ? Object.defineProperty(globalThis,name,old) : delete globalThis[name]);
  }
  t.after(()=>dom.window.close());
  const zip = new JSZip();
  zip.file('mimetype','application/epub+zip');
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>');
  const nav='<html xmlns="http://www.w3.org/1999/xhtml"><body><nav><a href="first.xhtml">Contents</a></nav></body></html>';
  zip.file('OEBPS/nav.xhtml',nav);
  zip.file('OEBPS/langy-contents-1.xhtml','existing file');
  zip.file('OEBPS/book.opf','<package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="1" href="first.xhtml" media-type="application/xhtml+xml"/><item id="2" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="1"/><itemref idref="2"/></spine></package>');
  const text='<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>My story</h1><p id="c"><b>Capítulo IV</b></p><p>Chapter 2 tells the story. <a id="one" href="https://example.org"><em>Text</em></a> <a href="#note">[1]</a> <a href="https://example.org">https://example.org</a></p><p>第十二章</p><aside id="note">Notes</aside></body></html>';
  zip.file('OEBPS/first.xhtml',text);
  zip.file('OEBPS/image.png',new Uint8Array([1,2,3]));
  const source=await zip.generateAsync({type:'uint8array'});
  const filtered=await JSZip.loadAsync(await formatEpub(source,{epubPatterns:{patterns:['[number]'],sectionKeys:['epub:0']}}));
  const cleaned=await filtered.file('OEBPS/first.xhtml').async('string');
  assert.doesNotMatch(cleaned,/\[1\]/);
  assert.match(cleaned,/href="#note"/);
  assert.match(cleaned,/>https:\/\/example.org</);
  assert.equal(await filtered.file('OEBPS/nav.xhtml').async('string'),nav);
  const bytes=await formatEpub(source,{spaceHeadings:true,removeLinks:true});
  assert.equal(bytes[8],0);
  assert.equal(Buffer.from(bytes.slice(30,38)).toString(),'mimetype');
  const out=await JSZip.loadAsync(bytes);
  const doc=new DOMParser().parseFromString(await out.file('OEBPS/first.xhtml').async('string'),'application/xhtml+xml');
  assert.equal(doc.querySelector('parsererror'),null);
  assert.equal(doc.querySelectorAll('[style]').length,3);
  assert.equal(doc.querySelector('#c').style.marginBottom,'1.25em');
  assert.equal(doc.querySelectorAll('[href]').length,0);
  assert.equal(doc.querySelector('#one em').textContent,'Text');
  assert.equal(doc.querySelector('#note').textContent,'Notes');
  assert.ok(doc.body.textContent.includes('https://example.org'));
  assert.equal(doc.body.textContent,new DOMParser().parseFromString(text,'application/xhtml+xml').body.textContent);
  assert.equal(await out.file('OEBPS/nav.xhtml').async('string'),nav);
  const opf = new DOMParser().parseFromString(await out.file('OEBPS/book.opf').async('string'),'application/xml');
  assert.equal(opf.querySelector('item[properties="nav"]').getAttribute('href'), 'nav.xhtml');
  assert.equal(opf.querySelector('spine itemref:last-child').getAttribute('idref'), 'langy-contents-2');
  assert.equal(await out.file('OEBPS/langy-contents-1.xhtml').async('string'), 'existing file');
  const visibleNav = await out.file('OEBPS/langy-contents-2.xhtml').async('string');
  assert.match(visibleNav,/Contents/);
  assert.doesNotMatch(visibleNav,/href=/);
  assert.deepEqual(await out.file('OEBPS/image.png').async('uint8array'),new Uint8Array([1,2,3]));
  assert.equal(await (await JSZip.loadAsync(source)).file('OEBPS/first.xhtml').async('string'),text);
});

test('pattern export can clean one occurrence of a shared chapter without changing other spine entries', async () => {
  const zip = new JSZip();
  zip.file('mimetype','application/epub+zip');
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file('book.opf', '<package><manifest><item id="c" href="text/c.xhtml" media-type="application/xhtml+xml"/></manifest>' +
    '<spine><itemref idref="c"/><itemref idref="c" linear="no"/><itemref idref="c"/></spine></package>');
  const source = '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>小学<a href="#fn">[<b>33</b>]</a>老师。</p></body></html>';
  zip.file('text/c.xhtml', source);
  const bytes = await zip.generateAsync({type:'uint8array'});
  const tools = {parser:new xml.DOMParser(), serializer:new xml.XMLSerializer()};
  const copy = await JSZip.loadAsync(await exportEpub(bytes, {epubPatterns:{patterns:['[number]'],sectionKeys:['epub:2']}}, tools));
  const opf = tools.parser.parseFromString(await copy.file('book.opf').async('string'),'application/xml');
  const ids = Array.from(opf.getElementsByTagName('itemref'), ref => ref.getAttribute('idref'));
  assert.deepEqual(ids.slice(0,2), ['c','c']);
  assert.notEqual(ids[2], 'c');
  const href = Array.from(opf.getElementsByTagName('item')).find(item => item.getAttribute('id') === ids[2]).getAttribute('href');
  const filtered = tools.parser.parseFromString(await copy.file(href).async('string'),'application/xhtml+xml');
  assert.equal(filtered.getElementsByTagName('body')[0].textContent, '小学老师。');
  assert.equal(await copy.file('text/c.xhtml').async('string'), source);
  const override = await JSZip.loadAsync(await exportEpub(bytes, { spaceHeadings: true,
    chapterTitles: { 'epub:2': { from: 0, to: 1, title: '小' } } }, tools));
  assert.equal(await override.file('text/c.xhtml').async('string'), source);
  assert.match(await override.file('text/langy-title-1.xhtml').async('string'), /小<span [^>]*data-langy-title-gap[^>]*><\/span>学/u);
  const unchanged = await exportEpub(bytes, {epubPatterns:{patterns:['(number)']}}, tools);
  assert.equal(unchanged, bytes);
});

test('URL removal cooperates with exclusions without shifting the text used for word alignment',()=>{
  const text='See the first (https://example.org/test_(one)), second www.reader.net and third example.com/file [3] here. End.';
  const matches=patternMatcher(['[number]'],true)(text);
  assert.equal(withoutMatches(text,matches),'See the first, second and third here. End.');
  assert.equal(maskMatches(text,matches).indexOf('End'),text.indexOf('End'));
  assert.deepEqual(patternMatcher([],false)(text),[]);
  assert.equal(withoutMatches('请看https://example.com。继续',patternMatcher([],true)('请看https://example.com。继续')),'请看。继续');
});
