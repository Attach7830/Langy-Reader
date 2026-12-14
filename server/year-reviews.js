import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { dayKey, activityIn, periodBounds } from '../shared/profile-calendar.js';
import { readingCalendar } from '../shared/reading-calendar.js';

export function reviewStats(year, languages, previewDate = null) {
  const start = year+'-01-01';
  const end = previewDate ? periodBounds('day',previewDate).end : (year+1)+'-01-01';
  const days = new Set(), books = new Set(), months = Array(12).fill(0);
  const ranks = [], activityRows = [];
  for (const {language,activity} of languages) {
    const totals = activityIn(activity,{start,end});
    if (!totals.days) continue;
    ranks.push({language, days:totals.days, books:totals.books, milliseconds:totals.milliseconds, fresh:totals.fresh});
    for (const row of totals.rows) {
      activityRows.push(row);
      days.add(row.date);
      for (const book of row.books) books.add(book);
    }
  }
  ranks.sort((a,b)=> b.days-a.days || b.books-a.books || a.language.localeCompare(b.language));
  let previous, streak=0, longest=0;
  for (const date of [...days].sort()) {
    const time=Date.parse(date);
    streak = time-previous===86400000 ? streak+1 : 1;
    previous=time;
    longest=Math.max(longest,streak);
    months[Number(date.slice(5,7))-1]++;
  }
  const calendar = readingCalendar(year, activityRows, previewDate);
  return {year,previewDate,days:days.size,books:books.size,longest,months,ranks,calendar};
}

