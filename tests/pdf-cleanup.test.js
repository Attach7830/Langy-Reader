import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import { openPdfCleanup } from '../server/pdf-cleanup.js';
import { openProcessScheduler, PROCESS_YIELD } from '../server/process-scheduler.js';

const book = { id: 'book', owner: 'reader', language: 'pt', format: 'pdf' };
const input = { revision: 'v1', pages: [1, 2, 3], removeHeaders: true, edits: [{ page: 1, text: 'draft' }] };
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cleanup-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const services = {
    accounts: { policyForOwner: () => ({ active: true }), visitorForOwner: id => ({ id }) },
    library: { getBook: () => book },
    learning: { pdfReview: (_, page) => ({ state: 'ready', total: 3, revision: 'v1',
      excluded: [2], patterns: [], page: { text: 'page ' + page } }) },
    ai: { cleanOCR: async ({ text, language, removeHeaders }) => {
      assert.equal(language, 'pt');
      assert.equal(removeHeaders, true);
      calls.push(text);
      return text + '!';
    } },
    withAI(visitor, task) { assert.equal(visitor.id, book.owner); return task(); },
  };
  return { dir, calls, services };
}

test('a pending cleanup blocks quick corrections even on an original PDF with an empty revision', async t => {
  const { dir, services } = await fixture(t);
  const review = services.learning.pdfReview;
  services.learning.pdfReview = (...args) => ({ ...review(...args), revision:'' });
  const worker = openPdfCleanup(dir, { ...services, scheduler:{ run:async () => {} } });
  t.after(worker.close);
  assert.equal(worker.hasReview(book, ''), false);
  worker.queue(book, { ...input, revision:'' });
  assert.equal(worker.hasReview(book, ''), true);
  assert.equal(worker.hasReview(book, 'new'), false);
  assert.equal(worker.hasReview({ ...book, owner:'other' }, ''), false);
});

test('cleanup resumes at the next included page after yielding and restarting', async t => {
  const { dir, calls, services } = await fixture(t);
  let task;
  const scheduler = {
    run(id, callback) { task = callback; return Promise.resolve(); },
    shouldYield: () => calls.length === 1,
  };
  const first = openPdfCleanup(dir, { ...services, scheduler });
  const { id } = first.queue(book, input);
  assert.equal(await task(), PROCESS_YIELD);
  assert.equal(first.get(book).complete, 1);
  assert.equal(first.get(book).state, 'queued');
  assert.equal(first.get({ ...book, owner: 'other' }), null);
  assert.throws(() => first.queue(book, input), /existing cleanup/);
  first.close();

  const real = openProcessScheduler(dir, { paused: true });
  const next = openPdfCleanup(dir, { ...services, scheduler: real });
  assert.equal(real.snapshot().queued[0].id, 'pdf-cleanup:' + id);
  real.resume();
  await tick();
  const job = next.get(book, true);
  assert.equal(job.state, 'ready', job.error);
  assert.equal(job.complete, 2);
  assert.deepEqual(calls, ['draft', 'page 3']);
  assert.deepEqual(job.suggestions.map(s => s.page), [1, 3]);
  assert.deepEqual(job.draft.edits, input.edits);
  next.forget(book.id);
  assert.equal(next.get(book), null);
  await real.close();
  next.close();
});

test('stop preserves finished suggestions and ignores a late AI response', async t => {
  const { dir, services } = await fixture(t);
  const scheduler = openProcessScheduler(dir);
  const held = Promise.withResolvers();
  let signal;
  services.ai.cleanOCR = async ({ text }, abort) => {
    if (text === 'draft') return 'first';
    signal = abort;
    return held.promise;
  };
  const worker = openPdfCleanup(dir, { ...services, scheduler });
  const { id } = worker.queue(book, input);
  await tick();
  assert.equal(worker.get(book).complete, 1);
  assert.throws(() => worker.stop(book, 'wrong'));
  assert.equal(worker.stop(book, id).suggestions.length, 1);
  assert.ok(signal.aborted);
  held.resolve('too late');
  await tick();
  assert.equal(worker.get(book).state, 'stopped');
  assert.deepEqual(worker.get(book).suggestions.map(s => s.text), ['first']);
  await scheduler.close();
  worker.close();
});

test('a disabled account and stale or invalid requests never send pages to AI', async t => {
  const { dir, calls, services } = await fixture(t);
  const scheduler = openProcessScheduler(dir, { paused: true });
  const worker = openPdfCleanup(dir, { ...services, scheduler });
  assert.throws(() => worker.queue(book, { ...input, revision: 'stale' }), /changed/);
  assert.throws(() => worker.queue(book, { ...input, pages: [2] }), /included/);
  assert.throws(() => worker.queue(book, { ...input, pages: [0] }), /valid/);
  worker.queue(book, input);
  services.accounts.policyForOwner = () => ({ active: false });
  scheduler.resume();
  await tick();
  assert.equal(worker.get(book).state, 'error');
  assert.deepEqual(calls, []);
  await scheduler.close();
  worker.close();
});

