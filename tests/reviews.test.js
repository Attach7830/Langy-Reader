import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp,rm } from 'node:fs/promises';
import { dayKey,periodBounds,activityIn } from '../shared/profile-calendar.js';
import { openReviews,reviewStats } from '../server/year-reviews.js';
import { yearPoster } from '../server/year-poster.js';
import { profileActivity } from '../server/profile-activity.js';
import { safeModeAllows } from '../server/safe-mode.js';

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
  assert.equal(png.readUInt32BE(16),1080); assert.equal(png.readUInt32BE(20),1728);
  assert.notDeepEqual(await yearPoster(preview),png);
  assert.notDeepEqual(await yearPoster({...stats, username:'ian'}), png);
});

test('each poster uses its own account name, including rollover and refreshed previews', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'langy-personal-year-'));
  let now=Date.parse('2026-12-12');
  const users=[{id:'1',username:'ian'},{id:'2',username:'Read'}];
  const store=openReviews(dir,{account:user=>user,visitors:()=>users,automatic:false,now:()=>now,
    activity:()=>languages,render:async stats=>Buffer.from(stats.username)});
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  await store.tick();
  const name=async user=>Buffer.from((await store.image(user,2026)).png).toString();
  assert.equal(await name(users[0]),'ian');
  assert.equal(await name(users[1]),'Read');
  users[0].username='new-name';
  assert.equal(await name(users[0]),'ian');
  await store.catalogue(users[0],'UTC',true);
  assert.equal(await name(users[0]),'new-name');
  now=Date.parse('2027-01-01');
  await store.tick();
  users[0].username='later';
  assert.equal(await name(users[0]),'new-name');
  assert.equal(await name(users[1]),'Read');
});

