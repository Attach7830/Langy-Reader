import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { formatEpub } from '../src/epub-format.js';
import { spaceChapterHeadings } from '../src/epub-outline.js';
import { chapterHeadingCandidates, markHeadingBreaks } from '../shared/epub-headings.js';
import { readingText, readingBlocks } from '../shared/reading-text.js';
import { maskMatches, patternMatcher, withoutMatches } from '../shared/exclusion-patterns.js';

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

test('URL removal cooperates with exclusions without shifting the text used for word alignment',()=>{
  const text='See the first (https://example.org/test_(one)), second www.reader.net and third example.com/file [3] here. End.';
  const matches=patternMatcher(['[number]'],true)(text);
  assert.equal(withoutMatches(text,matches),'See the first, second and third here. End.');
  assert.equal(maskMatches(text,matches).indexOf('End'),text.indexOf('End'));
  assert.deepEqual(patternMatcher([],false)(text),[]);
  assert.equal(withoutMatches('请看https://example.com。继续',patternMatcher([],true)('请看https://example.com。继续')),'请看。继续');
});