test('AI cleanup rejoins OCR hyphens even when the model echoes a page or leaves splits', async t => {
  const { dir, services } = await fixture(t);
  const scheduler = openProcessScheduler(dir);
  const source = { ...book, language: 'es' };
  services.library.getBook = () => source;
  const original = 'La lectura co- mienza aquí. Po- demos leer to- das las páginas.';
  const text = 'La lectura comienza aquí. Podemos leer todas las páginas.';
  services.ai.cleanOCR = async input => input.text;
  const worker = openPdfCleanup(dir, { ...services, scheduler });
  t.after(async () => { await scheduler.close(); worker.close(); });
  assert.deepEqual(await worker.cleanPage(source, { page: 1, revision: 'v1', text: original }), { original, text });
  services.ai.cleanOCR = async () => original;
  worker.queue(source, { ...input, pages: [1], edits: [{ page: 1, text: original }] });
  await tick();
  const job = worker.get(source);
  assert.equal(job.state, 'ready', job.error);
  assert.deepEqual({ ...job.suggestions[0] }, { page: 1, original, text });
});

test('local word repair uses drafts, skips excluded and unchanged pages, and never calls AI', async t => {
  const { dir, services, calls } = await fixture(t);
  services.withAI = () => assert.fail('should not load any AI connection');
  const scheduler = openProcessScheduler(dir);
  const worker = openPdfCleanup(dir, { ...services, scheduler });
  t.after(async () => { await scheduler.close(); worker.close(); });
  const original = 'A impor- tância da pa- lavra.';
  worker.queue(book, { ...input, wordsOnly: true, edits: [{ page: 1, text: original }] });
  await tick();
  const job = worker.get(book, true);
  assert.equal(job.state, 'ready', job.error);
  assert.equal(job.complete, 2);
  assert.equal(job.draft.wordsOnly, true);
  assert.equal(worker.list()[0].wordsOnly, 1);
  assert.equal(job.suggestions.length, 1);
  assert.deepEqual({ ...job.suggestions[0] }, { page: 1, original, text: 'A importância da palavra.' });
  assert.deepEqual(calls, []);
});

test('repair retains meaningful fragments or a clear correction and removes residual isolated OCR debris',async t=>{
  const {dir,services}=await fixture(t);
  const source={...book,language:'es'};
  const scheduler=openProcessScheduler(dir);
  const worker=openPdfCleanup(dir,{...services,scheduler});
  t.after(async()=>{await scheduler.close();worker.close();});
  const head='Quien utiliza el concepto de «tele-basura» está ya necesariamente';
  const garble='primeva Leche lego da pariv fagmention welto41';
  const text=head+'\n\n'+garble;
  const clean = value=>worker.cleanPage(source,{revision:'v1',page:1,text:value});
  services.ai.cleanOCR = async ({text})=>text.replace('fagmention','fgmention');
  assert.equal((await clean(text)).text,head);
  const tail='inmerso en alguna de las alternativas.';
  assert.equal((await clean(text+' '+tail)).text,head+' '+tail);
  assert.equal((await clean(text+'\n'+tail)).text,head+' '+tail);
  assert.equal((await clean(text+'\n\n'+tail)).text,head+' '+tail);
  assert.equal((await clean(text+'\n\nOtra oración.')).text,head+'\n\nOtra oración.');
  const note=head+'\n\ncomo dice el autor en la página41 '+tail;
  assert.equal((await clean(note)).text,note);
  const meaningful=head+'\n\nDosis facit venenum.\n\nVéase María de la Cruz41';
  assert.equal((await clean(meaningful)).text,meaningful);
  const corrected=head+' en el primer caso.';
  services.ai.cleanOCR = async ()=>corrected;
  assert.equal((await clean(text)).text,corrected);
  assert.equal((await worker.cleanPage(source,{revision:'v1',page:1,text,wordsOnly:true})).text,text);
});

test('only adjacent selected draft excerpts enter background OCR context',async t=>{
  const {dir,services,calls}=await fixture(t);
  const scheduler=openProcessScheduler(dir);
  const worker=openPdfCleanup(dir,{...services,scheduler});
  t.after(async()=>{await scheduler.close();worker.close();});
  services.ai.cleanOCR=async request=>{calls.push(request);return request.text;};
  const first='a'.repeat(240)+' end',second='beginning '+'b'.repeat(240);
  worker.queue(book,{...input,excluded:[3],edits:[{page:1,text:first},{page:2,text:second},{page:3,text:'private'}]});
  await tick();
  assert.equal(worker.get(book).state,'ready');
  assert.deepEqual(calls.map(({before,after})=>[before,after]),[['',second.slice(0,180)],[first.slice(-180),'']]);
});
