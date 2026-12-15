import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDictionaryManager } from '../server/dictionary-manager.js';

function wordnet(dir) {
  const db=new DatabaseSync(join(dir,'wordnet.sqlite'));
  db.exec('CREATE TABLE senses (id INTEGER PRIMARY KEY,pos TEXT,label TEXT,terms TEXT); CREATE TABLE lexemes (language TEXT,word TEXT,sense INTEGER); CREATE TABLE english_exceptions (word TEXT,lemma TEXT,pos TEXT);');
  db.prepare('INSERT INTO senses VALUES(1,?,?,?)').run('n','a large body of salt water','["mar","océano"]');
  db.exec("INSERT INTO lexemes VALUES('es','mar',1); CREATE TABLE padding(content BLOB); INSERT INTO padding VALUES(zeroblob(120000));");
  db.close();
}
test('global thesaurus installer validates, reloads and persists data; visitors cannot start downloads', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'dictionary-manager-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const bundled=join(dir,'bundled');await mkdir(bundled);
  let calls=0;
  const manager=openDictionaryManager(dir,{bundled,run:async(_,out)=>{calls++;wordnet(out);}});
  t.after(()=>manager.close());
  assert.equal(manager.status(true).resources.find(r=>r.id==='wordnet').state,'missing');
  await assert.rejects(manager.install('wordnet',false),/administrator/);
  await assert.rejects(manager.install('../invalid',true),/supported/);
  await manager.install('wordnet',true);
  for(let i=0;i<100&&manager.status(true).resources.find(r=>r.id==='wordnet').state==='downloading';i++)await new Promise(r=>setTimeout(r,25));
  assert.equal(calls,1);
  const installed=manager.status(true).resources.find(r=>r.id==='wordnet');
  assert.equal(installed.state,'ready');assert.equal(installed.source,'downloaded');
  assert.match(manager.lookup({word:'mar',language:'es'}).text,/océano/);
  const second=openDictionaryManager(dir,{bundled,demo:true});
  t.after(()=>second.close());assert.match(second.lookup({word:'mar',language:'es'}).text,/océano/);
  await assert.rejects(second.install('wordnet',true),/administrator/);
});

test('a corrupt refresh does not replace a working dictionary', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'dictionary-refresh-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const bundled=join(dir,'bundled');await mkdir(bundled);wordnet(bundled);
  const manager=openDictionaryManager(dir,{bundled,run:async()=>{}});
  t.after(()=>manager.close());
  await manager.install('wordnet',true);
  for(let i=0;i<100&&manager.status(true).resources.find(r=>r.id==='wordnet').state==='downloading';i++)await new Promise(r=>setTimeout(r,25));
  const row=manager.status(true).resources.find(r=>r.id==='wordnet');
  assert.equal(row.state,'failed');assert.equal(row.installed,true);assert.equal(row.source,'bundled');
  assert.match(manager.lookup({word:'mar',language:'es'}).text,/océano/);
});
test('one click queues every missing resource and preserves installed resources',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'all-dictionaries-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const bundled=join(dir,'bundled');await mkdir(bundled);wordnet(bundled);
 const calls=[];const m=openDictionaryManager(dir,{bundled,run:async(_,out,id)=>{calls.push(id);}});
 t.after(()=>m.close());await assert.rejects(m.install('missing',false),/administrator/);
 const snapshot=await m.install('missing',true);assert.deepEqual(snapshot.resources.map(r=>r.state),['downloading','queued','ready']);
 for(let i=0;i<120&&m.status(true).resources.some(r=>['queued','downloading'].includes(r.state));i++)await new Promise(r=>setTimeout(r,25));
 assert.deepEqual(calls,['wiktionary','mandarin']);assert.equal(m.status(true).resources[2].state,'ready');
});
