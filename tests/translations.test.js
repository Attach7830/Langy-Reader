import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:http';
import { openLibrary } from '../server/books.js';
import { sampleBook } from '../server/sample.js';
import { extractBook } from '../server/book-text.js';
import { openProcessScheduler } from '../server/process-scheduler.js';
import { openTranslations, translationPassages } from '../server/translations.js';

async function until(check) {
  for (let n = 0; n < 300; n++) { if (check()) return; await delay(10); }
  assert.fail('Timed out waiting for translation');
}

async function fixture(t, respond) {
  const dir = await mkdtemp(join(tmpdir(), 'langy-translate-'));
  const server = createServer(async (req, res) => {
    let data = '';
    for await (const part of req) data += part;
    const { messages, stream } = JSON.parse(data);
    assert.equal(req.url, '/api/chat');
    assert.equal(stream, false);
    assert.equal(messages.length, 1);
    assert.match(messages[0].content, /Spanish \(es\) to Portuguese \(pt\)/u);
    const text = messages[0].content.split('\n\n\n').at(-1);
    const output = await respond(text);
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
    learning: { translationSections:() => sections, scheduleAudiobook:(book, options) => scheduled.push({book, options}) } };
  const connection = { enabled:true, members:true, model:'translategemma:4b', baseUrl:'http://127.0.0.1:' + server.address().port };
  const app = openTranslations(dir, services);
  return { app, book, library, visitor, connection, sections, scheduled, scheduler, restart:() => openTranslations(dir, services) };
}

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
