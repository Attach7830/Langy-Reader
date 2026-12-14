import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, writeFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { RequestError } from './books.js';
import { hasUsableTimings } from './audio-timing.js';
import { narrationOptions, sectionLanguages } from './language-voices.js';
import { applyPageStarts, hasAdjustablePageStarts, validatePageStarts } from './pdf-timing.js';
import { epubAudioTiming } from './epub-timing.js';
import { placeholderTitle } from '../shared/epub-headings.js';

const run = promisify(execFile);
const pending = new Set(['queued', 'generating', 'aligning']);
const active = new Set(['queued', 'assembling']);
const digest = (rows) => createHash('sha256').update(JSON.stringify(rows.map(({ key, digest, markers }) => [key, digest, markers]))).digest('hex');
const escapeMetadata = (text) => String(text).replace(/[\r\n]/gu, ' ').replace(/[\\=;#]/gu, '\\$&');

export function bookNarration({ db, folder, library, demo, previewAudio = false, configuration, queuePart, wake,
  selectionForBook = () => null, reserveStorage = async () => () => {}, onReady }) {
  db.function('has_spoken_text', { deterministic: true }, (text) => Number(/[\p{L}\p{N}]/u.test(text)));
  db.exec(`CREATE TABLE IF NOT EXISTS book_audio (
    id TEXT PRIMARY KEY, book TEXT NOT NULL REFERENCES analyses(book) ON DELETE CASCADE,
    digest TEXT NOT NULL, options TEXT NOT NULL, state TEXT NOT NULL, parts TEXT NOT NULL,
    segments TEXT, markers TEXT, duration REAL, error TEXT, created INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS book_audio_book ON book_audio(book, created);
  UPDATE book_audio SET state='queued' WHERE state='assembling';`);
  for (const [name, definition] of [['kind', "TEXT NOT NULL DEFAULT 'generated'"], ['name', "TEXT NOT NULL DEFAULT ''"], ['quality', 'TEXT'], ['alignmentRevision', 'INTEGER NOT NULL DEFAULT 0'],
    ['pdfTiming', "TEXT NOT NULL DEFAULT '{}'"], ['textSelection', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!db.prepare('PRAGMA table_info(book_audio)').all().some((column) => column.name === name)) db.exec(`ALTER TABLE book_audio ADD COLUMN ${name} ${definition}`);
  }

  const columns = new Set(db.prepare('PRAGMA table_info(chapters)').all().map(({ name }) => name));
  const sections = (book) => db.prepare(`SELECT key,title,digest,markers,${columns.has('languages') ? 'languages' : "'[]' AS languages"},
    ${columns.has('pdfSourceText') ? 'pdfSourceText IS NOT NULL' : '0'} AS reviewed,length(trim(text)) AS characters,
    has_spoken_text(text) AS narratable FROM chapters WHERE book=? ORDER BY ordinal`).all(book.id);
  const currentDigest = (book) => digest(db.prepare('SELECT key,digest,markers FROM chapters WHERE book=? ORDER BY ordinal').all(book.id));
  const newest = (book) => db.prepare("SELECT * FROM book_audio WHERE book=? AND kind='generated' ORDER BY created DESC,rowid DESC LIMIT 1").get(book.id);

  function publicRecording(row, { textEdition = false } = {}) {
    if (!row) return { state: 'missing' };
    const { total, complete } = db.prepare(`SELECT count(*) AS total, count(a.id) AS complete
      FROM json_each(?) p LEFT JOIN audio a ON a.id=json_extract(p.value,'$.id') AND a.state='ready'`).get(row.parts);
    let timing, pdfTimingAvailable;
    if (row.state === 'ready') {
      const segments = JSON.parse(row.segments), markers = JSON.parse(row.markers);
      // PDF page overrides track the scan. The text edition displays the same
      // words used for alignment, so it follows the original word times.
      timing = textEdition ? { segments: segments.map(({ pageOnly, ...part }) => part), markers }
        : applyPageStarts(segments, markers, JSON.parse(row.pdfTiming));
      // Uploaded chapter markers refer to the recording's original clock.
      if (row.kind === 'uploaded') timing.markers = markers;
      pdfTimingAvailable = hasAdjustablePageStarts(segments, row.duration);
    }
    return {
      id: row.id, state: row.state, error: row.error, complete, total, duration: row.duration,
      kind: row.kind, name: row.name, quality: row.quality ? JSON.parse(row.quality) : null, alignmentRevision: row.alignmentRevision,
      ...(row.state === 'ready' ? {
        url: `/api/books/${row.book}/audio/${row.id}`,
        ...timing, pdfTimingAvailable, approximateSections: timing.segments.filter((part) => part.approximate || part.pageOnly).length,
      } : {}),
    };
  }

  function status(book, selected, options) {
    const latest = () => db.prepare('SELECT * FROM book_audio WHERE book=? ORDER BY created DESC,rowid DESC LIMIT 1').get(book.id);
    const row = selected ? db.prepare("SELECT * FROM book_audio WHERE book=? AND id=? AND state='ready'").get(book.id, selected) || latest() : latest();
    return { connected: Boolean(configuration().baseUrl), previewAudio, audio: publicRecording(row && row.digest === currentDigest(book) ? row : null, options) };
  }

  function queue(book, replace = false) {
    if (previewAudio) throw new RequestError(422, 'Narration is not connected in this demo. Connect Kokoro on your self-hosted installation.');
    const analysis = db.prepare('SELECT state FROM analyses WHERE book=?').get(book.id);
    if (analysis?.state !== 'ready') throw new RequestError(409, 'Wait for the book analysis to finish, then generate audio.');
    const all = sections(book);
    const selection = selectionForBook(book, all);
    const readable = all.filter(({ key, narratable }) => narratable && (!selection || selection.included.has(key)));
    if (!readable.length) throw new RequestError(422, 'This book has no selectable text for narration.');
    if (demo && readable.some(({ characters }) => characters > 20000)) {
      throw new RequestError(422, 'Demo narration supports sections of up to 20,000 characters.');
    }
    const current = newest(book);
    const config = configuration();
    const options = JSON.stringify(narrationOptions(config, sectionLanguages(all, book.language)));
    const sourceHash = digest(all);
    if (current && current.digest === sourceHash && active.has(current.state)) return publicRecording(current);
    const textSelection = selection?.key || '';
    if (!replace && current?.state === 'ready' && current.digest === sourceHash && current.options === options
      && current.textSelection === textSelection) return publicRecording(current);
    if (!config.baseUrl) throw new RequestError(422, 'Connect a Kokoro server in Settings → Narration.');
    const parts = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const section of readable) {
        const settings = selection?.included.get(section.key);
        const part = queuePart(book, section.key, replace, selection?.detectHeadings ? { ...settings, detectHeadings: true } : settings);
        parts.push({ key: section.key, id: part.id, digest: section.digest });
      }
      db.prepare('INSERT INTO book_audio(id,book,digest,options,state,parts,created,textSelection) VALUES(?,?,?,?,?,?,?,?)')
        .run(randomUUID(), book.id, sourceHash, options, 'queued', JSON.stringify(parts), Date.now(), textSelection);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    wake();
    return publicRecording(newest(book));
  }

  function readyRecording(book, id) {
    const row = db.prepare("SELECT * FROM book_audio WHERE id=? AND book=? AND state='ready'").get(id, book.id);
    if (!row) throw new RequestError(404, 'The complete book recording was not found.');
    return row;
  }
  const epubTiming = epubAudioTiming(db, (book, id) => {
    const row = readyRecording(book, id);
    if (row.digest !== currentDigest(book)) throw new RequestError(409, 'Sync an audiobook with the current EPUB text first.');
    return row;
  }, currentDigest);
  function segment(book, key, recording) {
    return JSON.parse(readyRecording(book, recording).segments).find((part) => part.key === key);
  }

  function timingRecording(book, id) {
    const row = db.prepare("SELECT * FROM book_audio WHERE id=? AND book=? AND state='ready'").get(id, book.id);
    if (!row) throw new RequestError(404, 'This synced PDF audiobook was not found.');
    if (row.digest !== digest(sections(book))) throw new RequestError(409, 'Sync an audiobook with the current PDF text first.');
    const segments = JSON.parse(row.segments);
    if (!hasAdjustablePageStarts(segments, row.duration)) throw new RequestError(422, 'This recording needs at least two synced PDF pages.');
    return { row, segments };
  }

  function pdfTiming(book, id) {
    const { row, segments } = timingRecording(book, id);
    const starts = JSON.parse(row.pdfTiming);
    const text = db.prepare('SELECT substr(text,1,260) AS opening FROM chapters WHERE book=? AND key=?');
    return { revision: row.alignmentRevision, url: `/api/books/${book.id}/audio/${row.id}`, duration: row.duration,
      pages: segments.map(({ key, start }) => ({ key, number: Number(key.slice(4)), original: start,
        start: starts[key] ?? start, opening: text.get(book.id, key)?.opening || '' })) };
  }

  function savePdfTiming(book, id, body) {
    const { row, segments } = timingRecording(book, id);
    if (body.revision !== row.alignmentRevision) throw new RequestError(409, 'The timing changed. Reopen the editor before saving.');
    const starts = validatePageStarts(segments, row.duration, body.starts);
    const value = JSON.stringify(starts);
    if (row.pdfTiming !== value) db.prepare('UPDATE book_audio SET pdfTiming=?,alignmentRevision=alignmentRevision+1 WHERE id=?').run(value, row.id);
    return pdfTiming(book, id);
  }

  async function assemble(job) {
    const owner = db.prepare('SELECT owner FROM analyses WHERE book=?').get(job.book)?.owner;
    const book = library.getBook(job.book, { id: owner });
    const all = sections(book);
    if (digest(all) !== job.digest) throw new RequestError(409, 'The book text changed. Generate book audio again.');
    const parts = JSON.parse(job.parts).map((part) => {
      const row = db.prepare('SELECT * FROM audio WHERE id=? AND book=?').get(part.id, job.book);
      if (!row || row.digest !== part.digest || row.options !== job.options || !['ready', ...pending].includes(row.state)) {
        throw new RequestError(502, row?.error || 'A section could not be narrated. Retry book audio to resume.');
      }
      return row;
    });
    if (parts.some((part) => part.state !== 'ready')) return;
    db.prepare("UPDATE book_audio SET state='assembling',error=NULL WHERE id=? AND state='queued'").run(job.id);
    const temporary = join(folder, `book-${job.id}`);
    await mkdir(temporary, { recursive: true });
    const pcm = join(temporary, 'book.pcm');
    const segments = [], markers = [];
    const hasMarkers = all.some((section) => JSON.parse(section.markers || '[]').length);
    let samples = 0;
    const valid = () => db.prepare("SELECT id FROM book_audio WHERE id=? AND state='assembling'").get(job.id);
    try {
      await writeFile(pcm, '');
      for (const [index, part] of parts.entries()) {
        if (!valid()) return;
        if (!Number.isFinite(part.duration) || part.duration <= 0) throw new Error('Invalid section duration.');
        const decoded = join(temporary, `part-${index}.pcm`);
        await run('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', join(folder, `${part.id}.mp3`),
          '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 's16le', decoded], { timeout: 600000 });
        const length = (await stat(decoded)).size / 2;
        if (!Number.isInteger(length) || length <= 0) throw new Error('Invalid decoded narration.');
        const start = samples / 24000;
        samples += length;
        const end = samples / 24000;
        const scale = (end - start) / part.duration;
        const section = all.find(({ key }) => key === part.chapter);
        if (!hasUsableTimings(part.timings, part.duration)) {
          const error = `No usable synchronization in “${section.title}”. Retry book audio to rebuild this section.`;
          db.prepare("UPDATE audio SET state='error',error=? WHERE id=?").run(error, part.id);
          throw new RequestError(502, error);
        }
        const timings = JSON.parse(part.timings);
        segments.push({ key: part.chapter, title: section.title, start, end, scale, audioId: part.id,
          textHash: part.digest, approximate: timings.some((word) => word.estimated), ...(section.reviewed ? { pageOnly: true } : {}) });
        const timed = timings.filter((word) => word.start != null);
        let original = JSON.parse(section.markers || '[]');
        if (part.textHeadings) {
          // Keep linked contents and replace approximate distance markers with detected chapters.
          const at = new Map(original.filter(marker => !marker.title.startsWith('Reading marker · ')).map(marker => [marker.from, marker]));
          for (const { from, to, title, manual } of JSON.parse(part.textHeadings)) {
            if (manual) {
              for (const offset of at.keys()) if (offset > from && offset < to) at.delete(offset);
              if (from === 0) segments.at(-1).title = title;
            }
            const prior = at.get(from)?.title;
            if (manual || !prior || /^Section \d+$/u.test(prior) || placeholderTitle(prior)
              || /^\d+[.)]?$/u.test(prior) && title.startsWith(prior + ' ')
              || book.format === 'pdf' && /^Page \d+$/u.test(prior)) at.set(from, { from, title });
          }
          original = [...at.values()].sort((a, b) => a.from - b.from);
        }
        const ranges = part.textRanges ? JSON.parse(part.textRanges) : null, first = ranges?.[0][0] ?? 0;
        const selected = ranges ? original.filter((marker) => ranges.some(([from, to]) => from <= marker.from && marker.from < to)) : original;
        if (ranges && selected[0]?.from !== first) {
          selected.unshift({ from: first, title: original.findLast((marker) => marker.from <= first)?.title || section.title });
        }
        for (const marker of selected) {
          const word = timed.find((word) => word.from >= marker.from);
          const time = marker.from === first ? start : start + (word?.start ?? 0) * scale;
          markers.push({ key: part.chapter, title: marker.title, from: marker.from, time });
        }
        if (!hasMarkers || !index && !markers.length) markers.push({ key: part.chapter, title: section.title, from: 0, time: start });
        await pipeline(createReadStream(decoded), createWriteStream(pcm, { flags: 'a' }));
        await rm(decoded, { force: true });
      }
      const duration = samples / 24000;
      markers.sort((a, b) => a.time - b.time || a.from - b.from);
      const chapters = markers.filter((marker, index) => !index || marker.time > markers[index - 1].time + .001);
      const metadata = [';FFMETADATA1', `title=${escapeMetadata(book.title)}`, ...chapters.flatMap((marker, index) => [
        '[CHAPTER]', 'TIMEBASE=1/1000', `START=${Math.floor(marker.time * 1000)}`,
        `END=${Math.max(Math.floor(marker.time * 1000) + 1, Math.floor((chapters[index + 1]?.time ?? duration) * 1000))}`,
        `title=${escapeMetadata(marker.title)}`,
      ])].join('\n');
      const metadataPath = join(temporary, 'chapters.ffmeta');
      await writeFile(metadataPath, metadata);
      const output = join(temporary, 'book.mp3');
      await run('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', pcm,
        '-f', 'ffmetadata', '-i', metadataPath, '-map_metadata', '1', '-map_chapters', '1',
        '-c:a', 'libmp3lame', '-b:a', '96k', '-id3v2_version', '3', output], { timeout: 1800000 });
      if (!valid()) return;
      const release = await reserveStorage(book.owner || '', (await stat(output)).size);
      try {
        if (!valid()) return;
        await rename(output, join(folder, `${job.id}.mp3`));
        db.prepare("UPDATE book_audio SET state='ready',segments=?,markers=?,duration=?,error=NULL WHERE id=?")
          .run(JSON.stringify(segments), JSON.stringify(chapters), duration, job.id);
      } finally { release(); }
      // A cleanup failure must never turn a playable new recording into a failed job.
      try { await onReady?.(book, job.id); }
      catch (error) { console.error('Could not retire the previous audiobook', error.name); }
    } finally { await rm(temporary, { recursive: true, force: true }); }
  }

  function cancel(book, id) {
    const row = id ? db.prepare('SELECT * FROM book_audio WHERE book=? AND id=?').get(book.id, id) : newest(book);
    if (!row || !active.has(row.state)) return 0;
    db.prepare("UPDATE book_audio SET state='cancelled' WHERE id=?").run(row.id);
    const shared = new Set(db.prepare("SELECT parts FROM book_audio WHERE book=? AND id!=? AND state IN ('queued','assembling')").all(book.id, row.id).flatMap((item) => JSON.parse(item.parts).map((part) => part.id)));
    for (const { id } of JSON.parse(row.parts)) if (!shared.has(id)) db.prepare("UPDATE audio SET state='cancelled' WHERE id=? AND state IN ('queued','generating','aligning')").run(id);
    return 1;
  }

  function files(bookId) {
    return db.prepare('SELECT id FROM book_audio WHERE book=?').all(bookId)
      .flatMap(({ id }) => [join(folder, `${id}.mp3`), join(folder, `book-${id}`)]);
  }

  return {
    status, queue, segment, assemble, cancel, files, pdfTiming, savePdfTiming, epubTiming, currentDigest,
    isSynced(book) {
      const ready = db.prepare("SELECT digest FROM book_audio WHERE book=? AND state='ready' AND duration>0 AND json_array_length(segments)>0").all(book.id);
      if (!ready.length) return false;
      const current = db.prepare('SELECT key,digest,markers FROM chapters WHERE book=? ORDER BY ordinal').all(book.id);
      return current.length > 0 && ready.some((row) => row.digest === digest(current));
    },
    next: () => db.prepare(`SELECT * FROM book_audio WHERE state='queued' AND kind='generated'
      AND NOT EXISTS (SELECT 1 FROM json_each(book_audio.parts) part JOIN audio a ON a.id=json_extract(part.value,'$.id')
        WHERE a.state IN ('queued','generating','aligning')) ORDER BY created,rowid LIMIT 1`).get(),
    fail(job, message) { db.prepare("UPDATE book_audio SET state='error',error=? WHERE id=? AND state!='cancelled'").run(message, job.id); },
    audioFile(book, id) { return db.prepare("SELECT id FROM book_audio WHERE book=? AND id=? AND state='ready'").get(book.id, id) ? join(folder, `${id}.mp3`) : null; },
  };
}
