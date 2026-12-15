import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { RequestError } from './books.js';

// Archive downloads lead the automatic queue. Explicit positive/negative
// priorities let the user move any task above/below those defaults.
const rank = (job) => job.priority > 0 ? job.priority + 1 : job.priority || (job.defaultRank ?? Number(job.id.startsWith('archive:')));
const priorityForRank = (value) => value > 0 ? value - 1 : value;
const archivePriority = (job) => job.id.startsWith('archive:') && rank(job) === 1;
const compare = (a, b) => rank(b) - rank(a) || a.queuedAt - b.queuedAt || a.id.localeCompare(b.id);
export const PROCESS_YIELD = Symbol('process-yield');

// One admission slot for background workers. Their own databases remain the
// source of truth for resumable work. Only record a finish after a worker
// commits success. Jobs can leave the slot to pause, fail or wait for review.
export function openProcessScheduler(dir, { paused = false, now = Date.now } = {}) {
  const db = new DatabaseSync(join(dir, 'process-queue.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS ordering(
    id TEXT PRIMARY KEY, priority INTEGER NOT NULL, queuedAt INTEGER NOT NULL, defaultRank INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS completions(
    finished INTEGER NOT NULL, label TEXT NOT NULL, book TEXT, owner TEXT, language TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS completions_time ON completions(finished);`);
  const windowMs = 30 * 60000;
  const expire = db.prepare('DELETE FROM completions WHERE finished<=?');
  const insert = db.prepare('INSERT INTO completions(finished,label,book,owner,language) VALUES(?,?,?,?,?)');
  const history = db.prepare('SELECT * FROM completions WHERE finished>? AND finished<=? ORDER BY finished DESC,rowid DESC');
  function prune() {
    try { expire.run(now() - windowMs); } catch { /* A busy database can wait for the next sweep. */ }
  }
  prune();
  const sweep = setInterval(prune, 60000); sweep.unref();
  function finished(label, book, { owner = null, language = null } = {}) {
    if (closed || (!book && owner === null)) return;
    // A history write must never turn a completed operation into a retry.
    try { insert.run(now(), label, book ?? null, owner, language); }
    catch { console.warn('Could not save the recent process.'); }
  }
  function recent() {
    const checkedAt = now();
    return { checkedAt, entries: history.all(checkedAt - windowMs, checkedAt) };
  }
  if (!db.prepare('PRAGMA table_info(ordering)').all().some((column) => column.name === 'defaultRank')) {
    db.exec('ALTER TABLE ordering ADD COLUMN defaultRank INTEGER');
  }
  const ordering = new Map(db.prepare('SELECT * FROM ordering').all().map((row) => [row.id, row]));
  const pending = new Set(), context = new AsyncLocalStorage(), suspended = new Set(), started = new Map();
  let active, scheduled = false, closed = false;
  function order(job) {
    if (!ordering.has(job.id)) {
      const value = { id: job.id, priority: 0, queuedAt: Number.isFinite(job.created) && job.created > 0 ? job.created : now(), defaultRank: null };
      db.prepare('INSERT INTO ordering(id,priority,queuedAt) VALUES(?,?,?)').run(value.id, value.priority, value.queuedAt); ordering.set(job.id, value);
    }
    return ordering.get(job.id);
  }
  // A reservation has a real place in the queue, but cannot occupy a worker
  // or interrupt running work while its provider waits for prerequisites.
  const deferred = new Set();
  function defer(id, created) {
    order({ id, created });
    deferred.add(id);
  }
  function resolveDeferred(id, nextId) {
    if (!deferred.has(id)) return;
    if (nextId) {
      db.prepare('UPDATE ordering SET id=? WHERE id=?').run(nextId, id);
      ordering.set(nextId, { ...ordering.get(id), id: nextId });
    } else db.prepare('DELETE FROM ordering WHERE id=?').run(id);
    ordering.delete(id);
    deferred.delete(id);
  }
  function queueState() {
    const result = Array.from(deferred, id => ({ ...ordering.get(id), ready: false }));
    for (const entry of pending) {
      let jobs; try { jobs = entry.candidates() || []; } catch { jobs = []; }
      jobs = jobs.filter((job) => job?.id && job.id !== active?.id);
      if (!jobs.length) { if (entry !== active?.entry) { pending.delete(entry); entry.resolve(undefined); } continue; }
      for (const job of jobs) result.push({ ...job, entry, ...order(job) });
    }
    // A promoted task also promotes its prerequisite text extraction, including
    // while that prerequisite is running. Otherwise it can yield to lower work
    // and immediately be selected again at its inherited priority.
    const running = active ? { ...active, ...order(active) } : null;
    const all = [...result, ...(running ? [running] : [])];
    const priorities = new Map(all.map((job) => [job.id, { rank: rank(job), queuedAt: job.queuedAt }]));
    for (let turn = 0; turn < all.length; turn++) {
      let changed = false;
      for (const job of all) for (const id of job.dependencies || []) {
        // An explicit Lowest priority choice also applies to prerequisites.
        // Their consumers remain blocked until that extraction eventually runs.
        const prerequisite = priorities.get(id), parent = priorities.get(job.id);
        if (prerequisite?.rank >= 0 && (prerequisite.rank < parent.rank
          || prerequisite.rank === parent.rank && prerequisite.queuedAt > parent.queuedAt)) {
          priorities.set(id, parent); changed = true;
        }
      }
      if (!changed) break;
    }
    for (const job of all) {
      const position = priorities.get(job.id);
      job.priority = priorityForRank(position.rank);
      job.queuedAt = position.queuedAt;
      if (!job.priority) job.defaultRank = position.rank;
    }
    return { jobs: result.sort(compare), running };
  }
  const choices = () => queueState().jobs;
  function shouldYield() {
    if (!active || context.getStore() !== active.lease || active.lease.children.size) return false;
    const { jobs, running } = queueState(), next = jobs.find((job) => job.ready !== false);
    return Boolean(next && compare(next, running) < 0);
  }
  function wake(reconcile = false) {
    if (reconcile === true && !closed) choices();
    if (closed || paused || active || scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; void drain(); });
  }
  async function drain() {
    if (closed || paused || active) return;
    const job = choices().find((candidate) => candidate.ready !== false);
    if (!job) return;
    const lease = { id: job.id, children: new Set() };
    if (!started.has(job.id)) started.set(job.id, now());
    active = { ...job, startedAt: started.get(job.id), lease }; suspended.delete(job.id);
    let yielded = false;
    try {
      const result = await context.run(lease, () => job.entry.execute(job.data));
      yielded = result === PROCESS_YIELD;
      if (yielded) suspended.add(job.id);
      else job.entry.resolve({ job, result });
    }
    catch (error) { job.entry.reject(error); }
    finally {
      // A worker yields only after its callback has saved a checkpoint and
      // unwound. Keep the provider promise pending so even a sibling task can
      // take the slot, without overlapping worker state or losing queue order.
      if (!yielded) {
        pending.delete(job.entry); suspended.delete(job.id); started.delete(job.id);
        if (!closed) { db.prepare('DELETE FROM ordering WHERE id=?').run(job.id); ordering.delete(job.id); }
      }
      active = undefined; wake();
    }
  }
  function runNext(candidates, execute) {
    if (closed) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => { pending.add({ candidates, execute, resolve, reject }); wake(); });
  }
  function run(id, execute, metadata = {}) {
    return runNext(() => metadata.valid && !metadata.valid() ? [] : [{ ...metadata, id, data: null }], execute).then((value) => value?.result);
  }
  async function joinTask(id, promise) {
    // Text may already have been queued by the library before a worker needs
    // it. Execute that dependency inside the current slot instead of deadlocking.
    const lease = context.getStore();
    if (lease && active?.lease === lease) {
      const job = choices().find((candidate) => candidate.id === id);
      if (job) {
        pending.delete(job.entry); lease.children.add(id);
        try { const result = await job.entry.execute(job.data); job.entry.resolve({ job, result }); }
        catch (error) { job.entry.reject(error); }
        finally { lease.children.delete(id); db.prepare('DELETE FROM ordering WHERE id=?').run(id); ordering.delete(id); }
      }
    }
    return promise;
  }
  function snapshot() {
    const { jobs, running } = queueState(), ranked = [...jobs, ...(running ? [running] : [])].sort(compare);
    const positions = new Map(ranked.map((job, index) => [job.id, index + 1]));
    const status = (job) => ({ id: job.id, priority: job.priority, topPriority: archivePriority(job), position: positions.get(job.id) });
    const next = jobs.find((job) => job.ready !== false);
    return { active: running ? { ...status(running), startedAt: running.startedAt, children: [...running.lease.children],
      pauseRequested: Boolean(next && compare(next, running) < 0) } : null,
      queued: jobs.map((job) => ({ ...status(job), ...(job.hold ? { hold: job.hold } : {}), paused: suspended.has(job.id), ready: job.ready !== false })) };
  }
  function saveOrder(updates) {
    const update = db.prepare('UPDATE ordering SET priority=?,queuedAt=?,defaultRank=? WHERE id=?');
    db.exec('BEGIN');
    try {
      for (const { id, priority, queuedAt, defaultRank } of updates) update.run(priority, queuedAt, defaultRank, id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    for (const value of updates) ordering.set(value.id, value);
    wake();
  }
  function prioritize(id, action) {
    const { jobs, running } = queueState(); if (running) jobs.push(running);
    const job = jobs.find((item) => item.id === id);
    if (!job) throw new RequestError(409, 'This task is no longer active or queued.');
    const maximum = Math.max(0, ...jobs.map((item) => item.priority));
    const priority = action === 'lowest' ? Math.min(0, ...jobs.map((item) => item.priority)) - 1
      : action === 'top' ? maximum + 1 : Math.max(0, job.priority, running ? running.priority : maximum) + 1;
    const updates = action === 'raise' ? jobs.filter((item) => item.id !== id && order(item).priority >= priority)
      .map((item) => ({ ...order(item), priority: order(item).priority + 1 })) : [];
    updates.push({ ...order(job), priority, defaultRank: null });
    saveOrder(updates); return { priority };
  }
  function move(id, targetId, position) {
    const { jobs, running } = queueState();
    if (running) jobs.push(running);
    const job = jobs.find((item) => item.id === id), target = jobs.find((item) => item.id === targetId);
    if (!job || !target || job === target) throw new RequestError(409, 'The queue changed. Choose two active or queued tasks.');
    const targetRank = rank(target), priority = priorityForRank(targetRank);
    const peers = jobs.filter((item) => item.id !== id && rank(item) === targetRank).sort(compare);
    const index = peers.indexOf(target) + Number(position === 'after');
    peers.splice(index, 0, job);
    // Keep the relative order of the other tasks in this priority tier.
    // New tasks keep their regular arrival order within the tier.
    const last = Math.max(now(), ...peers.map((item) => item.queuedAt));
    saveOrder(peers.map((item, ordinal) => ({
      ...order(item), queuedAt: last - peers.length + ordinal,
      ...(item === job ? { priority, defaultRank: priority === 0 ? targetRank : null } : {}),
    })));
    return { priority };
  }
  const timer = setInterval(wake, 250); timer.unref();
  return { runNext, run, join: joinTask, snapshot, recent, finished, wake, shouldYield, move, defer, resolveDeferred, outside: (task) => context.exit(task),
    resume() { paused = false; wake(); },
    raise: (id) => prioritize(id, 'raise'),
    top: (id) => prioritize(id, 'top'),
    lowest: (id) => prioritize(id, 'lowest'),
    async close() {
      closed = true; clearInterval(timer); clearInterval(sweep);
      for (const entry of pending) entry.resolve(undefined); pending.clear();
      // Callers close workers after their active operation has settled.
      if (active) throw new Error('Wait for the active background task before closing its scheduler.');
      db.close();
    },
  };
}

// Cancellable transfers can stop between chunks and restart safely. The
// callback runs in the worker's async context; never use it around an atomic
// library save or an upload whose remote outcome cannot be confirmed.
export function watchProcessPriority(scheduler, interrupt, canInterrupt = () => true) {
  if (!scheduler) return () => {};
  const timer = setInterval(() => {
    if (canInterrupt() && scheduler.shouldYield()) { clearInterval(timer); interrupt(); }
  }, 100);
  timer.unref();
  return () => clearInterval(timer);
}

export async function consumeProcesses(scheduler, candidates, execute) {
  const visited = new Set();
  const remaining = () => candidates().filter((job) => job.allowRequeue || !visited.has(job.id));
  for (;;) {
    const value = scheduler ? await scheduler.runNext(remaining, execute) : await (async () => {
      const job = remaining().find((entry) => entry.ready !== false); return job ? { job, result: await execute(job.data) } : undefined;
    })();
    if (!value) break;
    if (!value.job.allowRequeue) visited.add(value.job.id);
    if (value.result === false) break;
  }
}