test('local December previews refresh only on request, then freeze after the last day and survive downtime',async t=>{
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
  const savedVersion = (await store.catalogue('a')).version;
  history[0].activity[3].books.push(7);
  assert.equal((await store.catalogue('a')).version, savedVersion);
  assert.deepEqual(await png(),[1,3,2,1],'a new book does not change the saved preview');
  assert.equal(reads,1,'opening or downloading does not query reading history');
  const updated = await store.catalogue('a',undefined,true);
  assert.ok(updated.version);
  assert.notEqual(updated.version, savedVersion);
  assert.deepEqual(await png(),[2,3,3,1],'an explicit update includes new books');
  assert.deepEqual(await png(),[2,3,3,1],'identical previews reuse the PNG');
  assert.deepEqual(store.languages('a',2026),reviewStats(2026,history,'2026-12-01').ranks);
  const {summary}=store.details('a',2026);
  assert.equal(summary.days,3);
  assert.equal(summary.longest,3);
  assert.equal(summary.books,3);
  assert.equal(summary.minutes.length,365);
  assert.equal(summary.minutes.at(-32),0.04,'two languages on November 30');
  assert.equal(summary.previewDate,'2026-12-01');
  assert.equal(store.details('b',2026),undefined);
  assert.equal(store.languages('b',2026),undefined);
  assert.deepEqual(await png('b'),[3,0,0,1],'other readers see only their own preview');
  assert.deepEqual(store.languages('b',2026),[]);
  now=Date.parse('2027-01-01T07:59:59Z');
  assert.deepEqual(await store.archive('a'),{featured:2026,years:[2026]});
  assert.equal((await store.image('a',2026)).previewDate,'2026-12-01','opening on a different day keeps the same preview');
  await store.archive('a',undefined,true);
  assert.equal((await store.image('a',2026)).previewDate,'2026-12-31');
  history[0].activity.push(row('2026-12-31'),row('2027-01-01',12));
  store.close();store=openReviews(dir,options);
  now+=1000;
  assert.deepEqual(await png(),[5,4,3,0],'direct image requests finalize the previous year');
  assert.deepEqual(await store.archive('a'),{featured:null,years:[2026]});
  const finalRows=reviewStats(2026,history).ranks;
  const finalDetails=store.details('a',2026);
  assert.equal(finalDetails.summary.previewDate,null);
  history.length=0;
  store.close();store=openReviews(dir,options);
  now=Date.parse('2028-02-05');
  await store.tick();
  assert.deepEqual((await store.archive('a')).years,[2027,2026]); assert.equal(draws,6);
  assert.deepEqual(await png(),[5,4,3,0]);
  assert.deepEqual(store.languages('a',2026),finalRows);
  assert.deepEqual(store.details('a',2026),finalDetails);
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

test('language rows combine regional variants, split tracked time and count multilingual books once overall',async()=>{
  const day=Date.parse('2026-01-01T12:00Z');
  const activity=profileActivity({byLanguage:[
    {language:'es',history:[{date:'2025-12-31',seen:20},{date:'2026-01-01',seen:27}],
      bookDays:[['2026-01-01',['bilingual']],['2026-12-31',['another']]]},
    {language:'zh',history:[{date:'2026-01-01',seen:3}],bookDays:[['2026-01-01',['bilingual']]]},
  ]},[
    {slot:day,language:'es-MX',book:'bilingual',milliseconds:60000},
    {slot:day,language:'es',book:'bilingual',milliseconds:30000},
    {slot:day,language:'zh-Hans',book:'bilingual',milliseconds:45000},
    {slot:day,language:'en',book:'native',milliseconds:70000},
    {slot:day+86400000,language:'pt-BR',book:'partial',milliseconds:12000}
  ],dayKey('UTC'),'en');
  const stats=reviewStats(2026,activity);
  assert.deepEqual(stats.ranks,[
    {language:'es',days:2,books:2,milliseconds:90000,fresh:7},
    {language:'pt',days:1,books:1,milliseconds:12000,fresh:0},
    {language:'zh',days:1,books:1,milliseconds:45000,fresh:3},
  ]);
  assert.equal(stats.days,3);
  assert.equal(stats.books,3);
  assert.equal(reviewStats(2026,activity,'2026-12-01').ranks[0].books,1);
  const png=await yearPoster(stats);
  stats.ranks[2].fresh++;
  assert.notDeepEqual(await yearPoster(stats),png,'non-leading language is printed');
  stats.ranks.push({language:'fr',days:1,books:1,milliseconds:2000,fresh:1});
  assert.ok((await yearPoster(stats)).readUInt32BE(20)>1728,'extra languages get their own space');
  assert.equal(safeModeAllows('GET','/api/proficiency/reviews/2026/languages'),true);
  assert.equal(safeModeAllows('POST','/api/proficiency/reviews/2026/languages'),false);
});

test('existing posters remain intact until an explicit preview update, including time-only changes',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'langy-language-year-'));
  const db=new DatabaseSync(join(dir,'year-reviews.sqlite'));
  db.exec(`CREATE TABLE calendars(owner TEXT PRIMARY KEY, zone TEXT NOT NULL, firstYear INTEGER NOT NULL) STRICT;
    INSERT INTO calendars VALUES ('a','UTC',2025);
    CREATE TABLE calendar_reviews(owner TEXT NOT NULL, year INTEGER NOT NULL, previewDate TEXT, fingerprint TEXT, png BLOB NOT NULL,
      PRIMARY KEY(owner,year)) STRICT, WITHOUT ROWID;
    INSERT INTO calendar_reviews VALUES ('a',2025,NULL,NULL,x'aa'), ('a',2026,'2026-12-12','old',x'bb');`);
  const history=structuredClone(languages);
  let draws=0;
  const store=openReviews(dir,{account:id=>({id}),automatic:false,now:()=>Date.parse('2026-12-12'),
    activity:()=>history,render:async()=>Buffer.from([++draws])});
  t.after(async()=>{store.close();db.close();await rm(dir,{recursive:true,force:true});});
  assert.deepEqual([...(await store.image('a',2025)).png],[170]);
  assert.equal(store.languages('a',2025),null);
  assert.deepEqual(store.details('a',2025),{languages:null,summary:null});
  assert.equal(store.details('a',2026).summary,null);
  assert.deepEqual([...(await store.image('a',2026)).png],[187]);
  assert.equal(draws,0);
  await store.archive('a',undefined,true);
  assert.equal(store.languages('a',2026)[1].milliseconds,1200);
  assert.equal(store.details('a',2026).summary.days,3);
  history[1].activity[0].ms=90000;
  await store.image('a',2026);
  assert.equal(store.languages('a',2026)[1].milliseconds,1200);
  await store.archive('a',undefined,true);
  await store.archive('a',undefined,true);
  assert.equal(store.languages('a',2026)[1].milliseconds,90000);
  assert.equal(draws,2);
});

test('the daily heatmap combines minutes across languages, keeps leap days and outlines future dates', async () => {
  const es = [{...row('2024-02-29'),ms:60000},{...row('2024-12-31'),ms:120000}];
  const pt = [{...row('2024-02-29'),ms:90000}];
  const input = [{language:'es',activity:es},{language:'pt',activity:pt}];
  const {calendar}=reviewStats(2024,input,'2024-12-13');
  assert.equal(calendar.days.length,366);
  assert.equal(calendar.days[0].weekday,0);
  assert.equal(calendar.days[59].minutes,2.5);
  assert.equal(calendar.days.at(-1).future,true);
  assert.equal(calendar.days.at(-1).minutes,0);
  const final=reviewStats(2024,input);
  assert.equal(final.calendar.days.at(-1).minutes,2);
  assert.equal(new Set(calendar.days.map(d=>d.week*7+d.weekday)).size,366);
  assert.equal(reviewStats(2012,[]).calendar.weeks,54);
  assert.equal(reviewStats(2026,[]).calendar.days.length,365);
  const png = await yearPoster(final);
  es[0].ms=30000; es[1].ms+=30000;
  assert.notDeepEqual(await yearPoster(reviewStats(2024,input)),png,'shifting minutes changes the poster even with identical annual totals');
});
