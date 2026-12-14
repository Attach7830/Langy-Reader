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

export function importNarration({ db, library, configuration, queue, scheduler, demo = false, now = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS import_narration (
    book TEXT PRIMARY KEY REFERENCES analyses(book) ON DELETE CASCADE,
    due INTEGER NOT NULL, minutes INTEGER NOT NULL, state TEXT NOT NULL, recording TEXT, error TEXT
  ) STRICT;`);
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
    const due = db.prepare("SELECT p.book,a.owner FROM import_narration p JOIN analyses a ON a.book=p.book WHERE p.state='waiting' AND p.due<=? AND a.state='ready' ORDER BY p.due,p.book").all(now());
    if (scheduler && slots && due.length > 1) {
      const positions = new Map(scheduler.snapshot().queued.map(job => [job.id, job.position]));
      due.sort((a,b) => positions.get(key(a.book)) - positions.get(key(b.book)));
    }
    for (const row of due) {
      if (db.prepare('SELECT id FROM book_audio WHERE book=? LIMIT 1').get(row.book) || db.prepare('SELECT id FROM recordings WHERE book=? LIMIT 1').get(row.book)) {
        db.prepare("UPDATE import_narration SET state='skipped' WHERE book=?").run(row.book);
        scheduler?.resolveDeferred(key(row.book)); continue;
      }
      if (!slots) break;
      let recording;
      try {
        const book = library.getBook(row.book, { id: row.owner });
        recording = queue(book);
        db.prepare("UPDATE import_narration SET state='queued',recording=? WHERE book=?").run(recording.id, row.book); slots--;
      } catch (error) {
        db.prepare("UPDATE import_narration SET state='error',error=? WHERE book=?")
          .run(error instanceof RequestError ? error.message : 'Automatic narration failed. Retry from the book’s audio tools.', row.book);
      }
      scheduler?.resolveDeferred(key(row.book), recording && 'narration:' + recording.id);
    }
  }
}