export function openReviews(dir,{account,visitors,activity,now=Date.now,automatic=true,render, demo=false}) {
  const db = new DatabaseSync(join(dir,'year-reviews.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS calendars(owner TEXT PRIMARY KEY, zone TEXT NOT NULL, firstYear INTEGER NOT NULL) STRICT;`);
  // Existing releases stored December-to-November posters. Keep those originals
  // intact and build calendar-year editions from the account's dated activity.
  db.exec(`CREATE TABLE IF NOT EXISTS calendar_reviews(
    owner TEXT NOT NULL, year INTEGER NOT NULL, previewDate TEXT, fingerprint TEXT, png BLOB NOT NULL,
    PRIMARY KEY(owner,year)) STRICT, WITHOUT ROWID;`);
  // Keep the accessible text and image in the same snapshot. Old final PNGs
  // have no saved rows and must not be reconstructed from today's library.
  if (!db.prepare('PRAGMA table_info(calendar_reviews)').all().some(column=>column.name==='languages'))
    db.exec('ALTER TABLE calendar_reviews ADD COLUMN languages TEXT');
  if (!db.prepare('PRAGMA table_info(calendar_reviews)').all().some(column=>column.name==='summary'))
    db.exec('ALTER TABLE calendar_reviews ADD COLUMN summary TEXT');
  const pending=new Map();
  const list=db.prepare('SELECT year,previewDate,fingerprint FROM calendar_reviews WHERE owner=? ORDER BY year DESC');
  const save=db.prepare(`INSERT INTO calendar_reviews(owner,year,previewDate,fingerprint,png,languages,summary) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(owner,year) DO UPDATE SET previewDate=excluded.previewDate, fingerprint=excluded.fingerprint, png=excluded.png,
      languages=excluded.languages, summary=excluded.summary
    WHERE calendar_reviews.previewDate IS NOT NULL`);
  const read=db.prepare('SELECT png,previewDate FROM calendar_reviews WHERE owner=? AND year=?');
  const readDetails=db.prepare('SELECT languages,summary FROM calendar_reviews WHERE owner=? AND year=?');
  function details(visitor,year) {
    if (demo) return;
    const row=readDetails.get(account(visitor).id,year);
    if (row) return {languages:JSON.parse(row.languages),summary:JSON.parse(row.summary)};
  }
  const languages=(visitor,year)=>details(visitor,year)?.languages;
  const zoneFor = visitor => db.prepare('SELECT zone FROM calendars WHERE owner=?').get(account(visitor).id)?.zone || 'UTC';
  function calendar(owner,zone) {
    const last=db.prepare('SELECT * FROM calendars WHERE owner=?').get(owner);
    if (typeof zone!=='string' || !zone || zone.length>80) zone=last?.zone || 'UTC';
    try { dayKey(zone); } catch { zone=last?.zone || 'UTC'; }
    const dateOf=dayKey(zone), today=dateOf(now()), year=Number(today.slice(0,4));
    const firstYear=last?.firstYear || year;
    if (last?.zone!==zone) db.prepare('INSERT INTO calendars VALUES (?,?,?) ON CONFLICT(owner) DO UPDATE SET zone=excluded.zone').run(owner,zone,firstYear);
    return {dateOf,firstYear,year,today,december:today.slice(5,7)==='12'};
  }
  async function archive(visitor,zone,updatePreview=false) {
    if (demo) return {years:[],featured:null};
    const owner=account(visitor).id;
    const {dateOf,firstYear,year,today,december}=calendar(owner,zone);
    const saved=new Map(list.all(owner).map(row=>[row.year,row]));
    const years=[];
    let history;
    for (let y=firstYear;y<year+Number(december);y++) {
      years.unshift(y);
      const existing=saved.get(y);
      // A null preview date means all of December 31 has elapsed. Never
      // recalculate that edition, even after a book or its progress is deleted.
      if (existing?.previewDate===null) continue;
      const previewDate=y===year ? today : null;
      // The saved December edition changes only on explicit request or rollover.
      if (existing && previewDate && !updatePreview) continue;
      const key=owner+'/'+y+'/'+(previewDate || 'final');
      if (!pending.has(key)) {
        const create=async()=>{
          history ??= activity(visitor,dateOf);
          const stats={...reviewStats(y,history,previewDate),username:visitor?.username || ''};
          const fingerprint=previewDate ? createHash('sha256').update('reading-year-v3:').update(JSON.stringify(stats)).digest('hex') : null;
          if (previewDate && existing?.fingerprint===fingerprint) return;
          const draw=render || (await import('./year-poster.js')).yearPoster;
          const png=await draw(stats);
          // Freeze just the aggregates in the poster. Per-language counts overlap,
          // so adding those rows later would count some books and dates twice.
          const { days,books,longest,months,calendar }=stats;
          const summary={days,books,longest,months,previewDate,minutes:calendar.days.map(day=>day.minutes)};
          save.run(owner,y,previewDate,fingerprint,png,JSON.stringify(stats.ranks),JSON.stringify(summary));
        };
        pending.set(key,create().finally(()=>pending.delete(key)));
      }
      await pending.get(key);
    }
    return {years,featured:december ? year : null};
  }
  async function image(visitor,year) {
    if (demo) return;
    // Catch a missed January rollover without refreshing a saved preview.
    const {years}=await archive(visitor);
    if (!years.includes(year)) return;
    return read.get(account(visitor).id,year);
  }
  let running=false;
  async function tick() {
    if (running || demo) return;
    running=true;
    try {
      for (const user of visitors()) {
        try { await archive(user); }
        catch (error) { console.error('Could not prepare annual reading review',error.message); }
        await new Promise(resolve=>setImmediate(resolve));
      }
    } finally { running=false; }
  }
  // Catch up after downtime, including a missed January 1 rollover.
  const timer=automatic && !demo ? setInterval(tick,15*60000).unref() : null;
  if (timer) setImmediate(tick);
  // A stable version lets the browser reuse the image until this account
  // explicitly updates the snapshot or the calendar rolls over.
  async function catalogue(visitor, zone, updatePreview = false) {
    const result = await archive(visitor, zone, updatePreview);
    if (!result.featured) return result;
    const saved = list.all(account(visitor).id).find(row => row.year === result.featured);
    return { ...result, version: saved?.fingerprint || 'preview' };
  }
  return {archive,catalogue,image,languages,details,tick,zoneFor,close() { clearInterval(timer); db.close(); }};
}
