import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openProcessScheduler } from '../server/process-scheduler.js';
import { DatabaseSync } from 'node:sqlite';
import { importNarration, importNarrationOptions } from '../server/import-narration.js';

function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE analyses(book TEXT PRIMARY KEY, owner TEXT, state TEXT);
    CREATE TABLE book_audio(id TEXT PRIMARY KEY, book TEXT, state TEXT);
    CREATE TABLE recordings(id TEXT PRIMARY KEY, book TEXT, state TEXT);`);
  const books = new Map(), queued = []; let clock = 1000000, baseUrl = 'http://kokoro.test/v1', fail = false;
  const dependencies = { db, now: () => clock, configuration: () => ({ baseUrl }),
    library: { getBook(id, visitor) { const book = books.get(id); assert.equal(visitor.id, book.owner); return book; } },
    queue(book) { if (fail) throw new Error('Unavailable'); const id = 'audio-' + book.id; db.prepare('INSERT INTO book_audio VALUES(?,?,?)').run(id, book.id, 'queued'); queued.push(book.id); return { id }; }, ...options };
  let scheduler = importNarration(dependencies);
  return { db, queued, get scheduler() { return scheduler; },
    add(id, state = 'ready') { const book = { id, owner: 'owner-' + id, addedAt: 1000000 }; books.set(id, book); db.prepare('INSERT INTO analyses VALUES(?,?,?)').run(id, book.owner, state); return book; },
    time(value) { clock = value; }, connected(value) { baseUrl = value ? 'http://kokoro.test/v1' : ''; }, fail(value) { fail = value; },
    restart(overrides = {}) { scheduler = importNarration({ ...dependencies, ...overrides }); } };
}

test('import audio is opt-in and validates a per-book delay', () => {
  assert.equal(importNarrationOptions({}), null); assert.equal(importNarrationOptions({ autoAudiobook: 'false', audiobookDelayMinutes: 'invalid' }), null);
  assert.deepEqual(importNarrationOptions({ autoAudiobook: 'on', audiobookDelayMinutes: '7' }), { autoAudiobook: true, audiobookDelayMinutes: 7 });
  for (const value of [0, -1, 1.5, 10081, '', 'invalid', true, [5]]) assert.throws(() => importNarrationOptions({ autoAudiobook: true, audiobookDelayMinutes: value }), { status: 422 });
  assert.throws(() => importNarrationOptions({ autoAudiobook: 'maybe' }), { status: 422 });
});

test('only selected imports queue after the requested delay, once, across restarts', (t) => {
  const f = fixture(t), selected = f.add('selected'), other = f.add('other');
  f.scheduler.schedule(other, {}); assert.equal(f.scheduler.status(other), null);
  f.scheduler.schedule(selected, { autoAudiobook: true, audiobookDelayMinutes: 2 });
  f.time(1119999); f.scheduler.pump(); assert.deepEqual(f.queued, []);
  f.restart(); f.time(1120000); f.scheduler.pump(); assert.deepEqual(f.queued, ['selected']);
  f.restart(); f.scheduler.schedule(selected, { autoAudiobook: true, audiobookDelayMinutes: 5 }); f.scheduler.pump(); assert.deepEqual(f.queued, ['selected']);
  assert.equal(f.scheduler.status(selected).due, 1120000);
});

test('uploaded, synced, ready, queued and failed recordings prevent duplicate automatic generation', (t) => {
  const f = fixture(t);
  for (const state of ['uploaded', 'syncing', 'ready', 'queued', 'error', 'cancelled']) {
    const book = f.add(state); f.scheduler.schedule(book, { autoAudiobook: true, audiobookDelayMinutes: 1 });
    f.db.prepare(`INSERT INTO ${['uploaded','syncing'].includes(state) ? 'recordings' : 'book_audio'} VALUES(?,?,?)`).run('existing-' + state, book.id, state);
  }
  f.time(1060000); f.scheduler.pump(); assert.deepEqual(f.queued, []);
  assert.equal(f.scheduler.status({ id: 'uploaded' }).state, 'skipped');
});

test('a schedule waits for connection and analysis, can be cancelled, and limits the generation backlog', (t) => {
  const f = fixture(t), waiting = f.add('waiting', 'queued'), cancelled = f.add('cancelled');
  f.scheduler.schedule(waiting, { autoAudiobook: true, audiobookDelayMinutes: 1 });
  f.scheduler.schedule(cancelled, { autoAudiobook: true, audiobookDelayMinutes: 1 }); f.scheduler.cancel(cancelled);
  for (const id of ['one', 'two', 'three', 'four']) f.scheduler.schedule(f.add(id), { autoAudiobook: true, audiobookDelayMinutes: 1 });
  f.time(1060000); f.connected(false); f.scheduler.pump(); assert.deepEqual(f.queued, []);
  f.connected(true); f.scheduler.pump(); assert.equal(f.queued.length, 3); assert.equal(f.queued.includes('waiting'), false); assert.equal(f.queued.includes('cancelled'), false);
  f.db.exec("UPDATE analyses SET state='ready' WHERE book='waiting'; UPDATE book_audio SET state='ready'");
  f.scheduler.pump(); assert.equal(f.queued.includes('waiting'), true); assert.equal(f.queued.length, 5);
});

test('a failed analysis blocks a schedule until analysis succeeds, preserving the original request', t => {
  const f = fixture(t), book = f.add('waiting', 'error');
  f.scheduler.schedule(book, { autoAudiobook: true, audiobookDelayMinutes: 1 });
  f.time(1060001);
  const notice = () => f.scheduler.status(book).notice;
  const state = f.db.prepare('UPDATE analyses SET state=?');
  f.scheduler.pump();
  assert.match(notice(), /analysis failed.*Analyze again/);
  assert.deepEqual(f.queued, []);
  state.run('cancelled'); assert.match(notice(), /cancelled/);
  state.run('queued'); assert.match(notice(), /analysis to start/);
  state.run('running'); assert.match(notice(), /in progress/);
  state.run('ready'); f.connected(false); assert.match(notice(), /Connect Kokoro/);
  f.connected(true);
  f.db.exec("INSERT INTO book_audio VALUES('a','a','assembling'),('b','b','queued'),('c','c','queued')");
  f.scheduler.pump(); assert.match(notice(), /queue is full/);
  f.db.exec("UPDATE book_audio SET state='ready' WHERE id='a'");
  assert.match(notice(), /Ready to enter/);
  f.scheduler.pump(); f.scheduler.pump();
  assert.deepEqual(f.queued, ['waiting']);
  assert.equal(notice(), '');
});

test('failed scheduling needs a manual retry and demos cannot schedule jobs', (t) => {
  const f = fixture(t), book = f.add('failed'); f.scheduler.schedule(book, { autoAudiobook: true, audiobookDelayMinutes: 1 });
  f.time(1060000); f.fail(true); f.scheduler.pump(); assert.equal(f.scheduler.status(book).state, 'error');
  f.fail(false); f.restart(); f.scheduler.pump(); assert.deepEqual(f.queued, []);
  const demo = fixture(t, { demo: true }), demoBook = demo.add('demo');
  assert.throws(() => demo.scheduler.schedule(demoBook, { autoAudiobook: true }), { status: 403 });
});

test('batch replacement waits for analysis across restarts and removes only the previous generated recording on success', async t => {
  const removed = [], f = fixture(t, {
    removeRecording: (book, id) => removed.push([book.id,id]),
    queue(book, replace) {
      assert.equal(replace, true);
      return { id: 'new-' + book.id, state: 'queued' };
    },
  });
  const book = f.add('one', 'queued');
  f.db.exec(`ALTER TABLE book_audio ADD COLUMN kind TEXT;
    ALTER TABLE book_audio ADD COLUMN created INTEGER;
    INSERT INTO book_audio VALUES ('older','one','ready','generated',1), ('last','one','ready','generated',2),
      ('user','one','ready','uploaded',3);`);
  f.scheduler.scheduleBulk(book, true);
  assert.throws(() => f.scheduler.scheduleBulk(book, false), { status: 409 });
  f.scheduler.pump();
  assert.equal(f.scheduler.status(book).state, 'waiting');
  f.restart();
  f.db.exec("UPDATE analyses SET state='ready'");
  f.scheduler.pump();
  assert.equal(f.scheduler.status(book).recording, 'new-one');
  f.db.exec("INSERT INTO book_audio VALUES ('new-one','one','error','generated',4)");
  await f.scheduler.completed(book, 'new-one');
  assert.deepEqual(removed, []);
  f.db.exec("UPDATE book_audio SET state='ready' WHERE id='new-one'");
  await f.scheduler.completed(book, 'user');
  assert.deepEqual(removed, []);
  await f.scheduler.completed(book, 'new-one');
  assert.deepEqual(removed, [['one','last']]);
});

test('scheduled books retain manual order through restart, slot admission and generation', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'scheduled-order-'));
  const open = () => openProcessScheduler(folder, { paused: true, now: () => 1000000 });
  let queue = open();
  t.after(async () => { await queue.close(); await rm(folder, { recursive: true, force: true }); });
  const f = fixture(t, { scheduler: queue });
  const key = id => 'scheduled-narration:' + id;
  for (const name of ['a','b','c','d','e','cancel']) {
    f.scheduler.schedule(f.add(name), { autoAudiobook: true, audiobookDelayMinutes: 1 });
  }
  f.scheduler.cancel({ id:'cancel' });
  queue.top(key('e'));
  queue.lowest(key('b'));
  queue.move(key('d'), key('a'), 'before');
  assert.ok(queue.snapshot().queued.every(job => !job.ready));
  await queue.close();
  queue = open();
  f.restart({ scheduler: queue });
  assert.deepEqual(queue.snapshot().queued.map(job => job.id), ['e','d','a','c','b'].map(key));
  f.scheduler.pump();
  assert.deepEqual(f.queued, [], 'top priority respects the scheduled delay');
  f.time(1060000);
  f.connected(false); f.scheduler.pump(); assert.deepEqual(f.queued, []);
  f.connected(true); f.scheduler.pump();
  assert.deepEqual(f.queued, ['e','d','a']);
  const order = [];
  const generate = name => queue.run('narration:audio-' + name, () => { order.push(name); });
  const tasks = ['a','d','e'].map(generate);
  assert.deepEqual(queue.snapshot().queued.map(job => job.id), ['narration:audio-e','narration:audio-d','narration:audio-a',key('c'),key('b')]);
  queue.raise(key('b'));
  f.db.exec("UPDATE book_audio SET state='ready' WHERE book='a'");
  f.scheduler.pump();
  assert.deepEqual(f.queued, ['e','d','a','b']);
  tasks.push(generate('b'));
  queue.resume();
  await Promise.all(tasks);
  assert.deepEqual(order, ['b','e','d','a']);
  assert.deepEqual(queue.snapshot().queued.map(job => job.id), [key('c')]);
  f.scheduler.cancel({id:'c'});
  assert.deepEqual(queue.snapshot().queued, []);
});
