import test from 'node:test';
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

test('review deduplicates books and dates, counts streaks and encodes a real PNG',async()=>{
  const stats=reviewStats(2026,languages);
  assert.equal(stats.books,2); assert.equal(stats.days,3); assert.equal(stats.longest,2);
  assert.equal(stats.ranks[0].fresh,3); assert.equal(stats.months[0],1); assert.equal(stats.months[11],2);
  const png=await yearPoster(stats);
  assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16),1080); assert.equal(png.readUInt32BE(20),1440);
});

test('reviews run in December, archive unchanged per account in January, recover downtime',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'langy-year-'));
  let now=Date.parse('2026-12-01T07:59:00Z'), draws=0;
  const options={account:id=>({id}),visitors:()=>['a'],automatic:false,now:()=>now,
    activity:()=>languages,render:async stats=>Buffer.from([++draws,stats.days])};
  let store=openReviews(dir,options);
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  assert.equal((await store.archive('a','America/Los_Angeles')).featured,null);
  now+=60000;
  await Promise.all([store.tick(),store.archive('a')]);
  assert.equal(draws,1); assert.deepEqual([...store.image('a',2026)],[1,3]); assert.equal(store.image('b',2026),undefined);
  now=Date.parse('2027-01-01T07:59:59Z');
  assert.deepEqual(await store.archive('a'),{featured:2026,years:[2026]});
  store.close();store=openReviews(dir,options);
  now+=1000;
  assert.deepEqual(await store.archive('a'),{featured:null,years:[2026]});
  now=Date.parse('2028-02-05');
  await store.tick();
  assert.deepEqual((await store.archive('a')).years,[2027,2026]); assert.equal(draws,2);
  assert.deepEqual([...store.image('a',2026)],[1,3]);
});
