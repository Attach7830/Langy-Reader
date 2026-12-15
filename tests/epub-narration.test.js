import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { openLibrary } from '../server/books.js';
import { openLearning } from '../server/learning.js';
import { sentences } from '../server/sentence-translations.js';
import { openProcessScheduler } from '../server/process-scheduler.js';
import { textWords } from '../shared/reading-text.js';
import { pdfEpub } from '../src/pdf-epub.js';
import { chapterHeadingCandidates, spokenHeadings } from '../shared/epub-headings.js';

test('chapter detection uses whole blocks, excludes prose and respects passage exclusions and cleanup', () => {
  const lines = ['Chapter 1', 'Read chapter 3 for details.', 'Capítulo IV — Las olas', 'Capítulo 2 trata de lecturas.',
    'CAPÍTULO PRIMEIRO', '第十二章 冬天', 'A title without numbers', '2014', 'Epilogue'];
  let text = '';
  const blocks = lines.map((line, index) => {
    const from = text.length;
    text += line + ' ';
    return { from, to: from + line.length, kind: index === 6 ? 'heading' : 'paragraph' };
  });
  const candidates = chapterHeadingCandidates(text, blocks);
  assert.deepEqual(candidates.map(({ from, to }) => text.slice(from, to)), [0, 2, 4, 5, 6, 8].map(i => lines[i]));
  const selected = spokenHeadings(candidates, text, [[blocks[4].from, blocks[4].to]], ['numerals'], from => from !== blocks[2].from);
  assert.deepEqual(selected.map(h => h.title), ['Chapter', lines[5], lines[6], lines[8]]);
});

async function until(check) {
  for (let attempt = 0; attempt < 600; attempt++) {
    const value = check();
    if (value) return value;
    await delay(50);
  }
  throw new Error('Audiobook preparation did not finish.');
}

