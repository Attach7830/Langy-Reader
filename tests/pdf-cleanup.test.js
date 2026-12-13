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
