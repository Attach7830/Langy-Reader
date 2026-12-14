import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { setImmediate as yieldToServer } from 'node:timers/promises';
import { repairSplitWords } from '../shared/ocr-words.js';
import { normalizePatterns } from '../shared/exclusion-patterns.js';
import { validPdfBoxes } from '../shared/pdf-regions.js';
import { RequestError } from './books.js';
import { PROCESS_YIELD } from './process-scheduler.js';
import { withoutScanDebris } from './ocr-cleanup.js';

const active = state => state === 'running' || state === 'queued';
const changed = () => new RequestError(409, 'The PDF text changed. Reopen the editor before running cleanup.');

export function openPdfCleanup(dir, { library, accounts, learning, scheduler, ai, withAI, lookupSynonyms }) {
  const db = new DatabaseSync(join(dir, 'pdf-cleanup.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS jobs(
      id TEXT PRIMARY KEY, book TEXT UNIQUE NOT NULL, owner TEXT NOT NULL, revision TEXT NOT NULL,
      state TEXT NOT NULL, created INTEGER NOT NULL, total INTEGER NOT NULL, complete INTEGER DEFAULT 0,
      pages TEXT NOT NULL, draft TEXT NOT NULL, headers INTEGER NOT NULL, error TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS suggestions(
      job TEXT REFERENCES jobs(id) ON DELETE CASCADE, page INTEGER, original TEXT, text TEXT,
      PRIMARY KEY(job,page)
    ) STRICT;
    UPDATE jobs SET state='queued' WHERE state='running'`);
  const running = new Map();
  const lookup = db.prepare(`SELECT id,revision,state,complete,total,error,
    json_extract(draft,'$.wordsOnly') AS wordsOnly FROM jobs WHERE book=? AND owner=?`);
  const find = book => lookup.get(book.id, book.owner);
  const results = db.prepare('SELECT page,original,text FROM suggestions WHERE job=? ORDER BY page');
  const advance = db.prepare('UPDATE jobs SET complete=? WHERE id=?');
  const insert = db.prepare('INSERT INTO suggestions VALUES(?,?,?,?)');
  const fail = db.prepare("UPDATE jobs SET state='error',error=? WHERE id=? AND state IN ('queued','running')");

  function get(book, resume = false) {
    const job = find(book);
    if (!job) return null;
    if (resume) job.draft = JSON.parse(db.prepare('SELECT draft FROM jobs WHERE id=?').get(job.id).draft);
    if (!active(job.state)) job.suggestions = results.all(job.id);
    return job;
  }

  function check(book, page, revision) {
    const review = learning.pdfReview(book, page, { startWork: false });
    if (review.state !== 'ready' || revision !== review.revision) throw changed();
    return review;
  }
  async function cleanPage(book, { page, revision, text, removeHeaders, wordsOnly }, signal, context) {
    const review = check(book, page, revision);
    const original = text === undefined ? review.page.text : text;
    if (typeof original !== 'string' || original.length > 40000)
      throw new RequestError(422, 'Use up to 40,000 characters per page for AI cleanup.');
    const repaired = repairSplitWords(original, book.language, lookupSynonyms);
    if (wordsOnly === true || !/[\p{L}\p{N}]/u.test(repaired)) return { original, text: repaired };
    const cleaned = await ai.cleanOCR({ text: repaired, language: book.language, removeHeaders: removeHeaders === true, ...context }, signal);
    return { original, text: repairSplitWords(withoutScanDebris(cleaned, book.language), book.language, lookupSynonyms) };
  }

  async function run(id) {
    const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
    if (job?.state !== 'queued') return;
    const controller = new AbortController();
    running.set(id, controller);
    let page;
    try {
      db.prepare("UPDATE jobs SET state='running' WHERE id=?").run(id);
      const pages = JSON.parse(job.pages);
      const draft = JSON.parse(job.draft);
      const edits = new Map(draft.edits.map(edit => [edit.page, edit.text]));
      const selected = new Set(pages);
      for (let i = job.complete; i < pages.length; i++) {
        if (draft.wordsOnly && i % 12 === 11) await yieldToServer();
        controller.signal.throwIfAborted();
        if (scheduler.shouldYield()) {
          db.prepare("UPDATE jobs SET state='queued' WHERE id=?").run(id);
          return PROCESS_YIELD;
        }
        page = pages[i];
        const policy = accounts.policyForOwner(job.owner);
        if (!policy.active || policy.safeMode) throw new RequestError(403, 'AI cleanup is unavailable for this account.');
        const visitor = accounts.visitorForOwner(job.owner);
        const book = library.getBook(job.book, visitor);
        if (book.owner !== job.owner || book.canEdit === false || book.format !== 'pdf') throw changed();
        // Only borrow from directly adjacent pages the reader chose to send.
        // Use the same drafts on retries, never an unaccepted AI suggestion.
        const neighbor = n => selected.has(n) ? (edits.get(n) ?? check(book, n, job.revision).page.text).trim() : '';
        const processPage = () => cleanPage(book, {
          page, revision: job.revision, text: edits.get(page), removeHeaders: Boolean(job.headers), wordsOnly: draft.wordsOnly,
        }, controller.signal, draft.wordsOnly ? undefined : {
          before: neighbor(page - 1).slice(-180), after: neighbor(page + 1).slice(0, 180),
        });
        const result = draft.wordsOnly ? await processPage() : await withAI(visitor, processPage);
        controller.signal.throwIfAborted();
        // A restart must never skip a suggestion or store it twice.
        db.exec('BEGIN IMMEDIATE');
        try {
          if (result.original !== result.text) insert.run(id, page, result.original, result.text);
          advance.run(i + 1, id);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      }
      db.prepare("UPDATE jobs SET state='ready' WHERE id=?").run(id);
    } catch (error) {
      if (!controller.signal.aborted) fail.run((page ? 'Page ' + page + ' · ' : '') +
        (error instanceof RequestError ? error.message : 'AI cleanup failed. Check your AI connection.'), id);
    } finally { running.delete(id); }
  }
  function schedule({ id, created }) {
    const valid = () => db.prepare("SELECT 1 FROM jobs WHERE id=? AND state='queued'").get(id);
    void scheduler.run('pdf-cleanup:' + id, () => run(id), { created, valid })
      .catch(() => fail.run('AI cleanup stopped unexpectedly.', id));
  }
  function queue(book, body) {
    const { revision, pages, edits = [], boxes = [] } = body;
    const review = check(book, 1, revision);
    const valid = n => Number.isSafeInteger(n) && n > 0 && n <= review.total;
    const excluded = body.excluded ?? review.excluded;
    const patterns = normalizePatterns(body.patterns ?? review.patterns);
    if (!Array.isArray(excluded) || excluded.length > review.total || !excluded.every(valid) || !patterns ||
        !Array.isArray(boxes) || boxes.length > review.total || !boxes.every(e => valid(e?.page) && validPdfBoxes(e.boxes)) ||
        !Array.isArray(edits) || edits.length > review.total || !edits.every(e => valid(e?.page) && typeof e.text === 'string') ||
        !Array.isArray(pages) || !pages.length || pages.length > review.total || !pages.every(valid))
      throw new RequestError(422, 'Choose valid PDF pages and edits.');
    const skipped = new Set(excluded);
    const included = [...new Set(pages)].filter(n => !skipped.has(n));
    if (!included.length) throw new RequestError(422, 'Choose at least one included page.');
    const previous = find(book);
    if (previous && (active(previous.state) || previous.id !== body.replace)) throw new RequestError(409, 'Reopen the editor to review the existing cleanup.');
    const id = randomUUID(), created = Date.now();
    db.prepare(`INSERT OR REPLACE INTO jobs(id,book,owner,revision,state,created,total,pages,draft,headers)
      VALUES(?,?,?,?,'queued',?,?,?,?,?)`).run(id, book.id, book.owner, revision, created, included.length,
        JSON.stringify(included), JSON.stringify({ edits, boxes, excluded, patterns, wordsOnly: body.wordsOnly === true }),
        Number(body.removeHeaders === true));
    schedule({ id, created });
    return find(book);
  }
  function stop(book, id) {
    const job = find(book);
    if (job?.id !== id) throw changed();
    if (active(job.state)) {
      db.prepare("UPDATE jobs SET state='stopped' WHERE id=?").run(id);
      running.get(id)?.abort();
      scheduler.wake(true);
    }
    return get(book);
  }
  function forget(bookId, expectedId) {
    const job = db.prepare('SELECT id FROM jobs WHERE book=?').get(bookId);
    if (!job || (expectedId !== undefined && job.id !== expectedId)) return;
    db.prepare('DELETE FROM jobs WHERE id=?').run(job.id);
    running.get(job.id)?.abort();
    scheduler.wake(true);
  }
  const list = () => db.prepare(`SELECT id,book,owner,created,state,complete,total,error,
    json_extract(draft,'$.wordsOnly') AS wordsOnly,
    EXISTS(SELECT 1 FROM suggestions WHERE job=jobs.id) AS changed FROM jobs`).all();
  for (const job of db.prepare("SELECT id,created FROM jobs WHERE state='queued'").all()) schedule(job);
  // An unedited PDF can have the empty string as its revision.
  const hasReview = (book, revision) => typeof revision === 'string' && find(book)?.revision === revision;
  return { queue, get, list, stop, forget, cleanPage, hasReview, close: () => db.close() };
}
