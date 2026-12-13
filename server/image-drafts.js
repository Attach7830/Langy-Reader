import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { RequestError } from './books.js';
import { pdfBoxImages } from './pdf-box-images.js';
import { PROCESS_YIELD } from './process-scheduler.js';

function manifest(input) {
  const name = (value) => {
    if (typeof value !== 'string' || !value.trim() || value.length > 1024) throw new RequestError(422, 'Invalid scan title or page name.');
    return value;
  };
  if (!Array.isArray(input?.chapters) || !input.chapters.length || typeof input.language !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{1,40}$/u.test(input.language || ''))
    throw new RequestError(422, 'Select images and an OCR language.');
  let total = 0;
  const chapters = input.chapters.map(chapter => {
    if (!Array.isArray(chapter?.names) || !chapter.names.length) throw new RequestError(422, 'Add at least one page per chapter.');
    total += chapter.names.length;
    return { title: name(chapter.title), names: chapter.names.map(name) };
  });
  if (total > 2000) throw new RequestError(413, 'Select up to 2,000 images per scan.');
  const fields = {};
  for (const key of ['author', 'series', 'seriesIndex', 'categoryId', 'language']) {
    const value = input.fields?.[key];
    if (typeof value === 'string') fields[key] = value.slice(0, 1024);
  }
  return { title: name(input.title), language: name(input.language), total, chapters, fields, numbered: input.numbered === true };
}

