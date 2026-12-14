import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openLibrary } from '../server/books.js';
import { passageSpan } from '../src/text-errors.js';

test('a correction finds one occurrence across line breaks without changing nearby words', () => {
  const text = '¡Sí!  \nAquí  co-\n mienza todo.';
  const { from, to } = passageSpan(text, 'co- mienza');
  assert.equal(text.slice(from,to), 'co-\n mienza');
  assert.equal(text.slice(0,from) + 'comienza' + text.slice(to), '¡Sí!  \nAquí  comienza todo.');
  for (const [source, part] of [['foo foo','foo'], ['aaa','aa'], ['foo','foa'], ['a  ',' ']]) assert.equal(passageSpan(source, part),null);
});

test('text reports are separate from bookmarks, private to the reporter and owner, and bound to the book', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-text-errors-'));
  t.after(() => rm(dir, { recursive:true, force:true }));
  const owner = { id:'owner', authenticated:true }, guest = { id:'guest', authenticated:true }, other = { id:'other', authenticated:true };
  const library = await openLibrary(dir);
  const bytes = Buffer.from('%PDF-1.4\n%%EOF\n');
  const path = join(library.uploads, 'book.pdf');
  await writeFile(path, bytes);
  const book = await library.importBook('book',{path,size:bytes.length,originalname:'book.pdf'},{title:'PDF',language:'es',shared:true},owner);
  const input = { target:2, excerpt:'co- mienza', suggestion:'comienza' };
  library.reportText(book.id, input, guest);
  library.reportText(book.id, input, guest);
  const [report] = library.textReports(book.id, owner);
  assert.deepEqual(report, { id:report.id, ...input, stale:false });
  assert.deepEqual(library.textReports(book.id, guest),[report]);
  assert.deepEqual(library.textReports(book.id, other),[]);
  assert.deepEqual(library.bookmarks(book.id, guest),[]);
  assert.throws(() => library.resolveTextReport(book.id, report.id, other), { status:404 });
  assert.throws(() => library.reportText(book.id,{...input,revision:'stale'},guest),{status:409});
  for (const bad of [{target:'2'}, {target:0}, {target:1.25}, {suggestion:0}, {excerpt:' '}, {excerpt:'a'.repeat(2001)}])
    assert.throws(() => library.reportText(book.id,{...input,...bad},guest),{status:422});
  library.reportText(book.id, {...input, suggestion:null}, guest);
  assert.equal(library.textReports(book.id, owner)[0].suggestion, null);
  library.resolveTextReport(book.id, report.id, owner);
  assert.deepEqual(library.textReports(book.id, guest),[]);
  assert.deepEqual(await readFile(library.filePath(book)), bytes);
  const target = 'epubcfi(/6/2!/4/2/1:7)';
  library.reportText('sample', { ...input, target });
  assert.equal(library.textReports('sample')[0].target, target);
  assert.throws(() => library.reportText('sample',{...input,target:'https://example.org'}),{status:422});
});
