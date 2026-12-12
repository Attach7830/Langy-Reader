import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { dayKey, activityIn } from '../shared/profile-calendar.js';

export function reviewStats(year, languages) {
  const start = (year-1)+'-12-01', end = year+'-12-01';
  const days = new Set(), books = new Set(), months = Array(12).fill(0);
  const ranks = [];
  for (const {language,activity} of languages) {
    const totals = activityIn(activity,{start,end});
    if (!totals.days) continue;
    ranks.push({language,days:totals.days, fresh:totals.fresh, books:totals.books});
    for (const row of totals.rows) {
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
    months[Number(date.slice(5,7))%12]++;
  }
  return {year,days:days.size,books:books.size,longest,months,ranks};
}

export function openReviews(dir,{account,visitors,activity,now=Date.now,automatic=true,render, demo=false}) {
  const db = new DatabaseSync(join(dir,'year-reviews.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS calendars(owner TEXT PRIMARY KEY, zone TEXT NOT NULL, firstYear INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS reviews(owner TEXT NOT NULL, year INTEGER NOT NULL, png BLOB NOT NULL,
      PRIMARY KEY(owner,year)) STRICT, WITHOUT ROWID;`);
  const pending=new Map();
  const list=db.prepare('SELECT year FROM reviews WHERE owner=? ORDER BY year DESC');
  const zoneFor = visitor => db.prepare('SELECT zone FROM calendars WHERE owner=?').get(account(visitor).id)?.zone || 'UTC';
  function calendar(owner,zone) {
    const last=db.prepare('SELECT * FROM calendars WHERE owner=?').get(owner);
    if (typeof zone!=='string' || !zone || zone.length>80) zone=last?.zone || 'UTC';
    try { dayKey(zone); } catch { zone=last?.zone || 'UTC'; }
    const dateOf=dayKey(zone), today=dateOf(now()), year=Number(today.slice(0,4));
    const firstYear=last?.firstYear || year;
    if (last?.zone!==zone) db.prepare('INSERT INTO calendars VALUES (?,?,?) ON CONFLICT(owner) DO UPDATE SET zone=excluded.zone').run(owner,zone,firstYear);
    return {dateOf,firstYear,year,december:today.slice(5,7)==='12'};
  }
  async function archive(visitor,zone) {
    if (demo) return {years:[],featured:null};
    const owner=account(visitor).id;
    const {dateOf,firstYear,year,december}=calendar(owner,zone);
    const completed=new Set(list.all(owner).map(row=>row.year));
    let history;
    for (let y=firstYear;y<year+Number(december);y++) {
      if (completed.has(y)) continue;
      const key=owner+'/'+y;
      if (!pending.has(key)) {
        const create=async()=>{
          history ??= activity(visitor,dateOf);
          const draw=render || (await import('./year-poster.js')).yearPoster;
          const png=await draw(reviewStats(y,history));
          db.prepare('INSERT OR IGNORE INTO reviews VALUES(?,?,?)').run(owner,y,png);
        };
        pending.set(key,create().finally(()=>pending.delete(key)));
      }
      await pending.get(key);
    }
    const years=list.all(owner).map(row=>row.year);
    return {years,featured:december && years.includes(year) ? year : null};
  }
  function image(visitor,year) {
    if (demo) return;
    return db.prepare('SELECT png FROM reviews WHERE owner=? AND year=?').get(account(visitor).id,year)?.png;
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
  // The first sweep catches up after downtime. Only the small calendar index
  // is consulted for accounts that already have their complete collection.
  const timer=automatic && !demo ? setInterval(tick,15*60000).unref() : null;
  if (timer) setImmediate(tick);
  return {archive,image,tick,zoneFor,close() { clearInterval(timer); db.close(); }};
}
