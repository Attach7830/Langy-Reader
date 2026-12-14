import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { baseLanguage, selectedLanguages } from '../shared/language.js';
import { dayKey } from '../shared/profile-calendar.js';
import { profileActivity } from './profile-activity.js';
import { proficiencyEstimate } from '../shared/proficiency.js';
import { RequestError } from './books.js';

const refreshMs = 5 * 60 * 1000;

export function openProficiency(dir, { vocabulary, readingTime, library, readerSettings, account,
  visitorForOwner, zoneFor = () => 'UTC', now = Date.now }) {
  const db = new DatabaseSync(join(dir, 'proficiency.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS inputs(owner TEXT NOT NULL,language TEXT NOT NULL,hours REAL NOT NULL,reading INTEGER NOT NULL,listening INTEGER NOT NULL,updated INTEGER NOT NULL,expires INTEGER,PRIMARY KEY(owner,language)) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS observations(owner TEXT NOT NULL,language TEXT NOT NULL,day TEXT NOT NULL,known INTEGER NOT NULL,threshold INTEGER NOT NULL,hours REAL NOT NULL,expires INTEGER,PRIMARY KEY(owner,language,day)) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS profiles(owner TEXT PRIMARY KEY,context TEXT NOT NULL,updated INTEGER NOT NULL,json TEXT NOT NULL,expires INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS pending(owner TEXT PRIMARY KEY,visitor TEXT NOT NULL,due INTEGER NOT NULL,expires INTEGER) STRICT;`);
  function context(visitor) {
    const settings = readerSettings.get(visitor), who = account(visitor);
    return { settings, who, native: baseLanguage(settings.preferences.nativeLanguage, '') };
  }
  function activity(visitor, dateOf) {
    const { native, who } = context(visitor);
    return profileActivity(vocabulary.insights(visitor,dateOf), readingTime.activity?.(who) || [], dateOf, native);
  }
  // Active readers send short time spans and vocabulary events. Coalesce them
  // across tabs/devices, including the last partial interval of a session.
  let timer;
  function schedule() {
    if (timer || !visitorForOwner) return;
    const first = db.prepare('SELECT MIN(due) AS due FROM pending').get();
    if (first.due == null) return;
    timer = setTimeout(() => {
      timer = undefined;
      const job = db.prepare('SELECT * FROM pending WHERE due<=? ORDER BY due LIMIT 1').get(now());
      if (job) {
        try {
          const visitor = visitorForOwner(job.visitor, job.expires);
          if ((job.expires == null || job.expires > now()) && account(visitor).id === job.owner) {
            summary(visitor);
          } else db.prepare('DELETE FROM pending WHERE owner=?').run(job.owner);
        } catch (error) {
          // A transient failure must leave the previous snapshot available.
          db.prepare('UPDATE pending SET due=? WHERE owner=?').run(now() + refreshMs, job.owner);
          console.warn('Reading profile refresh deferred', error.name);
        }
      }
      schedule();
    }, Math.max(0, first.due - now()));
    timer.unref();
  }
  function changed(visitor) {
    const who = account(visitor);
    const last = db.prepare('SELECT updated FROM profiles WHERE owner=?').get(who.id)?.updated;
    const time = now();
    const due = last != null && last + refreshMs > time ? last + refreshMs : time + refreshMs;
    const inserted = db.prepare('INSERT OR IGNORE INTO pending VALUES(?,?,?,?)')
      .run(who.id, visitor?.id || '', due, who.expires ?? null);
    if (inserted.changes) {
      clearTimeout(timer);
      timer = undefined;
      schedule();
    }
  }
  function invalidate(visitor) {
    db.prepare('DELETE FROM profiles WHERE owner=?').run(account(visitor).id);
  }
  function summary(visitor, zone = zoneFor(visitor)) {
    const { settings, who, native } = context(visitor);
    const time = now(), dateOf = dayKey(zone), today = dateOf(time);
    const key = JSON.stringify([1, zone, today, native, settings.preferences.readingLanguages, vocabulary.preferences?.(visitor).threshold]);
    const cached = db.prepare(`SELECT json FROM profiles WHERE owner=? AND context=? AND (expires IS NULL OR expires>?)
      AND NOT EXISTS (SELECT 1 FROM pending WHERE owner=? AND due<=?)`).get(who.id, key, time, who.id, time);
    if (cached) return JSON.parse(cached.json);
    for (const table of ['inputs', 'observations', 'profiles', 'pending']) db.prepare(`DELETE FROM ${table} WHERE expires IS NOT NULL AND expires<=?`).run(time);
    const exposure = vocabulary.insights(visitor,dateOf), active = readingTime.summary(who);
    const activity = profileActivity(exposure,readingTime.activity?.(who) || [],dateOf,native);
    const saved = new Map(db.prepare('SELECT * FROM inputs WHERE owner=?').all(who.id).map((row) => [row.language, row]));
    const snapshot = library.snapshot(visitor);
    const all = selectedLanguages([...snapshot.books.flatMap((book) => [book.language, ...(book.languages || [])]),...(settings.preferences.readingLanguages || []), ...exposure.byLanguage.map((row) => row.language), ...active.byLanguage.map((row) => row.language), ...saved.keys()]).filter((code) => code !== native);
    const visible = new Map(snapshot.books.map((book) => [book.id, book]));
    const languages = all.map((language) => {
      const terms = exposure.byLanguage.find((row) => baseLanguage(row.language, '') === language) || { unit: language === 'zh' ? 'characters' : 'lemmas', seen: 0, likelyKnown: 0, exposures: 0, trackedExposures: 0, completionExposures: 0, history: [], books: [] };
      const input = saved.get(language) || { hours: 0, reading: 0, listening: 0, updated: null };
      const trackedHours = active.byLanguage.filter((row) => baseLanguage(row.language, '') === language).reduce((sum, row) => sum + row.milliseconds / 3600000, 0);
      const books = terms.books.map((id) => visible.get(id)).filter(Boolean);
      const evidence = { trackedHours, outsideHours: input.hours, seen: terms.seen, likelyKnown: terms.likelyKnown };
      db.prepare('INSERT INTO observations VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,language,day) DO UPDATE SET known=excluded.known,threshold=excluded.threshold,hours=excluded.hours,expires=excluded.expires')
        .run(who.id, language, today, terms.likelyKnown, exposure.threshold, trackedHours + input.hours, who.expires ?? null);
      const observations = db.prepare('SELECT day AS date,known,threshold,hours FROM observations WHERE owner=? AND language=? ORDER BY day').all(who.id, language);
      const seen = terms.history.slice(); if (!seen.length || seen.at(-1).date !== today) seen.push({ date: today, seen: terms.seen });
      return { language, unit: terms.unit, seen: terms.seen, likelyKnown: terms.likelyKnown, exposures: terms.exposures, familiarEncounterPercent: terms.exposures ? (terms.familiarExposures || 0) / terms.exposures * 100 : null, trackedExposures: terms.trackedExposures, completionExposures: terms.completionExposures,
        books: terms.books.length, authors: new Set(books.map((book) => (book.author || '').trim().toLocaleLowerCase()).filter(Boolean)).size,
        trackedHours, outsideHours: input.hours, totalHours: trackedHours + input.hours, readingCheck: input.reading, listeningCheck: input.listening, updated: input.updated,
        readingEstimate: proficiencyEstimate(input.reading, evidence), listeningEstimate: proficiencyEstimate(input.listening, evidence),
        activity: activity.find(row => row.language === language)?.activity || [], history: { seen, observations } };
    });
    const result = { accountId: who.id, today, threshold: exposure.threshold, languages, updated: time };
    db.prepare('INSERT OR REPLACE INTO profiles VALUES(?,?,?,?,?)').run(who.id, key, time, JSON.stringify(result), who.expires ?? null);
    db.prepare('DELETE FROM pending WHERE owner=?').run(who.id);
    return result;
  }
  function save(body, visitor, zone = zoneFor(visitor)) {
    const { who, native } = context(visitor), language = typeof body.language === 'string' ? baseLanguage(body.language, '') : '';
    if (body.accountId !== who.id) throw new RequestError(409, 'The active account changed. Reload this page.');
    if (!language || language === native) throw new RequestError(422, 'Choose one of your target languages. L1 is excluded from proficiency estimates.');
    if (typeof body.hours !== 'number' || !Number.isFinite(body.hours) || body.hours < 0 || body.hours > 100000 || ![body.reading, body.listening].every((value) => Number.isInteger(value) && value >= 0 && value <= 4)) throw new RequestError(422, 'Enter 0–100,000 input hours and valid comprehension checks.');
    db.prepare('INSERT INTO inputs VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,language) DO UPDATE SET hours=excluded.hours,reading=excluded.reading,listening=excluded.listening,updated=excluded.updated,expires=excluded.expires')
      .run(who.id, language, body.hours, body.reading, body.listening, now(), who.expires ?? null);
    invalidate(visitor);
    return summary(visitor, zone);
  }
  schedule();
  return { summary, save, activity, changed, invalidate, close() { clearTimeout(timer); db.close(); } };
}
