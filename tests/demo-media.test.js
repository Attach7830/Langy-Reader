import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { demoSamples } from '../server/demo-samples.js';
import { sampleBook } from '../server/sample.js';
import { readEpubSections } from '../server/book-text.js';
import { demoRecording, demoTimings, demoAudioPath, demoTranslationJobs, readDemoTranslation } from '../server/demo-media.js';

test('bundled demo media matches the actual sample EPUBs and cue offsets', async t => {
  const dir = await mkdtemp(join(tmpdir(),'langy-demo-media-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for (const book of [{id:'sample',language:'es',title:'El café de la esquina'}, ...demoSamples]) {
    const path=join(dir,book.id+'.epub');
    await writeFile(path,await sampleBook(book));
    const sections=await readEpubSections({...book,format:'epub'},path);
    const [job]=demoTranslationJobs(book);
    let count=0;
    for(const {key,text,speechBlocks} of sections) {
      const pairs=job && readDemoTranslation(book,job.target,key);
      if (pairs) {
      assert.equal(pairs.text,text);
      assert.deepEqual(pairs.pairs.slice(0, 2).map(({from, to}) => text.slice(from, to)),
        speechBlocks.slice(0, 2).map(({from, to}) => text.slice(from, to)));
      if (book.id === 'demo-story-en') {
        assert.equal(pairs.pairs[2].translation, 'Un martes lluvioso, Lena encontró una nota dentro de un libro de la biblioteca.');
      }
      for(const cue of pairs.pairs) {
        assert.ok(text.slice(cue.from,cue.to).trim());
        assert.ok(!speechBlocks.some(b => b.from > cue.from && b.from < cue.to), 'one translation cannot span multiple blocks');
        assert.ok(cue.translation.trim());
        count++;
      }
      }
      const audio=demoRecording(book,key,text);
      {
        assert.equal(audio.segments.length,sections.length);
        assert.equal(audio.state,'ready');
        assert.ok(audio.duration>40);
        assert.ok(demoAudioPath(book,audio.id).endsWith('.mp3'));
        const timings=demoTimings(book,key,text,audio.id);
        assert.ok(timings.length>90);
        for(const cue of timings) {
          assert.equal(text.slice(cue.from,cue.to),cue.word);
          assert.ok(cue.start>=0 && cue.end>cue.start && cue.end<=audio.segments.find(s=>s.key===key).end-audio.segments.find(s=>s.key===key).start+.001);
        }
        assert.equal(demoTimings(book,key,text+' changed',audio.id),null);
        assert.equal(demoAudioPath({id:'private-upload'},audio.id),null);
      }
    }
    assert.equal(count,job?.total??0);
  }
  assert.deepEqual(demoTranslationJobs({id:'private-upload'}),[]);
});
