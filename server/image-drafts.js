import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { rm, writeFile } from 'node:fs/promises';
import { maxUpload, normalizeBookLanguages, RequestError } from './books.js';
import { importNarrationOptions } from './import-narration.js';
import { pdfEpub } from '../shared/pdf-epub.js';
import { ocrLanguage } from '../shared/ocr-languages.js';
import { pdfBoxImages } from './pdf-box-images.js';
import { imageLayout, windowPixels } from '../shared/ocr-layout.js';
import { maxPdfBoxImageBytes, validPdfBoxes } from '../shared/pdf-regions.js';
import { scanLayout } from './ocr-layout.js';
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
  const options = { layout: scanLayout(input.layout, total) };
  if (input.windows !== undefined) {
    if (!Array.isArray(input.windows) || input.windows.length !== total ||
        input.windows.some(bounds => bounds !== null && !validPdfBoxes([bounds])))
      throw new RequestError(422, 'Choose a valid OCR window for each page.');
    options.windows = input.windows;
  }
  if (input.chapterBreaks !== undefined && typeof input.chapterBreaks !== 'boolean') throw new RequestError(422, 'Choose whether to separate chapter headings.');
  if (input.chapterBreaks) options.chapterBreaks = true;
  if (input.autoImport === true) {
    options.autoImport = true;
    options.importFields = {
      ...importNarrationOptions(input.importFields ?? {}),
      languages: normalizeBookLanguages(input.importFields?.languages),
    };
    for (const key of ['coverStyle', 'coverUrl', 'shared', 'shareWith', 'sentenceTarget']) {
      const value = input.importFields?.[key];
      if (typeof value === 'string' && value.length <= 4096) options.importFields[key] = value;
    }
  }
  return { title: name(input.title), language: name(input.language), total, chapters, fields, numbered: input.numbered === true, ...options };
}

// Upload validates the full JPEG's dimensions and byte limit. Keep that page
// available for review, sending only the selected area to the OCR provider.
async function windowImage(image, bounds) {
  if (!bounds) return image;
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const original = await loadImage(image);
  const [x, y, width, height] = windowPixels(bounds, original.width, original.height);
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(original, x, y, width, height, 0, 0, width, height);
  for (const quality of [94, 82, 70, 55]) {
    const cropped = await canvas.encode('jpeg', quality);
    if (cropped.length <= maxPdfBoxImageBytes) return cropped;
  }
  throw new RequestError(413, 'The page image is too large. Try a smaller image.');
}

