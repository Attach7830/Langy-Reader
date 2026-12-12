import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { RequestError } from './books.js';

// Approvals belong to one immutable queue item, never a title or a whole account.
// The scheduler only runs one worker at a time. Check again between passages.
export function openUsagePolicy(dir, policyForOwner, now = Date.now) {
  const db = new DatabaseSync(join(dir, 'usage.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS grants(owner TEXT, job TEXT, PRIMARY KEY(owner,job)) STRICT;
    CREATE TABLE IF NOT EXISTS usage(owner TEXT, day TEXT, downloads INTEGER, audioMs INTEGER,
      PRIMARY KEY(owner,day)) STRICT;
    CREATE TABLE IF NOT EXISTS charged(owner TEXT, job TEXT, day TEXT, PRIMARY KEY(owner,job,day)) STRICT;`);
  const day = () => new Date(now()).toISOString().slice(0,10);
  const counters = (owner, date = day()) => db.prepare('SELECT downloads,audioMs FROM usage WHERE owner=? AND day=?').get(owner,date)
    || { downloads:0, audioMs:0 };
  const blocked = new Map();
  const key = (owner,id) => owner + '/' + id;
  function wait(owner, id, shared = true) {
    const policy = policyForOwner(owner);
    if (!policy.active || policy.safeMode) return 'Account is inactive or in Safe mode';
    if (policy.role === 'admin' || !shared) return '';
    if (policy.accessLevel === 'guest' && !db.prepare('SELECT 1 FROM grants WHERE owner=? AND job=?').get(owner,id)) return 'Awaiting administrator approval';
    if (policy.accessLevel !== 'priority') return '';
    const date = day(), used = counters(owner,date);
    if (id.startsWith('archive:')) {
      if (used.downloads >= policy.dailyDownloads && !db.prepare('SELECT 1 FROM charged WHERE owner=? AND job=? AND day=?').get(owner,id,date))
        return 'Daily download limit reached · resets at midnight UTC';
    } else {
      const stop = blocked.get(key(owner,id));
      if (used.audioMs >= policy.dailyAudioMs || stop?.day === date && stop.limit === policy.dailyAudioMs)
        return 'Daily audio limit reached · resets at midnight UTC';
    }
    return '';
  }
  function approve(owner,id) {
    if (wait(owner,id) !== 'Awaiting administrator approval') throw new RequestError(409,'This request is no longer awaiting approval.');
    db.prepare('INSERT OR IGNORE INTO grants VALUES(?,?)').run(owner,id);
  }
  function add(owner,date,downloads,ms) {
    db.prepare(`INSERT INTO usage VALUES(?,?,?,?) ON CONFLICT(owner,day) DO UPDATE SET
      downloads=downloads+excluded.downloads,audioMs=audioMs+excluded.audioMs`).run(owner,date,downloads,ms);
  }
  function chargeDownload(owner,id) {
    const reason=wait(owner,id);
    if (reason) throw new RequestError(403,reason);
    if (policyForOwner(owner).accessLevel !== 'priority') return;
    const date=day();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (db.prepare('INSERT OR IGNORE INTO charged VALUES(?,?,?)').run(owner,id,date).changes) add(owner,date,1,0);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function chargeAudio(owner,id,seconds) {
    if (wait(owner,id)) return false;
    const policy = policyForOwner(owner);
    if (policy.accessLevel !== 'priority') return true;
    const ms = Math.ceil(seconds*1000), date = day();
    if (ms > policy.dailyAudioMs) throw new RequestError(422,'One passage exceeds your daily audio limit. Ask the administrator to increase it.');
    if (counters(owner,date).audioMs + ms > policy.dailyAudioMs) {
      blocked.set(key(owner,id), {day:date,limit:policy.dailyAudioMs});
      return false;
    }
    blocked.delete(key(owner,id));
    add(owner,date,0,ms);
    return true;
  }
  return { wait, approve, counters, chargeDownload, chargeAudio, close:()=>db.close() };
}
