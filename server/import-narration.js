import { RequestError } from './books.js';

export function importNarrationOptions(body = {}) {
  const enabled = body.autoAudiobook;
  if (enabled == null || enabled === false || enabled === 'false' || enabled === '') return null;
  if (enabled !== true && enabled !== 'true' && enabled !== 'on') throw new RequestError(422, 'Choose whether to generate an audiobook for this import.');
  const delay = body.audiobookDelayMinutes ?? 10, minutes = Number(delay);
  if (!['number', 'string'].includes(typeof delay) || !Number.isInteger(minutes) || minutes < 1 || minutes > 10080) throw new RequestError(422, 'Choose an audiobook delay between 1 and 10,080 minutes.');
  return { autoAudiobook: true, audiobookDelayMinutes: minutes };
}

const generationLimit = 3;
const generationCount = "SELECT count(*) AS count FROM book_audio WHERE state IN ('queued','assembling')";

// Report the same prerequisites the scheduler uses, without contacting the speech service.
export const scheduledNarrationQuery = `SELECT p.*, a.state AS analysis,
  CASE WHEN p.state='waiting' AND a.state='ready' THEN (${generationCount}) END AS pending
  FROM import_narration p LEFT JOIN analyses a ON a.book=p.book`;

export function scheduledNarrationWait(row, configured, now) {
  if (row.state !== 'waiting') return row.error || '';
  if (row.analysis === 'error') return 'Book analysis failed. Analyze again to resume narration.';
  if (row.analysis === 'cancelled') return 'Book analysis was cancelled. Analyze again to resume narration.';
  if (!configured) return 'Connect Kokoro in Settings → Narration.';
  if (row.due > now) return `Starts after ${new Date(row.due).toLocaleString()}`;
  if (row.analysis === 'running') return 'Book analysis is in progress.';
  if (row.analysis !== 'ready') return 'Waiting for book analysis to start.';
  if (row.pending >= generationLimit) return 'The audiobook queue is full. Waiting for a recording to finish.';
  return 'Ready to enter the audiobook queue.';
}

