import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { openLibrary } from '../server/books.js';
import { ocrSentenceText } from '../shared/ocr-words.js';
import { sampleBook } from '../server/sample.js';
import { extractBook } from '../server/book-text.js';
import { openProcessScheduler } from '../server/process-scheduler.js';
import { openTranslations, translationPassages } from '../server/translations.js';
import { alignedTranslations, sentences, spanishContext } from '../server/sentence-translations.js';

async function until(check) {
  for (let n = 0; n < 300; n++) { if (check()) return; await delay(10); }
  assert.fail('Timed out waiting for translation');
}

async function fixture(t, respond, target = 'Portuguese (pt)') {
  const dir = await mkdtemp(join(tmpdir(), 'langy-translate-'));
  const server = createServer(async (req, res) => {
    let data = '';
    for await (const part of req) data += part;
    const { messages, stream } = JSON.parse(data);
    assert.equal(req.url, '/api/chat');
    assert.equal(stream, false);
    assert.equal(messages.length, 1);
    assert.ok([target].flat().some(name => messages[0].content.includes('Spanish (es) to ' + name)));
    const text = messages[0].content.split('\n\n\n').at(-1);
    const output = await respond(text, messages[0].content);
    res.end(JSON.stringify({ done: true, done_reason: output ? 'stop' : 'length', message: { content: output || 'Partial' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const scheduler = openProcessScheduler(dir);
  t.after(async () => {
    server.close();
    await until(() => !scheduler.snapshot().active);
    await scheduler.close();
    await rm(dir, { recursive: true, force: true });
  });
  const library = await openLibrary(dir);
  const visitor = { id: 'personal' };
  const path = join(library.uploads, 'source');
  const bytes = await sampleBook(); await writeFile(path, bytes);
  await library.importBook('source', { path, size:bytes.length, originalname:'book.epub' }, { author:'Ana' }, visitor);
  const book = library.getBook('source', visitor);
  const sections = ['Primero.', 'Segundo.'], scheduled = [];
  const services = { library, scheduler, accounts: { enabled:true, visitorForOwner:id => ({ id }), policyForOwner:() => ({ active:true }) },
    learning: { sentenceSections: async () => [{ key:'epub:0', text:sections.join(' '), digest:sections.join(' ') }],
      sentenceSection: (_book,key) => key === 'epub:0' && { text:sections.join(' '), digest:sections.join(' ') },
      translationSections:() => sections, scheduleAudiobook:(book, options) => scheduled.push({book, options}) } };
  const connection = { enabled:true, members:true, model:'translategemma:4b', baseUrl:'http://127.0.0.1:' + server.address().port };
  const app = openTranslations(dir, services);
  return { dir, app, book, library, visitor, connection, sections, scheduled, scheduler, learning:services.learning, restart:() => openTranslations(dir, services) };
}

test('a new audiobook selection during translation discards the old reply and replaces the remaining work', async t => {
  const calls = [];
  let revision = '';
  const { app, book, connection, sections, learning } = await fixture(t, text => {
    calls.push(text);
    if (!revision) {
      revision = 'new-selection';
      sections.splice(0, sections.length, 'Tercero.');
    }
    return 'PT ' + text;
  });
  learning.translationRevision = () => revision;
  app.save(connection);
  app.sentences.queue(book, 'pt');
  await until(() => app.sentences.status(book,'pt')?.state === 'ready');
  assert.deepEqual(calls, ['Primero.','Tercero.']);
  const { job, pairs } = app.sentences.read(book,'pt','epub:0');
  assert.equal(job.total, 1);
  assert.deepEqual(pairs.map(p => p.translation), ['PT Tercero.']);
});

test('legacy EPUB exports migrate by language with their partial text, foreign keys and original links intact', async t => {
  const { book, connection, dir, library, visitor, restart } = await fixture(t, (text, prompt) =>
    (prompt.includes('English (en)') ? 'EN ' : 'PT ') + text, ['English (en)', 'Portuguese (pt)']);
  const db = new DatabaseSync(join(dir, 'translations.sqlite'));
  t.after(() => db.close());
  db.exec(`DROP TABLE parts; DROP TABLE jobs;
    CREATE TABLE jobs(id TEXT PRIMARY KEY, book TEXT UNIQUE, owner TEXT, target TEXT, signature TEXT,
      created INTEGER, state TEXT, total INTEGER, complete INTEGER DEFAULT 0, audio INTEGER, error TEXT) STRICT;
    CREATE TABLE parts(job TEXT REFERENCES jobs(id) ON DELETE CASCADE, ordinal INTEGER, text TEXT, PRIMARY KEY(job,ordinal)) STRICT;
    INSERT INTO jobs VALUES('prior','source','personal','fr','hash',1,'error',2,1,0,'interrupted');
    INSERT INTO parts VALUES('prior',0,'Bonjour.');`);
  const app = restart();
  app.save(connection);
  const pt = app.queue(book, { target: 'pt' }).job;
  const en = app.queue(book, { target: 'en' }).job;
  assert.notEqual(pt.id, en.id);
  await until(() => app.status(book).jobs.filter(job => job.output).length === 2);
  const next = restart();
  assert.equal(next.status(book, 'pt-PT').job.output, pt.id);
  assert.equal(next.status(book, 'en').job.output, en.id);
  assert.equal(next.status(book).jobs.length, 3);
  assert.deepEqual(next.status({ ...book, owner: 'other' }).jobs, []);
  for (const job of [pt, en]) assert.equal(next.status(library.getBook(job.id, visitor)).original, book.id);
  assert.equal(db.prepare("SELECT text FROM parts WHERE job='prior'").get().text, 'Bonjour.');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  next.forget(book.id);
  assert.equal(db.prepare('SELECT count(*) AS n FROM parts').get().n, 0);
});

test('Spanish hints are bounded, respect language boundaries and preserve source text', () => {
  const text = 'Otra lengua. ' + '😺'.repeat(300) + ' Ana. La esculcó. Otra lengua.';
  const plan = sentences({ text }, 'es');
  const i = plan.findIndex(p => text.slice(p.from,p.to) === 'La esculcó.');
  plan[i+1].source = 'en';
  const context = spanishContext(text,plan,i);
  assert.equal(context.after,'');
  assert.ok(context.before.length <= 480 && context.before.isWellFormed() && context.before.endsWith('Ana.'));
  assert.equal(context.possibleMexicanSenses[0].lemma,'esculcar');
});

test('Spanish sentence pairs get local context. Refresh upgrades only regional passages and preserves checkpoints', async t => {
  const calls = [];
  let echo = false;
  const { dir, app, book, connection, sections } = await fixture(t, (sentence, prompt) => {
    calls.push({sentence,prompt});
    if (echo && sentence === 'La esculcó.') return prompt;
    return sentence === 'La esculcó.' ? 'She rummaged through it.' : 'EN ' + sentence;
  }, 'English (en)');
  sections.splice(0,sections.length,'Llegó una mujer.', 'Sacó una petaca.', 'La esculcó.', 'Después se fue.');
  app.save(connection);
  const run = async () => {
    app.queueSentences(book,'en');
    await until(() => app.sentences.status(book,'en')?.state === 'ready');
    return app.sentences.read(book,'en','epub:0');
  };
  const {job,text,pairs} = await run();
  assert.deepEqual(calls.map(c => c.sentence),sections);
  for (const phrase of ['Llegó una mujer.', 'maleta', 'registró', 'rummage through', 'small trunk', 'Después se fue.'])
    assert.ok(calls[2].prompt.includes(phrase));
  assert.equal(text.slice(pairs[2].from,pairs[2].to),'La esculcó.');
  const db = new DatabaseSync(join(dir,'translations.sqlite'));
  try {
    db.prepare("UPDATE sentence_jobs SET signature=replace(signature,'es-context-1:','') WHERE id=?").run(job.id);
    db.prepare("UPDATE sentence_parts SET translation='He carved it.' WHERE job=? AND start=?").run(job.id,pairs[2].from);
  } finally { db.close(); }
  calls.length = 0;
  echo = true;
  app.queueSentences(book,'en');
  await until(() => app.sentences.status(book,'en')?.state === 'error');
  assert.equal(app.sentences.read(book,'en','epub:0').pairs[2].translation,'He carved it.');
  assert.deepEqual(calls.map(c => c.sentence), sections.slice(1,3));
  echo = false;
  calls.length = 0;
  const updated = await run();
  assert.deepEqual(calls.map(c => c.sentence), ['La esculcó.']);
  assert.equal(updated.pairs[2].translation,'She rummaged through it.');
  assert.equal(updated.job.complete,4);
  await run();
  assert.equal(calls.length,1);
});

test('translation keeps sentences together and never splits a surrogate pair', () => {
  assert.deepEqual(translationPassages('Hola. Adiós. Otro día.', 'es', 14), ['Hola. Adiós.', 'Otro día.']);
  const text = '中文🌍'.repeat(1000);
  const parts = translationPassages(text, 'zh', 33);
  assert.ok(parts.every(s => s.isWellFormed() && s.length <= 33));
  assert.equal(parts.join(''), text);
});

test('book translations are opt-in, preserve ownership and chapters, and resume a truncated job', async t => {
  const sent = [];
  const { app, library, book, visitor, connection, scheduled, restart } = await fixture(t, text => {
    sent.push(text);
    if (sent.length === 3) return '';
    return text === 'Primero.' ? 'Primeiro & <um>.' : 'Segundo.';
  });
  const request = { target:'pt', autoAudiobook:true };
  assert.throws(() => app.queue(book, request), { status:403 });
  app.save({ ...connection, members:false });
  assert.throws(() => app.queue(book, request), { status:403 });
  assert.throws(() => app.save({ ...connection, baseUrl:'file:///test' }), { status:422 });
  app.save(connection);
  assert.equal(app.settings(false).baseUrl, undefined);
  assert.throws(() => app.queue(book, {target:'es'}), { status:422 });
  assert.equal((await app.preview(book, request, new AbortController().signal)).translated, 'Primeiro & <um>.');
  const { job } = app.queue(book, request);
  assert.throws(() => app.queue(book, request), { status:409 });
  await until(() => app.status(book).job.state === 'error');
  assert.equal(app.status(book).job.complete, 1);
  assert.equal(scheduled.length, 0);
  const next = restart();
  assert.equal(next.queue(book, request).job.id, job.id);
  await until(() => next.status(book).job.state === 'ready');
  assert.deepEqual(sent, ['Primero.','Primero.','Segundo.','Segundo.']);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].options.autoAudiobook, true);
  assert.equal(scheduled[0].book.id, job.id);
  const copy = library.getBook(job.id, visitor);
  assert.equal(copy.language, 'pt');
  assert.equal(copy.author, 'Ana');
  assert.throws(() => library.getBook(job.id, {id:'other'}), {status:404});
  assert.equal(library.getBook(book.id,visitor).language, 'es');
  const chapters = await extractBook(copy, library.filePath(copy));
  assert.deepEqual(chapters.map(row => row.text), ['Primeiro & <um>.', 'Segundo.']);
});

test('queued translations can be cancelled or invalidated before sending any text', async t => {
  let calls = 0;
  const { app, book, connection, sections, scheduler, scheduled } = await fixture(t, () => { calls++; return 'Olá.'; });
  app.save(connection);
  const { job } = app.queue(book, {target:'pt'});
  assert.ok(scheduler.snapshot().queued.some(item => item.id === 'translation:' + job.id));
  app.cancel(book, job.id);
  assert.equal(app.status(book).job, undefined);
  app.queue(book, {target:'pt'});
  sections[0] = 'Revisado.';
  await until(() => app.status(book).job.state === 'error');
  assert.equal(calls, 0);
  assert.equal(scheduled.length, 0);
});

test('sentence pairs resume, survive restart, stay private and never create a second book', async t => {
  const calls = [];
  const { app, book, connection, restart, sections, library, visitor } = await fixture(t, text => {
    calls.push(text);
    return calls.length === 2 ? '' : 'PT ' + text;
  });
  assert.throws(() => app.sentences.queue(book, 'pt'), /disabled/);
  app.save(connection);
  assert.throws(() => app.sentences.queue(book, ''), /native language/);
  assert.throws(() => app.sentences.queue({...book,canEdit:false}, 'pt'), /disabled/);
  const job = app.sentences.queue(book, 'pt');
  assert.equal(app.sentences.queue(book, 'pt').id, job.id);
  await until(() => app.sentences.status(book,'pt')?.state === 'error');
  assert.equal(app.sentences.read(book,'pt','epub:0').pairs.length,1);
  app.sentences.queue(book,'pt');
  await until(() => app.sentences.status(book,'pt')?.state === 'ready');
  const next = restart().sentences;
  assert.deepEqual(next.read(book,'pt','epub:0').pairs.map(p => ({...p})), [
    {from:0,to:8,translation:'PT Primero.'}, {from:9,to:17,translation:'PT Segundo.'},
  ]);
  assert.equal(next.read(book,'en','epub:0').job,null);
  assert.equal(next.read({...book,owner:'another'},'pt','epub:0').job,null);
  assert.equal(next.read({...book,l1Folder:true},'pt','epub:0').job,null);
  assert.equal(library.snapshot(visitor).books.length,1);
  assert.deepEqual(calls, ['Primero.', 'Segundo.', 'Segundo.']);
  sections[0] = 'Otro.';
  assert.equal(next.read(book,'pt','epub:0').pairs.length,0);
  next.forget(book.id);
  assert.equal(next.status(book,'pt'),null);
});

test('link an existing translated EPUB to the original without translating matching sentences again', async t => {
  const calls = [];
  const { app, book, library, visitor, connection, sections, restart } = await fixture(t, text => {
    calls.push(text);
    return 'Primeiro. Segundo.';
  });
  app.save(connection);
  sections.splice(0,2,'Primero. Segundo.');
  const { job } = app.queue(book, {target:'pt'});
  await until(() => app.status(book).job.state === 'ready');
  const copy = library.getBook(job.id, visitor);
  assert.equal(app.status(copy).original, book.id);
  assert.equal(app.status({...copy,owner:'other'}).original, undefined);
  assert.throws(() => app.queueSentences(book, 'bad-target', ''), {status:422});
  assert.throws(() => app.queueSentences(book, 'es', 'pt'), {status:422});
  const linked = app.queueSentences(book, 'pt', '');
  await until(() => app.status(book).sentences.state === 'ready');
  assert.deepEqual(calls, ['Primero. Segundo.']);
  const next = restart();
  assert.equal(next.status(book).sentences.id, linked.id);
  assert.equal(next.status({...book,owner:'other'}).sentences,null);
  assert.equal(next.status({...book,l1Folder:true}).sentences,null);
  assert.equal(next.status({...book,canEdit:false}).sentences,null);
  assert.deepEqual(next.sentences.read(book,'pt','epub:0').pairs.map(p => p.translation), ['Primeiro.', 'Segundo.']);
  assert.equal(library.snapshot(visitor).books.length,2);
  assert.equal(next.status(book).job.output, copy.id);
});

test('a merged sentence in an old copy is translated again to avoid shifting the pairs', async t => {
  const calls = [];
  const { app, book, connection, sections } = await fixture(t, text => {
    calls.push(text);
    return calls.length === 1 ? 'Uma frase só.' : 'PT ' + text;
  });
  app.save(connection);
  sections.splice(0,2,'Primero. Segundo.');
  app.queue(book, {target:'pt'});
  await until(() => app.status(book).job.state === 'ready');
  app.queueSentences(book, undefined, 'pt');
  await until(() => app.status(book).sentences.state === 'ready');
  assert.deepEqual(calls, ['Primero. Segundo.','Primero.','Segundo.']);
  assert.deepEqual(app.sentences.read(book,'pt','epub:0').pairs.map(p => p.translation), ['PT Primero.', 'PT Segundo.']);
});

test('a PDF paragraph with a different sentence count does not shift later translations', () => {
  const page = {text:'Uno. Dos.\n\nTres. Cuatro.'};
  const copy = {text:'One and two. Three. Four.', speechBlocks:[{from:0},{from:13}]};
  const matches = alignedTranslations(page, sentences(page,'es'), copy, 'en');
  assert.deepEqual([...matches],[[page.text.indexOf('Tres'),'Three.'],[page.text.indexOf('Cuatro'),'Four.']]);
});

test('sentence translations skip numeric headings and suppress their previously saved replies', async t => {
  const calls = [];
  const {dir,app,book,connection,sections} = await fixture(t, text => { calls.push(text); return 'Primeiro.'; });
  sections.splice(0,2,'1\n\nPrimero.');
  app.save(connection);
  const job = app.queueSentences(book,'pt','');
  await until(()=>app.status(book).sentences?.state==='ready');
  assert.deepEqual(calls,['Primero.']);
  const db = new DatabaseSync(join(dir,'translations.sqlite'));
  try {
    db.prepare('INSERT INTO sentence_parts(job,section,digest,start,end,translation) VALUES(?,?,?,?,?,?)')
      .run(job.id,'epub:0',sections[0],0,1,'Okay, please provide the text to translate.');
  } finally { db.close(); }
  assert.deepEqual(app.sentences.read(book,'pt','epub:0').pairs.map(p=>p.translation),['Primeiro.']);
});

test('saved PDF translation fragments are reunited only across OCR wraps, preserving stored rows', async t => {
  const { app, book, dir, learning } = await fixture(t, () => assert.fail('No translation request expected'));
  const text = '这 时 候， 有 一 个 人 说： “这 只 大 象 一 定 很 \n重 ！”曹操也说： “这\n只 大 象 真 大！ 它 有 多 重 呢？';
  const sentenceText = ocrSentenceText(text, 'zh-Hans');
  const page = { text, sentenceText, digest: 'original' };
  learning.sentenceSection = () => page;
  const pdf = { ...book, format: 'pdf', language: 'zh-Hans' };
  const db = new DatabaseSync(join(dir, 'translations.sqlite'));
  try {
    db.prepare("INSERT INTO sentence_jobs(id,book,owner,target,created,state) VALUES('test',?,?,'en',1,'ready')").run(book.id, book.owner);
    const insert = db.prepare("INSERT INTO sentence_parts VALUES('test','pdf:16','original',?,?,?)");
    for (const row of [[0,32,'It must be'],[34,38,'heavy!'],[38,46,'He said,'],[47,57,'The elephant is so big!'],[58,text.length,'How heavy?']]) insert.run(...row);
    const read = () => app.sentences.read(pdf, 'en', 'pdf:16').pairs;
    const pairs = read();
    assert.deepEqual(pairs.map(p => [p.from,p.to]), [[0,38],[38,57],[58,text.length]]);
    assert.equal(text.slice(pairs[1].from,pairs[1].to),'曹操也说： “这\n只 大 象 真 大！');
    assert.equal(pairs[1].translation, 'He said, The elephant is so big!');
    assert.deepEqual(sentences({ text: sentenceText }, 'zh-Hans').map(p => [p.from,p.to]), pairs.map(p => [p.from,p.to]));
    page.ranges = [[0,46],[47,text.length]];
    assert.equal(read().length, 4);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sentence_parts').get().n, 5);
  } finally { db.close(); }
});