test('EPUB selection controls audio, counts and vocabulary using original reading offsets', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-epub-narration-'));
  const library = await openLibrary(dir), scheduler = openProcessScheduler(dir);
  const mixedText = 'A2B Pīnyīn cafe\u0301（你好①２٣Ⅳ，朋友！）★';
  const passages = ['Chapter One\n\nForeword to skip.\n\nCapítulo IV\n\nThe second half.', 'Skip opening. Keep this sentence. Ignore this aside. Keep the ending.',
    'Skip the entire interlude.', 'Last words here. Skip closing.', mixedText];
  const bytes = Buffer.from(await pdfEpub({ id: 'book', title: 'EPUB narration', language: 'en' }, {
    pages: passages.map((text, index) => ({ number: index + 1, title: `Section ${index + 1}`, text })),
  }));
  const path = join(library.uploads, 'source.epub');
  await writeFile(path, bytes);
  const book = await library.importBook('book', { path, size: bytes.length, originalname: 'source.epub' }, { title: 'EPUB narration', language: 'en' });
  const wave = join(dir, 'sample.wav'), spoken = [], aligned = [], analyzedText = [];
  await promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i',
    'sine=frequency=440:duration=1', '-ar', '24000', wave]);
  const sample = await readFile(wave);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    switch (new URL(url).pathname) {
      case '/analyze': {
        analyzedText.push(body.text);
        const tokens = textWords(body.text, body.language).map((word) => ({ ...word, lemma: word.word }));
        return Response.json({ tokens, lemmas: tokens.map((word) => word.lemma), method: 'contextual' });
      }
      case '/v1/audio/speech': spoken.push(body.input); return new Response(sample);
      case '/align': {
        aligned.push({ text: body.text, words: body.words });
        return Response.json({ timings: body.words.map((_, index) => ({
          start: index / body.words.length, end: (index + .8) / body.words.length,
        })) });
      }
      default: throw new Error('Unexpected language request: ' + url);
    }
  });
  const learning = await openLearning(dir, library, false, { readingLevel: async () => ({ band: 'Intermediate' }) }, { scheduler, autoRepair: false });
  t.after(async () => {
    await until(() => !scheduler.snapshot().active);
    await scheduler.close();
    await learning.remove(book.id); await rm(dir, { recursive: true, force: true });
  });
  await learning.save({ baseUrl: 'http://kokoro.test/v1', model: 'kokoro', voice: 'ef_dora', speed: 1 });
  function analyzed() {
    return until(() => {
      const result = learning.info(book);
      assert.notEqual(result.state, 'error', result.error);
      return result.state === 'ready' && result;
    });
  }
  const analysis = await analyzed();
  const initial = learning.epubAudioText(book, 'epub:1');
  assert.equal(initial.section.text, passages[1]);
  assert.deepEqual(initial.selection, { sectionKeys: null, exclusions: [] });
  for (const sectionKeys of [[], ['epub:invalid']]) {
    assert.throws(() => learning.saveEpubAudioText(book, { revision: initial.revision, sectionKeys, exclusions: [] }), { status: 422 });
  }
  assert.throws(() => learning.saveEpubAudioText(book, {
    revision: initial.revision, sectionKeys: ['epub:1'], exclusions: [{ key: 'epub:2', from: 0, to: passages[2].length }],
  }), { status: 422 });
  assert.throws(() => learning.saveEpubAudioText(book, {
    revision: initial.revision, start: { key: 'epub:3', offset: 0 }, end: { key: 'epub:1', offset: 2 }, exclusions: [],
  }), { status: 422 });
  assert.throws(() => learning.saveEpubAudioText(book, {
    revision: initial.revision, start: { key: 'epub:1', offset: 0 },
    end: { key: 'epub:1', offset: passages[1].length }, exclusions: [{ key: 'epub:1', from: 0, to: passages[1].length }],
  }), { status: 422 });
  function ready(id) {
    return until(() => {
      const audio = learning.narration(book, id).audio;
      assert.notEqual(audio.state, 'error', audio.error);
      return audio.id === id && audio.state === 'ready' && audio;
    });
  }

  const full = await ready(learning.queueBook(book).id);
  assert.equal(full.segments.length, passages.length);
  const before = analyzedText.length;
  for (let visit = 0; visit < 2; visit++) {
    const details = learning.chapters(book);
    assert.equal(details.analysis.state, 'ready');
    assert.ok(details.chapters.every((chapter) => !('audio' in chapter)));
    assert.equal(details.narration.audio.id, full.id);
  }
  assert.ok(learning.unit(book, full.segments[0].key, full.id).audio.timings.length);
  assert.equal(analyzedText.length, before);
  const legacy = learning.saveEpubAudioText(book, {
    revision: initial.revision,
    start: { key: 'epub:1', offset: passages[1].indexOf('Keep') + 2 },
    end: { key: 'epub:3', offset: 'Last words here.'.length },
    exclusions: [{ key: 'epub:1', from: passages[1].indexOf('Ignore'), to: passages[1].indexOf(' Keep the ending.') },
      { key: 'epub:2', from: 0, to: passages[2].length }],
  });
  assert.deepEqual(legacy.selection.sectionKeys, ['epub:1', 'epub:2', 'epub:3']);
  const translationText = async () => (await learning.sentenceSections(book)).map(part => part.text.trim());
  const legacyText = await translationText();
  assert.ok(legacy.selection.exclusions.some(({ key, from, to, preview }) =>
    key === 'epub:1' && from === 0 && to === passages[1].indexOf('Keep') && preview === 'Skip opening.'));
  const keys = ['epub:3', 'epub:1'];
  analyzedText.length = 0;
  const settings = learning.saveEpubAudioText(book, { revision: legacy.revision, sectionKeys: keys,
    exclusions: legacy.selection.exclusions.filter(({ key }) => keys.includes(key)),
  });
  assert.deepEqual(settings.selection.sectionKeys, ['epub:1', 'epub:3']);
  assert.equal(settings.selection.exclusions[1].preview, 'Ignore this aside.');
  assert.equal(learning.narration(book).audio.id, full.id);
  assert.throws(() => learning.saveEpubAudioText(book, { revision: initial.revision, start: null, end: null, exclusions: [] }), { status: 409 });
  const selectedAnalysis = await analyzed();
  assert.equal(selectedAnalysis.wordCount, 9);
  assert.deepEqual(selectedAnalysis.counts, { words: 9, characters: 0 });
  assert.deepEqual(analyzedText.slice(-3), ['Keep this sentence. ', ' Keep the ending.', 'Last words here.']);
  assert.deepEqual(learning.chapters(book).chapters.map(({ key }) => key), ['epub:1', 'epub:3']);
  assert.equal(learning.unit(book, 'epub:2').tokens.length, 0);
  assert.equal(learning.unit(book, 'epub:1').tokens[0].from, passages[1].indexOf('Keep'));
  spoken.length = 0;
  const selected = await ready(learning.queueBook(book).id);
  assert.notEqual(selected.id, full.id);
  assert.deepEqual(spoken, ['Keep this sentence.', 'Keep the ending.', 'Last words here.']);
  assert.deepEqual(legacyText, spoken);
  assert.deepEqual(await translationText(), spoken);
  assert.deepEqual(selected.segments.map(({ key }) => key), ['epub:1', 'epub:3']);
  assert.equal(learning.unit(book, 'epub:2', selected.id).audio.state, 'missing');
  const unit = learning.unit(book, 'epub:1', selected.id);
  assert.equal(unit.text, passages[1]);
  assert.equal(unit.audio.timings.find(({ word }) => word === 'Ignore').start, null);
  const first = unit.audio.timings.find(({ start }) => start != null);
  assert.equal(first.word, 'Keep');
  assert.equal(first.from, passages[1].indexOf('Keep'));
  const edit = learning.epubTiming.get(book, selected.id, 'epub:1');
  assert.deepEqual(edit.sections.map(({ key }) => key), ['epub:1', 'epub:3']);
  const excluded = passages[1].indexOf('Ignore');
  assert.ok(!edit.section.words.some(([from]) => from === excluded));
  const last = edit.section.words.at(-1);
  const points = [{ from: first.from, time: edit.section.start + .13 }, { from: last[0], time: last[2] + .12 }];
  const setPoints = (values, revision = edit.revision) => learning.epubTiming.save(book, selected.id, { revision, key: 'epub:1', points: values });
  assert.throws(() => setPoints([{ from: excluded, time: .5 }]), { status: 422 });
  assert.throws(() => setPoints([{ ...points[0], time: edit.section.end }]), { status: 422 });
  assert.throws(() => setPoints(points.map((point, index) => ({ ...point, time: points[1 - index].time }))), { status: 422 });
  const audioBytes = await readFile(learning.audioFile(book, selected.id));
  const otherTiming = learning.unit(book, 'epub:1', full.id).audio.timings;
  const updated = setPoints(points);
  assert.equal(updated.revision, edit.revision + 1);
  assert.deepEqual(learning.epubTiming.get(book, selected.id, 'epub:1').section.points, points);
  const synced = learning.unit(book, 'epub:1', selected.id).audio.timings;
  const segment = selected.segments[0];
  for (const { from, time } of points) {
    const word = synced.find((item) => item.from === from);
    assert.ok(Math.abs(segment.start + word.start * segment.scale - time) < .000001);
    assert.equal(word.estimated, false);
    assert.ok(word.end > word.start);
  }
  assert.notEqual(synced.find(({ word }) => word === 'sentence').start, unit.audio.timings.find(({ word }) => word === 'sentence').start);
  assert.equal(synced.find(({ word }) => word === 'Ignore').start, null);
  assert.deepEqual(learning.unit(book, 'epub:1', full.id).audio.timings, otherTiming);
  assert.deepEqual(await readFile(learning.audioFile(book, selected.id)), audioBytes);
  assert.throws(() => setPoints([]), { status: 409 });
  assert.equal(setPoints([], updated.revision).section.points.length, 0);
  assert.deepEqual(learning.unit(book, 'epub:1', selected.id).audio.timings, unit.audio.timings);
  assert.equal(learning.rescans.queue(book, selected.id).totalWords, 9, 'repair considers only narrated words');
  assert.equal(learning.queueBook(book).id, selected.id);
  assert.equal(learning.info(book).wordCount, selectedAnalysis.wordCount);
  assert.deepEqual(await readFile(library.filePath(book)), bytes);
  const sectionKeys = initial.sections.map(({ key }) => key);
  const restored = learning.saveEpubAudioText(book, { revision: settings.revision, sectionKeys, exclusions: [] });
  assert.deepEqual(restored.selection, { sectionKeys, exclusions: [] });
  assert.deepEqual((await analyzed()).counts, analysis.counts);
  spoken.length = 0;
  const nextFull = await ready(learning.queueBook(book).id);
  assert.equal(nextFull.segments.length, passages.length);
  assert.equal(spoken.length, 0, 'unchanged full-book sections still use cached audio');

  const whole = { revision: restored.revision, sectionKeys, exclusions: [] };
  assert.throws(() => learning.saveEpubAudioText(book, { ...whole, detectHeadings: 'false' }), { status: 422 });
  const analyzedBefore = analyzedText.length;
  const withHeadings = learning.saveEpubAudioText(book, { ...whole, detectHeadings: true });
  assert.equal(learning.epubAudioText(book, 'epub:0').selection.detectHeadings, true);
  assert.equal(withHeadings.section.headings.length, 2);
  assert.equal(learning.info(book).state, 'ready');
  assert.throws(() => learning.saveEpubAudioText(book, whole), { status: 409 });
  const detected = await ready(learning.queueBook(book).id);
  assert.notEqual(detected.id, nextFull.id);
  assert.deepEqual(spoken, ['Chapter One.', 'Foreword to skip.', 'Capítulo IV.', 'The second half.']);
  const markers = detected.markers.filter(m => m.key === 'epub:0');
  assert.deepEqual(markers.map(m => m.title), ['Chapter One', 'Capítulo IV']);
  assert.equal(markers[1].from, withHeadings.section.text.indexOf('Capítulo IV'));
  assert.ok(markers[1].time > markers[0].time + 2.5, 'the narrated heading has a pause');
  assert.equal(learning.queueBook(book).id, detected.id);
  assert.equal(analyzedText.length, analyzedBefore, 'chapter detection alone does not reanalyze the book');
  const format = { ...whole, revision:withHeadings.revision, detectHeadings:true, spaceHeadings:true };
  assert.throws(() => learning.saveEpubAudioText(book,{ ...format,spaceHeadings:1 }), { status:422 });
  assert.throws(() => learning.saveEpubAudioText(book,{ ...format,removeLinks:'on' }), { status:422 });
  const spaced=learning.saveEpubAudioText(book,format);
  assert.equal(spaced.selection.spaceHeadings,true);
  assert.deepEqual(learning.epubReaderOptions(book),{spaceHeadings:true});
  assert.notEqual(spaced.revision, withHeadings.revision);
  assert.equal(learning.info(book).state,'ready');
  assert.equal(learning.queueBook(book).id,detected.id,'spacing does not invalidate the existing audio');
  const manual = { ...format, revision: spaced.revision, chapterTitles: {
    'epub:1': { from: 0, to: 13, title: 'untrusted label' },
  } };
  for (const chapterTitles of [{ 'epub:1': { from: 0, to: 9999 } }, { unknown: { from: 0, to: 1 } }, []]) {
    assert.throws(() => learning.saveEpubAudioText(book, { ...manual, chapterTitles }), { status: 422 });
  }
  const titled = learning.saveEpubAudioText(book, manual);
  const expected = { 'epub:1': { from: 0, to: 13, title: 'Skip opening.' } };
  assert.deepEqual(titled.selection.chapterTitles, expected);
  assert.equal(learning.info(book).state, 'ready');
  assert.throws(() => learning.saveEpubAudioText(book, manual), { status: 409 });
  learning.applyEpubSettings(book, { spaceHeadings: false });
  assert.deepEqual(learning.epubReaderOptions(book), {});
  learning.applyEpubSettings(book, { spaceHeadings: true });
  assert.deepEqual(learning.epubReaderOptions(book).chapterTitles, expected);
  assert.equal(analyzedText.length, analyzedBefore);
  assert.equal(learning.narration(book, detected.id).audio.id, detected.id);
  const remastered = await ready(learning.queueBook(book).id);
  assert.equal(remastered.segments[1].title, 'Skip opening.');
  assert.equal(remastered.markers.find(m => m.key === 'epub:1').title, 'Skip opening.');
  assert.equal(remastered.segments[0].audioId, detected.segments[0].audioId);
  const noLinks = learning.saveEpubAudioText(book,{...format,revision:titled.revision,removeLinks:true});
  assert.deepEqual(learning.epubReaderOptions(book),{spaceHeadings:true,removeLinks:true});
  await analyzed();
  whole.revision = learning.saveEpubAudioText(book, { ...whole, revision: noLinks.revision }).revision;
  assert.deepEqual(learning.epubReaderOptions(book),{});
  await analyzed();
  spoken.length = 0;
  assert.throws(() => learning.saveEpubAudioText(book, { ...whole, cleanup: ['unknown'] }), { status: 422 });
  assert.throws(() => learning.saveEpubAudioText(book, {
    ...whole, sectionKeys: ['epub:0'], cleanup: ['latin'],
  }), { status: 422 });
  const numbersRemoved = learning.saveEpubAudioText(book, { ...whole, cleanup: ['numerals'] });
  assert.deepEqual(learning.epubAudioText(book, 'epub:4').selection.cleanup, ['numerals']);
  await analyzed();
  aligned.length = 0;
  const withoutNumbers = await ready(learning.queueBook(book).id);
  const filteredText = 'AB Pīnyīn cafe\u0301（你好，朋友！）★';
  assert.deepEqual(spoken, [filteredText + '.'], 'sections unaffected by numeral cleanup reuse cached audio');
  assert.deepEqual(aligned, [{ text: filteredText, words: ['AB', 'Pīnyīn', 'cafe\u0301', '你好', '朋友'] }]);
  const timedMixed = learning.unit(book, 'epub:4', withoutNumbers.id);
  assert.equal(timedMixed.text, mixedText);
  assert.deepEqual(timedMixed.tokens[0], { word: 'AB', from: 0, to: 3, lemma: 'AB', language: 'en' });
  assert.equal(timedMixed.audio.timings.find(({ word }) => word === '２٣Ⅳ').start, null);
  assert.equal(timedMixed.audio.timings[0].word, 'A2B');
  assert.equal(timedMixed.audio.timings[0].start, 0, 'the shortened spoken word keeps its canonical timing offset');

  const cleaned = learning.saveEpubAudioText(book, { ...whole, revision: numbersRemoved.revision, cleanup: ['symbols', 'numerals', 'latin'] });
  assert.deepEqual(cleaned.selection.cleanup, ['latin', 'numerals', 'symbols']);
  assert.deepEqual((await analyzed()).counts, { words: 0, characters: 4 });
  spoken.length = 0;
  aligned.length = 0;
  const cleanedAudio = await ready(learning.queueBook(book).id);
  assert.deepEqual(spoken, ['你好，朋友！']);
  assert.deepEqual(await translationText(), spoken);
  const [translated] = await learning.sentenceSections(book);
  const [cue] = sentences(translated, book.language);
  assert.equal(translated.sourceOffset(cue.from), mixedText.indexOf('你好'));
  assert.equal(translated.sourceOffset(cue.to, true), mixedText.indexOf('！') + 1);
  assert.deepEqual(aligned, [{ text: '你好，朋友！', words: ['你好', '朋友'] }]);
  assert.deepEqual(cleanedAudio.segments.map(({ key }) => key), ['epub:4'], 'sections with no text after cleanup are skipped');
  const onlyChinese = learning.unit(book, 'epub:4', cleanedAudio.id);
  assert.equal(onlyChinese.text, mixedText);
  assert.deepEqual(onlyChinese.audio.timings.filter(({ start }) => start != null).map(({ from }) => from),
    ['你好', '朋友'].map((word) => mixedText.indexOf(word)));
  assert.equal(learning.rescans.queue(book, cleanedAudio.id).totalWords, 2);
  assert.equal(learning.queueBook(book).id, cleanedAudio.id);
  assert.ok(learning.info(book).wordCount < analysis.wordCount);
  assert.deepEqual(await readFile(library.filePath(book)), bytes);

  learning.saveEpubAudioText(book, { revision: cleaned.revision, sectionKeys: ['epub:4'], exclusions: [], cleanup: cleaned.selection.cleanup });
  await analyzed();
  const citation = 'Read 12 books [12] this year[9].';
  const updatedPages = [citation, ...passages.slice(1, -1), '新的故事。'];
  await writeFile(library.filePath(book), Buffer.from(await pdfEpub(book, {
    pages: updatedPages.map((text, index) => ({ number: index + 1, title: `Section ${index + 1}`, text })),
  })));
  analyzedText.length = 0;
  learning.ensure(book, true);
  const outdated = await until(() => {
    const result = learning.info(book);
    return ['error', 'ready'].includes(result.state) && result;
  });
  assert.equal(outdated.state, 'error');
  assert.match(outdated.error, /Choose audiobook text/u);
  assert.equal(outdated.counts, null);
  assert.deepEqual(analyzedText, [], 'outdated selections must not analyze the entire EPUB');
  await assert.rejects(learning.sentenceSections(book), { status: 409 });
  assert.throws(() => learning.sentenceSection(book,'epub:4'), { status: 409 });
  assert.deepEqual(learning.chapters(book).chapters, []);
  const editor = learning.epubAudioText(book, 'epub:4');
  assert.equal(editor.outdated, true);
  assert.throws(() => learning.applyEpubSettings(book, { spaceHeadings: true }), { status: 409 });
  learning.saveEpubAudioText(book, { revision: editor.revision, sectionKeys: ['epub:4'], exclusions: [] });
  assert.deepEqual((await analyzed()).counts, { words: 0, characters: 4 });
  assert.deepEqual(analyzedText, [updatedPages[4]]);

  const revision = learning.epubAudioText(book, 'epub:0').revision;
  const changes = { revision, sectionKeys: ['epub:0'], exclusions: [], patterns: ['[number]'] };
  const filtered = learning.saveEpubAudioText(book, changes);
  assert.deepEqual(learning.epubAudioText(book, 'epub:0').selection.patterns, changes.patterns);
  assert.equal((await analyzed()).counts.words, 5);
  spoken.length = aligned.length = 0;
  const recording = await ready(learning.queueBook(book).id);
  assert.deepEqual(spoken, ['Read 12 books this year.']);
  assert.deepEqual(aligned[0].words, ['Read', '12', 'books', 'this', 'year']);
  const source = learning.unit(book, 'epub:0', recording.id);
  assert.equal(source.text, citation);
  assert.equal(source.tokens.find((token) => token.word === 'this').from, citation.indexOf('this'));
  assert.deepEqual(source.audio.timings.filter((word) => word.start === null).map((word) => word.word), ['12', '9']);
  assert.equal(learning.rescans.queue(book, recording.id).totalWords, 5);
  learning.saveEpubAudioText(book, { ...changes, revision: filtered.revision, patterns: [] });
  assert.equal((await analyzed()).counts.words, 7);
  spoken.length = 0;
  const restoredAudio = await ready(learning.queueBook(book).id);
  assert.notEqual(restoredAudio.id, recording.id);
  assert.deepEqual(spoken, [citation]);

  const outside = { ...changes, revision: learning.epubAudioText(book, 'epub:0').revision, patterns: ['outside(number)'] };
  learning.saveEpubAudioText(book, outside);
  assert.equal((await analyzed()).counts.words, 6);
  spoken.length = aligned.length = 0;
  const ordinary = await ready(learning.queueBook(book).id);
  assert.notEqual(ordinary.id, recording.id);
  assert.deepEqual(spoken, ['Read books [12] this year[9].']);
  assert.deepEqual(aligned[0].words, ['Read', 'books', '12', 'this', 'year', '9']);
  const hidden = learning.unit(book, 'epub:0', ordinary.id).audio.timings.filter((word) => word.start === null);
  assert.deepEqual(hidden.map((word) => word.from), [citation.indexOf('12')]);

  // A replacement re-synthesizes the chosen text. Previously generated audio
  // is still playable while waiting, and older history is left alone.
  spoken.length = 0;
  learning.scheduleBulkAudiobook(book, true);
  assert.ok(learning.audioFile(book, ordinary.id));
  const replacement = await until(() => learning.narration(book).scheduled?.recording);
  assert.notEqual(replacement, ordinary.id);
  await ready(replacement);
  assert.deepEqual(spoken, ['Read books [12] this year[9].']);
  assert.throws(() => learning.audioFile(book, ordinary.id), { status: 404 });
  assert.ok(learning.audioFile(book, restoredAudio.id));

  const cuts = [{ key: 'epub:0', from: 0, to: 4 }];
  learning.saveEpubAudioText(book, { ...outside, exclusions: cuts, revision: learning.epubAudioText(book).revision });
  learning.applyEpubSettings(book, { spaceHeadings: true, addPatterns: ['[number]'], detectHeadings: true, symbols: true });
  const revised = learning.epubAudioText(book).selection;
  assert.deepEqual(revised.exclusions.map(({ key, from, to }) => ({ key, from, to })), cuts);
  assert.deepEqual(revised.sectionKeys, ['epub:0']);
  assert.deepEqual(revised.patterns, ['outside(number)', '[number]']);
  assert.deepEqual(revised.cleanup, ['symbols']);
  assert.ok(revised.spaceHeadings && revised.detectHeadings);
  assert.throws(() => learning.applyEpubSettings(book, { sectionKeys: ['epub:2'] }), { status: 422 });
  learning.applyEpubSettings(book, { patterns: [], symbols: false });
  const cleared = learning.epubAudioText(book).selection;
  assert.equal(cleared.patterns, undefined);
  assert.equal(cleared.cleanup, undefined);
  assert.equal(cleared.spaceHeadings, true);
  await analyzed();
});