// All page bytes, text and checkpoints live in the same database. The queue
// projection deliberately excludes images and OCR text, including for admins.
export function openImageDrafts(dir, { ocr, scheduler, policy, reserveStorage }) {
  const db = new DatabaseSync(join(dir, 'image-drafts.sqlite'));
  db.exec(`PRAGMA auto_vacuum=FULL; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS drafts(
      id TEXT PRIMARY KEY, owner TEXT, title TEXT, created INTEGER, updated INTEGER,
      state TEXT, total INTEGER, complete INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0,
      metadata TEXT, connection TEXT, error TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS pages(
      id TEXT REFERENCES drafts(id) ON DELETE CASCADE, ordinal INTEGER, image BLOB, text TEXT,
      PRIMARY KEY(id, ordinal)
    ) STRICT;
    DELETE FROM drafts WHERE state='uploading';
    UPDATE drafts SET state='queued' WHERE state='running'`);
  const controllers = new Map();
  const expire = setInterval(() => db.prepare("DELETE FROM drafts WHERE state='uploading' AND updated<?").run(Date.now() - 3600000), 600000);
  expire.unref();
  const list = () => db.prepare("SELECT id,owner,title,created,state,total,complete,error FROM drafts WHERE state!='uploading' ORDER BY created").all();
  function get(id, owner) {
    const row = db.prepare('SELECT * FROM drafts WHERE id=? AND owner=?').get(id, owner);
    if (!row) throw new RequestError(404, 'Scan not found.');
    return row;
  }
  function create(owner, input) {
    const data = manifest(input), id = randomUUID(), now = Date.now();
    if (db.prepare('SELECT count(*) AS n FROM drafts WHERE owner=?').get(owner).n >= 20)
      throw new RequestError(409, 'Import or discard a saved scan before adding more.');
    db.prepare(`INSERT INTO drafts(id,owner,title,created,updated,state,total,metadata,connection)
      VALUES(?,?,?,?,?,'uploading',?,?,?)`).run(id, owner, data.title, now, now, data.total, JSON.stringify(data), ocr.fingerprint());
    return { id };
  }
  async function upload(id, owner, index, image) {
    const check = () => {
      const row = get(id, owner);
      if (row.state !== 'uploading' || !Number.isInteger(index) || index < 0 || index >= row.total ||
          db.prepare('SELECT 1 FROM pages WHERE id=? AND ordinal=?').get(id, index))
        throw new RequestError(409, 'This page is already uploaded or outside the scan.');
      if (row.bytes + image.length > 1024 ** 3) throw new RequestError(413, 'Use less than 1 GiB per scan.');
    };
    if (!Buffer.isBuffer(image)) throw new RequestError(422, 'Choose a page image.');
    check();
    pdfBoxImages([image]);
    const release = await reserveStorage(owner, image.length);
    try {
      check();
      db.prepare('INSERT INTO pages(id,ordinal,image) VALUES(?,?,?)').run(id, index, image);
      db.prepare('UPDATE drafts SET updated=?,bytes=bytes+? WHERE id=?').run(Date.now(), image.length, id);
    } finally { release(); }
  }
  const queued = id => Boolean(db.prepare("SELECT 1 FROM drafts WHERE id=? AND state='queued'").get(id));
  function schedule({ id, owner, created }) {
    void scheduler.run('image-ocr:' + id, async () => {
      const controller = new AbortController();
      controllers.set(id, controller);
      try {
        const row = get(id, owner), { language } = JSON.parse(row.metadata);
        db.prepare("UPDATE drafts SET state='running' WHERE id=?").run(id);
        for (let index = row.complete; index < row.total; index++) {
          const access = policy(owner);
          if (!access.active || access.safeMode) throw new RequestError(403, 'OCR is unavailable for this account.');
          if (row.connection !== ocr.fingerprint()) throw new RequestError(409, 'The OCR connection changed. Retry to use the new connection.');
          const { image } = db.prepare('SELECT image FROM pages WHERE id=? AND ordinal=?').get(id, index);
          const text = await ocr.extractPage(Buffer.from(image), language, controller.signal, { scheduled: true });
          controller.signal.throwIfAborted();
          // Commit the text and progress together, before yielding the worker.
          db.exec('BEGIN');
          try {
            db.prepare('UPDATE pages SET text=? WHERE id=? AND ordinal=?').run(text, id, index);
            db.prepare('UPDATE drafts SET complete=?,state=? WHERE id=?').run(index + 1, index + 1 === row.total ? 'ready' : 'running', id);
            db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); throw error; }
          if (index + 1 < row.total && scheduler.shouldYield()) {
            db.prepare("UPDATE drafts SET state='queued' WHERE id=?").run(id);
            return PROCESS_YIELD;
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) db.prepare("UPDATE drafts SET state='error',error=? WHERE id=?")
          .run(error instanceof RequestError ? error.message : 'OCR interrupted. Retry to continue.', id);
      } finally { controllers.delete(id); }
    }, { created, valid: () => queued(id) });
  }
  function start(id, owner) {
    const row = get(id, owner);
    if (!['uploading', 'error'].includes(row.state) || db.prepare('SELECT count(*) AS n FROM pages WHERE id=?').get(id).n !== row.total)
      throw new RequestError(409, 'Upload every page before starting a scan.');
    db.prepare("UPDATE drafts SET state='queued',error=NULL,connection=? WHERE id=?").run(row.state === 'error' ? ocr.fingerprint() : row.connection, id);
    schedule(row);
  }
  function review(id, owner) {
    const row = get(id, owner);
    if (row.state !== 'ready') throw new RequestError(409, 'Wait for OCR to finish.');
    return { ...JSON.parse(row.metadata), texts: db.prepare('SELECT text FROM pages WHERE id=? ORDER BY ordinal').all(id).map(p => p.text) };
  }
  function page(id, owner, index) {
    if (get(id, owner).state !== 'ready') throw new RequestError(409, 'Wait for OCR to finish.');
    const result = db.prepare('SELECT image FROM pages WHERE id=? AND ordinal=?').get(id, index);
    if (!result) throw new RequestError(404, 'Page not found.');
    return Buffer.from(result.image);
  }
  function discard(id, owner, incompleteOnly = false) {
    const row = get(id, owner);
    if (incompleteOnly && row.state !== 'uploading') return;
    controllers.get(id)?.abort();
    db.prepare('DELETE FROM drafts WHERE id=?').run(id);
    scheduler.wake(true);
  }
  for (const row of list()) if (row.state === 'queued') schedule(row);
  return { create, upload, start, list, review, page, discard,
    bytes: owner => db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM drafts WHERE owner=?').get(owner).n,
    close() { clearInterval(expire); for (const controller of controllers.values()) controller.abort(); db.close(); },
  };
}