export function importNarration({ db, library, configuration, queue, scheduler, removeRecording, demo = false, now = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS import_narration (
    book TEXT PRIMARY KEY REFERENCES analyses(book) ON DELETE CASCADE,
    due INTEGER NOT NULL, minutes INTEGER NOT NULL, state TEXT NOT NULL, recording TEXT, error TEXT
  ) STRICT;`);
  const columns = db.prepare('PRAGMA table_info(import_narration)').all();
  for (const name of ['mode', 'replaces']) {
    if (!columns.some(column => column.name === name)) db.exec(`ALTER TABLE import_narration ADD COLUMN ${name} TEXT`);
  }
  const key = book => 'scheduled-narration:' + book;
  if (scheduler && !demo) {
    for (const row of db.prepare("SELECT book,due FROM import_narration WHERE state='waiting'").all()) {
      scheduler.defer(key(row.book), row.due);
    }
  }
  let pumping = false;
  function status(book) {
    const row = db.prepare(scheduledNarrationQuery + ' WHERE p.book=?').get(book.id);
    if (!row) return null;
    const { due, minutes, state, recording, error } = row;
    return { due, minutes, state, recording, error, notice: scheduledNarrationWait(row, configuration().baseUrl, now()) };
  }
  return {
    status,
    scheduleBulk(book, replace) {
      if (demo) throw new RequestError(403, 'Scheduled audiobook generation is available on self-hosted installations.');
      if (!configuration().baseUrl) throw new RequestError(422, 'Connect a Kokoro server in Settings → Narration.');
      if (db.prepare("SELECT 1 FROM book_audio WHERE book=? AND kind='generated' AND state IN ('queued','assembling')").get(book.id) ||
          db.prepare("SELECT 1 FROM import_narration WHERE book=? AND mode IS NOT NULL AND state='waiting'").get(book.id))
        throw new RequestError(409, 'Book audio is already queued.');
      // Capture the exact version the user agreed to replace. A later upload
      // or a different recording made while waiting can never be removed.
      const old = replace && db.prepare(`SELECT id FROM book_audio WHERE book=? AND kind='generated'
        AND state='ready' ORDER BY created DESC,rowid DESC LIMIT 1`).get(book.id);
      const due = now();
      db.prepare(`INSERT INTO import_narration(book,due,minutes,state,mode,replaces) VALUES(?,?,0,'waiting',?,?)
        ON CONFLICT(book) DO UPDATE SET due=excluded.due,minutes=0,state='waiting',mode=excluded.mode,
          replaces=excluded.replaces,recording=NULL,error=NULL`).run(book.id, due, replace ? 'replace' : 'generate', old?.id ?? null);
      scheduler?.defer(key(book.id), due);
    },
    async completed(book, id) {
      const row = db.prepare(`SELECT p.replaces FROM import_narration p
        JOIN book_audio fresh ON fresh.id=p.recording AND fresh.book=p.book AND fresh.state='ready' AND fresh.kind='generated'
        JOIN book_audio old ON old.id=p.replaces AND old.book=p.book AND old.state='ready' AND old.kind='generated'
        WHERE p.book=? AND p.recording=? AND p.mode='replace' AND p.replaces!=p.recording`).get(book.id, id);
      if (row) await removeRecording(book, row.replaces);
    },
    schedule(book, body) {
      const options = importNarrationOptions(body);
      if (!options) return null;
      if (demo) throw new RequestError(403, 'Scheduled audiobook generation is available on self-hosted installations.');
      const due = (Number.isFinite(book.addedAt) ? book.addedAt : now()) + options.audiobookDelayMinutes * 60000;
      const inserted = db.prepare("INSERT INTO import_narration(book,due,minutes,state) VALUES(?,?,?,'waiting') ON CONFLICT(book) DO NOTHING")
        .run(book.id, due, options.audiobookDelayMinutes);
      if (inserted.changes) scheduler?.defer(key(book.id), due);
      return status(book);
    },
    cancel(book) {
      const changed = db.prepare("UPDATE import_narration SET state='cancelled' WHERE book=? AND state='waiting'").run(book.id).changes;
      if (changed) scheduler?.resolveDeferred(key(book.id));
      return changed;
    },
    pump() {
      // Creating a recording synchronously wakes the learning worker again.
      if (pumping || demo || !configuration().baseUrl) return;
      pumping = true;
      try { admit(); } finally { pumping = false; }
    },
  };
  function admit() {
    let slots = Math.max(0, generationLimit - db.prepare(generationCount).get().count);
    const due = db.prepare("SELECT p.book,a.owner,p.mode FROM import_narration p JOIN analyses a ON a.book=p.book WHERE p.state='waiting' AND p.due<=? AND a.state='ready' ORDER BY p.due,p.rowid").all(now());
    if (scheduler && slots && due.length > 1) {
      const positions = new Map(scheduler.snapshot().queued.map(job => [job.id, job.position]));
      due.sort((a,b) => positions.get(key(a.book)) - positions.get(key(b.book)));
    }
    for (const row of due) {
      if (!row.mode && (db.prepare('SELECT id FROM book_audio WHERE book=? LIMIT 1').get(row.book) || db.prepare('SELECT id FROM recordings WHERE book=? LIMIT 1').get(row.book))) {
        db.prepare("UPDATE import_narration SET state='skipped' WHERE book=?").run(row.book);
        scheduler?.resolveDeferred(key(row.book)); continue;
      }
      if (!slots) break;
      let recording;
      try {
        const book = library.getBook(row.book, { id: row.owner });
        recording = queue(book, row.mode === 'replace');
        const cached = recording.state === 'ready';
        db.prepare('UPDATE import_narration SET state=?,recording=? WHERE book=?').run(cached ? 'skipped' : 'queued', recording.id, row.book);
        if (!cached) slots--;
      } catch (error) {
        db.prepare("UPDATE import_narration SET state='error',error=? WHERE book=?")
          .run(error instanceof RequestError ? error.message : 'Automatic narration failed. Retry from the book’s audio tools.', row.book);
      }
      scheduler?.resolveDeferred(key(row.book), recording && recording.state !== 'ready' ? 'narration:' + recording.id : undefined);
    }
  }
}
