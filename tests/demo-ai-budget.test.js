import test from 'node:test';
import assert from 'node:assert/strict';
import { demoGenerationLimit } from '../server/demo.js';

test('the demo limits model calls per visitor and globally across minute boundaries', async () => {
  let stamp = 59999, owner = 'one', calls = 0;
  const run = demoGenerationLimit(() => owner, () => stamp);
  const ask = () => run(() => ++calls);
  await ask(); await ask(); stamp++; await ask();
  await assert.rejects(ask(), { status: 429 });
  for (owner of ['two','two','two','three','four']) await ask();
  owner = 'another';
  await assert.rejects(ask(), { status: 429 });
  assert.equal(calls, 8);
  stamp += 60000;
  assert.equal(await ask(), 9);
});

test('only one demo generation runs at a time and a failed request releases its slot', async () => {
  const run = demoGenerationLimit(() => 'visitor');
  const deferred = Promise.withResolvers();
  const pending = run(() => deferred.promise);
  await assert.rejects(run(() => assert.fail()), { status: 429 });
  deferred.reject(new Error('cancelled'));
  await assert.rejects(pending, /cancelled/u);
  assert.equal(await run(() => 'ready'), 'ready');
});
