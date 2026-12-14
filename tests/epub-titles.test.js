import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { extractBook, readEpubSections } from '../server/book-text.js';
import { openLibrary } from '../server/books.js';
import { openLearning } from '../server/learning.js';
import { epubNarration } from '../server/epub-narration.js';

async function fixture(t, version = 3) {
  const dir = await mkdtemp(join(tmpdir(), 'langy-titles-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="EPUB/book.opf"/></rootfiles></container>');
  const pages = [
    '<p id="intro">Bienvenidos.</p>', '<h2>2</h2><p id="story">Un texto.</p>',
    '<h4>Un encuentro</h4>', '<p>Sin encabezado.</p>', '<p>Capítulo V — La plaza</p><p>Algo más.</p>',
    '<p>Esta oración es parte del texto.</p>', '<h1>El viaje</h1>',
    '<p>1</p><p>去山上找花</p><p>山西有很多山。</p>',
  ];
  const nav = version === 3 ? '<item id="toc" href="nav/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    : '<item id="toc" href="nav/toc.ncx" media-type="application/x-dtbncx+xml"/>';
  zip.file('EPUB/nav/nav.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>'
    + '<nav epub:type="landmarks"><a href="../A%200.xhtml">Ignore this</a></nav><nav epub:type="toc"><ol>'
    + '<li><a href="../A%201.xhtml#story"><b>El mar</b> y la sal</a></li><li><a href="../A%201.xhtml#two">Second anchor</a></li>'
    + '<li><a href="../A%200.xhtml#intro">Prólogo</a></li><li><a href="../A%206.xhtml">7</a></li>'
    + '<li><a href="../A%207.xhtml">Converted Ebook</a></li></ol></nav></body></html>');
  zip.file('EPUB/nav/toc.ncx', '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>'
    + '<navPoint><navLabel><text>Prólogo</text></navLabel><content src="../A%200.xhtml#intro"/>'
    + '<navPoint><navLabel><text>El mar y la sal</text></navLabel><content src="../A%201.xhtml#story"/></navPoint>'
    + '</navPoint></navMap></ncx>');
  zip.file('EPUB/book.opf', '<package version="' + version + '.0"><manifest>' + nav
    + pages.map((_, i) => '<item id="i'+i+'" href="A%20'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')
    + '</manifest><spine' + (version === 2 ? ' toc="toc"' : '') + '>'
    + pages.map((_, i) => '<itemref idref="i'+i+'"/>').join('') + '</spine></package>');
  for (const [i, page] of pages.entries()) zip.file('EPUB/A '+i+'.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>'
    + (i === 3 ? 'La estación' : i === 7 ? 'Converted Ebook' : 'Mi libro') + '</title></head><body>' + page + '</body></html>');
  const path = join(dir, 'fixture.epub'), bytes = await zip.generateAsync({ type: 'nodebuffer' });
  await writeFile(path, bytes);
  return { dir, path, bytes, book: { format:'epub', title:'Mi libro', language:'es' } };
}

const titles = ['Prólogo', 'El mar y la sal', 'Un encuentro', 'La estación', 'Capítulo V — La plaza', 'Section 6', 'El viaje', '1 去山上找花'];
for (const version of [2, 3]) test('EPUB ' + version + ' titles use navigation by path, headings, document titles, then a numbered fallback', async t => {
  const { book, path } = await fixture(t, version);
  const sections = await extractBook(book, path);
  assert.deepEqual(sections.map(s => s.title), titles);
  assert.equal(sections[0].text, 'Bienvenidos.');
  assert.deepEqual((await readEpubSections(book, path, { titlesOnly:true })).map(s => s.title), titles);
});

test('opening an existing audiobook chooser upgrades cached labels without changing exclusions, analysis or audio offsets', async t => {
  const { dir, path, bytes, book: metadata } = await fixture(t);
  const library = await openLibrary(dir);
  const book = await library.importBook('fixture', { path, size: bytes.length, originalname:'fixture.epub' }, metadata);
  const learning = await openLearning(dir, library, false, {}, { autoRepair:false });
  const db = new DatabaseSync(join(dir, 'learning.sqlite'));
  t.after(() => db.close());
  db.prepare("INSERT INTO analyses(book,owner,language,state,languageSelection,contentRevision,textVersion) VALUES (?,?,?,'ready',?,'',1)")
    .run(book.id, book.owner || '', book.language, JSON.stringify(book.languages));
  const add = db.prepare('INSERT INTO chapters(book,key,ordinal,title,digest,text,markers) VALUES (?,?,?,?,?,?,?)');
  for (let i = 0; i < titles.length; i++) add.run(book.id, 'epub:'+i, i, 'Section '+(i+1), 'digest'+i, 'Some text', '[]');
  db.function('has_spoken_text', value => Number(Boolean(value)));
  const chooser = epubNarration(db);
  const old = chooser.get(book);
  assert.equal(old.sections[0].title, 'Section 1');
  const saved = chooser.save(book, { revision:old.revision, sectionKeys:['epub:0','epub:1'],
    exclusions:[{ key:'epub:0', from:0, to:4 }] });
  const snapshot = () => db.prepare('SELECT key,ordinal,digest,text,markers FROM chapters WHERE book=?').all(book.id);
  const before = snapshot();
  await Promise.all([learning.refreshEpubTitles(book), learning.refreshEpubTitles(book)]);
  assert.deepEqual(db.prepare('SELECT title FROM chapters WHERE book=? ORDER BY ordinal').all(book.id).map(s => s.title), titles);
  assert.deepEqual(snapshot(), before);
  assert.equal(db.prepare('SELECT * FROM epub_sections WHERE book=?').get(book.id), undefined);
  const updated = chooser.get(book);
  assert.equal(updated.revision, saved.revision);
  assert.deepEqual(updated.selection, saved.selection);
  assert.deepEqual(updated.sections.map(s => s.title), titles);
  assert.equal(db.prepare('SELECT state FROM analyses WHERE book=?').get(book.id).state, 'ready');

  // The previous label importer considered a conversion placeholder a real title.
  db.prepare('UPDATE analyses SET epubTitleVersion=1 WHERE book=?').run(book.id);
  db.prepare("UPDATE chapters SET title='Converted Ebook' WHERE book=? AND key='epub:7'").run(book.id);
  assert.equal(chooser.get(book).sections.at(-1).title, 'Converted Ebook');
  await learning.refreshEpubTitles(book);
  assert.equal(chooser.get(book).sections.at(-1).title, '1 去山上找花');
  assert.equal(chooser.get(book).revision, saved.revision);
  assert.deepEqual(snapshot(), before);
});
