import { canTranslateTo, preferredTranslation } from '../shared/translation-targets.js';
import { createHash, randomUUID } from 'node:crypto';
import { RequestError } from './books.js';
import { PROCESS_YIELD } from './process-scheduler.js';
import { baseLanguage } from '../shared/language.js';
import { spanishRegionalHints } from './reading-lexicon.js';
import { includesWord } from './epub-narration.js';

// Present old OCR fragments together without rewriting stored translations.
function joinSavedDialogue(section, pairs) {
  if (!section.sentenceText || section.sentenceText === section.text) return pairs;
  const joined = [];
  for (const pair of pairs) {
    const last = joined.at(-1);
    if (last && last.to < pair.from && section.text.slice(last.to, pair.from).includes('\n')
      && /^[ \t]+$/u.test(section.sentenceText.slice(last.to, pair.from))
      && includesWord(section.ranges, { from: last.from, to: pair.to })) {
      last.to = pair.to;
      last.translation += ' ' + pair.translation;
    } else joined.push({ ...pair });
  }
  return joined;
}

// Use original UTF-16 offsets so bookmarks, audio, vocabulary and the source
// edition all continue to refer to exactly the same text.
export function sentences(section, language) {
  const segmenter = new Intl.Segmenter(language, { granularity: 'sentence' });
  const { text } = section;
  const starts = [0, ...(section.blocks || []).map(b => b.from).filter(n => n > 0 && n < text.length), text.length];
  const result = [];
  for (let i = 1; i < starts.length; i++) {
    const start = starts[i-1];
    for (const { segment, index } of segmenter.segment(text.slice(start, starts[i]))) {
      const value = segment.trim();
      if (!/[\p{L}\p{N}]/u.test(value)) continue;
      const from = start + index + segment.indexOf(value);
      const source = section.languages?.find(run => run.from <= from && run.to > from)?.language || language;
      result.push({ from, to: from + value.length, source });
    }
  }
  return result;
}

// A short sentence can omit its subject and refer back several sentences.
// Keep neighbouring prose separate from the single span that owns the cue.
export function spanishContext(text, plan, index, target) {
  function nearby(direction, count, limit) {
    const parts = [];
    for (let n = 1; n <= count && limit > 0; n++) {
      const part = plan[index + n * direction];
      if (!part || baseLanguage(part.source) !== 'es') break;
      const span = text.slice(part.from, part.to);
      if (!/\p{L}/u.test(span)) break;
      const fragment = direction < 0 ? span.slice(-limit) : span.slice(0, limit);
      parts.push(fragment.toWellFormed());
      limit -= fragment.length + 1; // Account for the joining space.
    }
    return (direction < 0 ? parts.reverse() : parts).join(' ');
  }
  const before = nearby(-1, 4, 480), after = nearby(1, 1, 180);
  const { from, to } = plan[index];
  const senses = spanishRegionalHints([text.slice(from, to), before, after].join(' '), target);
  return { before, after, possibleMexicanSenses: senses };
}

// A separate translated EPUB does not carry sentence IDs. Reuse only
// paragraphs that still have a one-to-one sentence structure. A merged or
// split sentence must never shift the alignment of later paragraphs.
export function alignedTranslations(source, plan, copy, target) {
  const groups = (blocks, parts) => {
    const rows = Array.from({length: blocks?.length || 1}, () => []);
    let index = 0;
    for (const part of parts) {
      while (blocks?.[index+1]?.from <= part.from) index++;
      rows[index].push(part);
    }
    return rows;
  };
  // PDF pages can have explicit line breaks instead of EPUB speech blocks.
  const blocks = source.blocks?.length ? source.blocks
    : Array.from(source.text.matchAll(/[^\r\n]+/gu)).filter(line => line[0].trim()).map(line => ({ from:line.index }));
  const originals = groups(blocks, plan);
  const translated = groups(copy.speechBlocks, sentences({text:copy.text, blocks:copy.speechBlocks}, target));
  const matches = new Map();
  if (originals.length !== translated.length) return matches;
  for (const [index, row] of originals.entries()) {
    const other = translated[index];
    if (row.length !== other.length) continue;
    for (const [i, part] of row.entries()) {
      const {from,to} = other[i];
      matches.set(part.from, copy.text.slice(from,to));
    }
  }
  return matches;
}

