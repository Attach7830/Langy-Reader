import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp,rm } from 'node:fs/promises';
import { dayKey,periodBounds,activityIn } from '../shared/profile-calendar.js';
import { openReviews,reviewStats } from '../server/year-reviews.js';
import { yearPoster } from '../server/year-poster.js';

const row=(date,book=0)=>({date,books:[book],fresh:1,ms:1200});
const languages=[{language:'es',activity:[row('2025-11-30'),row('2025-12-01'),row('2026-11-29'),row('2026-11-30'),row('2026-12-01')]},
  {language:'pt',activity:[row('2026-11-30',1)]}];

test('calendar ranges use inclusive days, calendar months, Monday weeks and leap days',()=>{
  assert.equal(dayKey('America/Los_Angeles')(Date.parse('2026-12-01T07:59:59Z')),'2026-11-30');
  assert.deepEqual(periodBounds('week','2026-01-01'),{start:'2025-12-29',end:'2026-01-05'});
  assert.deepEqual(periodBounds('month','2024-03-31',-1),{start:'2024-02-01',end:'2024-03-01'});
  assert.deepEqual(periodBounds('day','2024-02-29'),{start:'2024-02-29',end:'2024-03-01'});
  const totals=activityIn(languages[0].activity,periodBounds('year','2026-03-01'));
  assert.equal(totals.days,3); assert.equal(totals.books,1); assert.equal(totals.fresh,3); assert.equal(totals.milliseconds,3600);
});

test('annual PNG covers January through December and deduplicates dates and books',async()=>{
  const activity=[row('2025-12-31',4),row('2026-01-01'),row('2026-11-30'),
    row('2026-12-01'),row('2026-12-02'),row('2026-12-31'),row('2027-01-01',5)];
  const input=[{language:'es',activity},languages[1]];
  const stats=reviewStats(2026,input);
  assert.equal(stats.previewDate,null);
  assert.equal(stats.books,2); assert.equal(stats.days,5); assert.equal(stats.longest,3);
  assert.equal(stats.ranks[0].fresh,5);
  assert.deepEqual(stats.months,[1,0,0,0,0,0,0,0,0,0,1,3]);
  const preview=reviewStats(2026,input,'2026-12-01');
  assert.equal(preview.days,3); assert.equal(preview.months[11],1);
  assert.equal(preview.longest,2);
  const png=await yearPoster(stats);
  assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16),1080); assert.equal(png.readUInt32BE(20),1440);
  assert.notDeepEqual(await yearPoster(preview),png);
});

test('local December previews refresh on access, then freeze after the last day and survive downtime',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'langy-year-'));
  let now=Date.parse('2026-12-01T07:59:59Z'), draws=0, reads=0;
  const history=structuredClone(languages);
  const options={account:id=>({id}),visitors:()=>['a'],automatic:false,now:()=>now,
    activity:id=>{reads++; return id==='a' ? history : [];},
    render:async stats=>Buffer.from([++draws,stats.days,stats.books,Number(Boolean(stats.previewDate))])};
  let store=openReviews(dir,options);
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  const png=async (id='a')=>[...(await store.image(id,2026)).png];
  assert.deepEqual(await store.archive('a','America/Los_Angeles'),{featured:null,years:[]});
  assert.equal(await store.image('a',2026),undefined);
  now+=1000;
  await Promise.all([store.tick(),store.archive('a')]);
  assert.equal(draws,1);
  await store.tick();
  assert.equal(reads,1,'periodic sweeps reuse the daily preview');
  assert.deepEqual(await png(),[1,3,2,1]);
  history[0].activity[3].books.push(7);
  assert.deepEqual(await png(),[2,3,3,1],'same-day changes are visible');
  assert.deepEqual(await png(),[2,3,3,1],'identical previews reuse the PNG');
  assert.deepEqual(await png('b'),[3,0,0,1],'other readers see only their own preview');
  now=Date.parse('2027-01-01T07:59:59Z');
  assert.deepEqual(await store.archive('a'),{featured:2026,years:[2026]});
  assert.equal((await store.image('a',2026)).previewDate,'2026-12-31');
  history[0].activity.push(row('2026-12-31'),row('2027-01-01',12));
  store.close();store=openReviews(dir,options);
  now+=1000;
  assert.deepEqual(await png(),[5,4,3,0],'direct image requests finalize the previous year');
  assert.deepEqual(await store.archive('a'),{featured:null,years:[2026]});
  history.length=0;
  now=Date.parse('2028-02-05');
  await store.tick();
  assert.deepEqual((await store.archive('a')).years,[2027,2026]); assert.equal(draws,6);
  assert.deepEqual(await png(),[5,4,3,0]);
});

test('upgrading replaces the old December snapshot in the UI without destroying the original',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'langy-upgrade-'));
  const db=new DatabaseSync(join(dir,'year-reviews.sqlite'));
  db.exec(`CREATE TABLE calendars(owner TEXT PRIMARY KEY, zone TEXT NOT NULL, firstYear INTEGER NOT NULL) STRICT;
    INSERT INTO calendars VALUES ('a','UTC',2026);
    CREATE TABLE reviews(owner TEXT NOT NULL, year INTEGER NOT NULL, png BLOB NOT NULL,
      PRIMARY KEY(owner,year)) STRICT, WITHOUT ROWID;
    INSERT INTO reviews VALUES ('a',2026,x'ff');`);
  const store=openReviews(dir,{account:id=>({id}),automatic:false,now:()=>Date.parse('2026-12-12'),
    activity:()=>languages,render:async stats=>Buffer.from([stats.months[11]])});
  t.after(async()=>{store.close();db.close();await rm(dir,{recursive:true,force:true});});
  assert.deepEqual(await store.archive('a'),{featured:2026,years:[2026]});
  const preview=await store.image('a',2026);
  assert.equal(preview.previewDate,'2026-12-12');
  assert.deepEqual([...preview.png],[1]);
  assert.equal(db.prepare('SELECT png FROM reviews').get().png[0],255);
});