// All page bytes, text and checkpoints live in the same database. The queue
// projection deliberately excludes images and OCR text, including for admins.
export function openImageDrafts(dir, { ocr, scheduler, policy, reserveStorage, library, visitorForOwner, onImport }) {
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
    UPDATE drafts SET state='queued' WHERE state IN ('running','importing')`);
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
  function saved(owner) {
    return db.prepare("SELECT id,title,total,error FROM drafts WHERE state='ready' AND owner=? ORDER BY created DESC").all(owner);
  }
  function importSaved(ids, owner) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some(id => typeof id !== 'string'))
      throw new RequestError(422, 'Choose saved scans to import.');
    const rows = [...new Set(ids)].map(id => get(id, owner));
    if (rows.some(row => row.state !== 'ready')) throw new RequestError(409, 'A scan has already been queued. Reopen saved scans.');
    const update = db.prepare("UPDATE drafts SET state='queued',metadata=?,error=NULL WHERE id=?");
    for (const row of rows) {
      update.run(JSON.stringify({ ...JSON.parse(row.metadata), autoImport: true }), row.id);
      schedule(row);
    }
  }
  const texts = id => db.prepare('SELECT text FROM pages WHERE id=? ORDER BY ordinal').all(id).map(p => p.text);
  async function importScan({ id, owner }, data, signal) {
    const access = policy(owner);
    if (!access.active || access.safeMode) throw new RequestError(403, 'Import is unavailable for this account.');
    const visitor = visitorForOwner(owner);
    // A restart after library commit must not create a duplicate or overwrite an EPUB.
    let existing;
    try { existing = library.getBook(id, visitor); }
    catch (error) { if (error.status !== 404) throw error; }
    const fields = { ...data.fields, ...data.importFields, title: data.title,
      language: data.fields.language?.trim() || ocrLanguage(data.language) };
    if (!existing) {
      const results = texts(id);
      const blank = results.findIndex(text => !text?.trim());
      if (blank !== -1) throw new RequestError(422, 'Page ' + (blank + 1) + ' has no text. Review the scan before importing.');
      let offset = 0;
      const pages = data.chapters.map(({ title, names }, i) => ({
        number: i + 1, title: data.numbered ? String(i + 1) : title.trim(),
        text: names.map(() => results[offset++].trim()).join('\n\n'),
      }));
      const bytes = Buffer.from(await pdfEpub({ ...fields, id, updatedAt: Date.now(), chapterBreaks: data.chapterBreaks }, { pages, chapterHeadings: true }));
      if (bytes.length > maxUpload) throw new RequestError(413, 'The scanned EPUB exceeds the book size limit.');
      const path = join(library.uploads, 'scan-' + id + '.epub');
      try {
        signal.throwIfAborted();
        await writeFile(path, bytes, { mode: 0o600 });
        signal.throwIfAborted();
        await library.importBook(id, { originalname: 'scan.epub', size: bytes.length, path }, fields, visitor);
      } finally { await rm(path, { force: true }).catch(() => {}); }
    }
    signal.throwIfAborted();
    // Once the library owns the EPUB, ancillary analysis must never offer a second import.
    db.prepare('DELETE FROM drafts WHERE id=?').run(id);
    scheduler.finished?.('Images to EPUB (OCR)', id);
    scheduler.outside(() => onImport?.(library.getBook(id, visitor), fields));
  }
  const queued = id => Boolean(db.prepare("SELECT 1 FROM drafts WHERE id=? AND state='queued'").get(id));
  function schedule({ id, owner, created }) {
    void scheduler.run('image-ocr:' + id, async () => {
      const controller = new AbortController();
      controllers.set(id, controller);
      try {
        const row = get(id, owner), data = JSON.parse(row.metadata), { language } = data;
        db.prepare("UPDATE drafts SET state='running' WHERE id=?").run(id);
        for (let index = row.complete; index < row.total; index++) {
          const access = policy(owner);
          if (!access.active || access.safeMode) throw new RequestError(403, 'OCR is unavailable for this account.');
          if (row.connection !== ocr.fingerprint()) throw new RequestError(409, 'The OCR connection changed. Retry to use the new connection.');
          const { image } = db.prepare('SELECT image FROM pages WHERE id=? AND ordinal=?').get(id, index);
          const input = await windowImage(Buffer.from(image), data.windows?.[index]);
          controller.signal.throwIfAborted();
          const text = await ocr.extractPage(input, language, controller.signal, {
            scheduled: true, layout: imageLayout(data.layout, index + 1), chapterBreaks: data.chapterBreaks,
          });
          controller.signal.throwIfAborted();
          // Commit the text and progress together, before yielding the worker.
          db.exec('BEGIN');
          try {
            db.prepare('UPDATE pages SET text=? WHERE id=? AND ordinal=?').run(text, id, index);
            db.prepare('UPDATE drafts SET complete=? WHERE id=?').run(index + 1, id);
            db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); throw error; }
          if (index + 1 < row.total && scheduler.shouldYield()) {
            db.prepare("UPDATE drafts SET state='queued' WHERE id=?").run(id);
            return PROCESS_YIELD;
          }
        }
        if (data.autoImport) {
          db.prepare("UPDATE drafts SET state='importing' WHERE id=?").run(id);
          try { await importScan(row, data, controller.signal); }
          catch (error) {
            if (controller.signal.aborted) return;
            // Keep pages available for correction if the library rejected the import.
            db.prepare("UPDATE drafts SET state='ready',error=? WHERE id=?")
              .run(error instanceof RequestError ? error.message : 'EPUB import failed. Review the saved scan and try again.', id);
          }
        } else db.prepare("UPDATE drafts SET state='ready' WHERE id=?").run(id);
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
    return { ...JSON.parse(row.metadata), texts: texts(id) };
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
    if (row.state === 'importing') throw new RequestError(409, 'Wait for the EPUB import to finish.');
    controllers.get(id)?.abort();
    db.prepare('DELETE FROM drafts WHERE id=?').run(id);
    scheduler.wake(true);
  }
  for (const row of list()) if (row.state === 'queued') schedule(row);
  return { create, upload, start, list, saved, importSaved, review, page, discard,
    bytes: owner => db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM drafts WHERE owner=?').get(owner).n,
    close() { clearInterval(expire); for (const controller of controllers.values()) controller.abort(); db.close(); },
  };
}