export function sentenceTranslations({ db, library, learning, accounts, scheduler, allowed, connection, translate, chunks, existingCopy }) {
  db.exec(`CREATE TABLE IF NOT EXISTS sentence_jobs(
    id TEXT PRIMARY KEY, book TEXT NOT NULL, owner TEXT NOT NULL, target TEXT NOT NULL,
    created INTEGER NOT NULL, state TEXT NOT NULL, signature TEXT, complete INTEGER DEFAULT 0, total INTEGER DEFAULT 0,
    error TEXT, UNIQUE(book,target)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sentence_parts(
    job TEXT REFERENCES sentence_jobs(id) ON DELETE CASCADE, section TEXT, digest TEXT,
    start INTEGER, end INTEGER, translation TEXT, PRIMARY KEY(job,section,start)
  ) STRICT;
  UPDATE sentence_jobs SET state='queued' WHERE state='running'`);
  const running = new Map();
  const lookup = db.prepare('SELECT * FROM sentence_jobs WHERE book=? AND target=?');
  const saved = db.prepare('SELECT id,state,target,complete,total,error FROM sentence_jobs WHERE book=? AND owner=? ORDER BY created DESC,rowid DESC');
  // Explicit book translations work even when the reader has no global L1.
  const forBook = book => {
    if (book.l1Folder || book.canEdit === false) return [];
    const jobs = saved.all(book.id, book.owner);
    const revision = jobs.length && learning.translationRevision?.(book);
    return revision ? jobs.map(job => ({ ...job, selectionRevision: revision })) : jobs;
  };
  const current = (book, native) => preferredTranslation(forBook(book), native);
  const status = (book, target) => {
    if (!target || book.l1Folder || book.canEdit === false) return null;
    const job = lookup.get(book.id, target);
    if (!job || job.owner !== book.owner) return null;
    const { id, state, complete, total, error } = job;
    return { id, state, target, complete, total, error };
  };
  const commit = db.prepare('INSERT OR REPLACE INTO sentence_parts VALUES(?,?,?,?,?,?)');
  const stored = db.prepare('SELECT start FROM sentence_parts WHERE job=? AND section=? AND digest=?');
  const advance = db.prepare('UPDATE sentence_jobs SET complete=? WHERE id=?');
  function start(job) {
    const valid = () => db.prepare("SELECT 1 FROM sentence_jobs WHERE id=? AND state='queued'").get(job.id);
    void scheduler.run('translation:' + job.id, () => run(job), { created: job.created, valid })
      .catch(() => db.prepare("UPDATE sentence_jobs SET state='error',error='Translation worker stopped.' WHERE id=?").run(job.id));
  }
  async function run({ id, owner, book, target }) {
    const controller = new AbortController();
    running.set(id, controller);
    let revision;
    const check = () => {
      controller.signal.throwIfAborted();
      if (!allowed(owner)) throw new RequestError(403, 'Book translation is disabled for this account.');
      // A selection saved during a model call replaces the remaining work
      // before we send another sentence or commit the old reply.
      if (revision !== undefined && revision !== learning.translationRevision({ id: book })) throw PROCESS_YIELD;
    };
    try {
      check();
      const source = library.getBook(book, accounts.visitorForOwner(owner));
      if (source.canEdit === false || source.l1Folder || source.owner !== owner) throw new RequestError(403, 'Sentence translations are unavailable for this book.');
      if (!canTranslateTo(source, target))
        throw new RequestError(422, 'This book is already in your native language.');
      db.prepare("UPDATE sentence_jobs SET state='running' WHERE id=?").run(id);
      const sections = await learning.sentenceSections(source);
      revision = learning.translationRevision?.(source);
      check();
      const config = connection();
      const baseSignature = createHash('sha256').update(JSON.stringify([source.language, target, config.baseUrl, config.model,
        sections.map(s => [s.key, s.sentenceDigest ?? s.digest, s.languages, s.blocks])])).digest('hex');
      const plan = sections.map(section => sentences(section, source.language));
      const spanish = baseLanguage(target) !== 'es' && plan.some(list => list.some(part => baseLanguage(part.source) === 'es'));
      const signature = spanish ? 'es-context-1:' + baseSignature : baseSignature;
      const previous = lookup.get(book, target);
      let completed = previous.complete;
      if (previous.signature !== signature) {
        // On the first refresh of an older Spanish job, keep good pairs and
        // replace only recognised regional passages, after a successful reply.
        if (previous.signature !== baseSignature) db.prepare('DELETE FROM sentence_parts WHERE job=?').run(id);
        completed = 0;
      }
      const total = plan.reduce((sum, list) => sum + list.length, 0);
      if (!total) throw new RequestError(422, 'No selectable sentences found. Run OCR first, then retry.');
      db.prepare('UPDATE sentence_jobs SET signature=?,total=?,complete=? WHERE id=?').run(signature,total,completed,id);
      const copies = completed < total && await existingCopy(source, target, sections);
      check();
      let ordinal = 0, savedKey, savedStarts;
      for (const [index, section] of sections.entries()) {
        if (ordinal + plan[index].length <= completed) { ordinal += plan[index].length; continue; }
        const reuse = copies?.[index] && alignedTranslations(section, plan[index], copies[index], target);
        if (savedKey !== section.key) {
          savedKey = section.key;
          savedStarts = new Set(stored.all(id, section.key, section.digest).map(row => row.start));
        }
        for (const [position, part] of plan[index].entries()) {
          if (++ordinal <= completed) continue;
          check();
          if (scheduler.shouldYield()) throw PROCESS_YIELD;
          const original = section.text.slice(part.from, part.to);
          // Preserve checkpoint ordinals from older jobs without asking
          // the model to translate a chapter number such as "1".
          if (!/\p{L}/u.test(original)) { advance.run(ordinal,id); continue; }
          const from = section.sourceOffset?.(part.from) ?? part.from;
          const to = section.sourceOffset?.(part.to, true) ?? part.to;
          const contextual = spanish && baseLanguage(part.source) === 'es';
          const regional = contextual && spanishRegionalHints(original).length > 0;
          if (savedStarts.has(from) && !regional) continue;
          const output = [];
          if (baseLanguage(part.source) === baseLanguage(target)) output.push(original);
          else if (!regional && reuse?.has(part.from)) output.push(reuse.get(part.from));
          else {
            const context = contextual ? spanishContext(section.text, plan[index], position, target) : undefined;
            for (const chunk of chunks(original, part.source)) {
              output.push(await translate(config, part.source, target, chunk, controller.signal, context));
              check();
            }
          }
          db.exec('BEGIN IMMEDIATE');
          try {
            commit.run(id, section.key, section.digest, from, to, output.join(' '));
            advance.run(ordinal,id); db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); throw error; }
        }
      }
      db.prepare("UPDATE sentence_jobs SET state='ready',complete=total WHERE id=?").run(id);
      scheduler.finished?.('Translate sentences', book, { language: target });
    } catch (error) {
      if (error === PROCESS_YIELD) {
        db.prepare("UPDATE sentence_jobs SET state='queued' WHERE id=?").run(id);
        return PROCESS_YIELD;
      }
      db.prepare("UPDATE sentence_jobs SET state='error',error=? WHERE id=?").run(error instanceof RequestError ? error.message :
        'Sentence translation stopped. Check the connection and retry.', id);
    } finally { running.delete(id); }
  }
  function queue(book, target) {
    if (!allowed(book.owner) || book.canEdit === false || book.l1Folder) throw new RequestError(403, 'Sentence translations are disabled for this account or folder.');
    if (typeof target !== 'string' || !baseLanguage(target, '') || target.length > 64) throw new RequestError(422, 'Set your native language in Settings → Language first.');
    const old = lookup.get(book.id,target);
    if (old && ['queued','running'].includes(old.state)) return status(book,target);
    db.prepare(`INSERT INTO sentence_jobs(id,book,owner,target,created,state) VALUES(?,?,?,?,?,'queued')
      ON CONFLICT(book,target) DO UPDATE SET created=excluded.created,state='queued',error=NULL`)
      .run(randomUUID(), book.id, book.owner, target, Date.now());
    start(lookup.get(book.id,target));
    return status(book,target);
  }
  function read(book, target, key) {
    const job = status(book,target);
    if (!job || !key) return { job };
    const section = learning.sentenceSection(book,key);
    if (!section) return { job, pairs: [] };
    const pairs = db.prepare('SELECT start AS "from",end AS "to",translation FROM sentence_parts WHERE job=? AND section=? AND digest=? ORDER BY start')
      .all(job.id,key,section.digest);
    // Ignore old model replies to number-only headings without dropping
    // the reader's already translated prose or restarting the job.
    const visible = pairs.filter(pair => includesWord(section.ranges, pair)
      && /\p{L}/u.test(section.text.slice(pair.from,pair.to)));
    return { job, text: section.text, pairs: joinSavedDialogue(section, visible) };
  }
  function cancel(book,id) {
    const job = db.prepare("SELECT id FROM sentence_jobs WHERE id=? AND book=? AND state IN ('running','queued')").get(id,book.id);
    if (!job) return false;
    running.get(id)?.abort();
    db.prepare('DELETE FROM sentence_jobs WHERE id=?').run(id);
    scheduler.wake(true);
    return true;
  }
  function forget(book) {
    for (const { id } of db.prepare('SELECT id FROM sentence_jobs WHERE book=?').all(book)) running.get(id)?.abort();
    db.prepare('DELETE FROM sentence_jobs WHERE book=?').run(book);
  }
  for (const job of db.prepare("SELECT * FROM sentence_jobs WHERE state='queued'").all()) start(job);
  function abort() { for (const controller of running.values()) controller.abort(); }
  return { status, current, forBook, queue, read, cancel, forget, abort, list: () => db.prepare("SELECT *,1 AS sentences FROM sentence_jobs WHERE state!='ready'").all() };
}
