import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { trackText } from '../src/text-tracking.js';
import { narration } from '../src/narration.js';

async function until(check) { for (let n = 0; n < 100; n++) { if (check()) return; await delay(10); } throw new Error('Narration UI timed out'); }

async function fixture(t, { indexedText, html, words = [], timings = [], visible = () => true, roundSeek = (time) => time, initialKey = 'epub:0',
  rendered = true, delayMetadata = false, source = { id: 'book', title: 'Test audiobook' }, showAudioTiming, onSpokenWord } = {}) {
  const dom = new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8'), { url: 'https://langy.test', runScripts: 'outside-only' });
  const values = { window: dom.window, document: dom.window.document, Option: dom.window.Option, CustomEvent: dom.window.CustomEvent, navigator: dom.window.navigator,
    requestAnimationFrame: () => 0, cancelAnimationFrame() {} };
  const originals = new Map(Object.keys(values).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const previousFetch = globalThis.fetch, handlers = {}, positions = [], navigations = [], reveals = [];
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: {
    setActionHandler(key, fn) { handlers[key] = fn; }, setPositionState(value) { if (value) positions.push(value); },
  } });
  const audio = document.querySelector('#narration-audio'), root = document.querySelector('#viewer');
  let currentTime = 0;
  Object.defineProperty(audio, 'currentTime', { configurable: true, get: () => currentTime, set: (time) => { currentTime = roundSeek(time); } });
  Object.defineProperty(audio, 'duration', { configurable: true, get: () => 3600 });
  audio.pause = () => {}; audio.load = () => { audio.currentTime = 0; }; audio.play = async () => {};
  const section = (index) => source.format === 'pdf' ? `pdf:${index + 1}` : `epub:${index}`;
  const recording = { id: 'recording', state: 'ready', url: '/book.mp3', duration: 3600,
    markers: [{ time: 0, title: 'First chapter' }, { time: 1800, title: 'Second chapter' }],
    segments: [{ key: section(0), start: 0, end: 1800, scale: 1 }, { key: section(1), start: 1800, end: 3600, scale: 1 }] };
  let key = initialKey;
  if (html) root.innerHTML = html;
  const local = html ? { ...trackText(root, source.language), visible } : { root, words, text: ' '.repeat(120), annotate() {}, at: (_node, offset) => ({ word: words.find((word) => word.from <= offset && word.to > offset) }), match: () => new Map(timings.map((stamp, index) => [index, words.find((word) => word.from === stamp.from)])),
    rangeFor: (word) => word ? { word } : null, visible };
  const view = { audioUnit: () => ({ key, root, track: () => local }), audioTarget: (target) => ({ key: target }),
    async revealWord(range, { valid = () => true } = {}) { await delay(0); if (valid()) reveals.push(range.word); } };
  globalThis.fetch = async (path) => {
    if (path === '/api/books/book/narration') return Response.json({ audio: recording, connected: true, recordings: [] });
    const match = path.match(/\/chapters\/([^?]+)/u);
    assert.ok(match, 'Unexpected request: ' + path);
    return Response.json({ key: decodeURIComponent(match[1]), text: indexedText, tokens: [], audio: { timings } });
  };
  const prefs = { audioEnabled: true, audioRate: 1, audioHighlight: false, audioToolbarHidden: false, podcastMode: true };
  let player;
  t.after(() => {
    player?.stop(); globalThis.fetch = previousFetch; dom.window.close();
    for (const [name, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
  });
  player = narration({ onSpokenWord, preferences: () => prefs, renderer: () => rendered ? view : undefined, book: () => source,
    editableTiming: (book) => ['pdf', 'epub'].includes(book.format) && book.canEdit !== false, showAudioTiming,
    async navigate(target) { navigations.push(target); key = target.key; return true; },
    changePreferences(values) { Object.assign(prefs, values); player.apply(); } });
  function metadata() { audio.currentTime = 0; audio.onloadedmetadata?.(); }
  player.apply(); await player.refresh(); if (!delayMetadata) metadata();
  const clock = document.querySelector('#narration-time'), completion = document.querySelector('#narration-completion');
  const seek = document.querySelector('#narration-seek'), rate = document.querySelector('#narration-rate');
  return { dom, player, handlers, audio, root, clock, completion, seek, prefs, positions, navigations, reveals, metadata,
    rendered(value) { rendered = value; },
    page(value) { key = value; },
    speed(value) { rate.value = String(value); rate.dispatchEvent(new dom.window.Event('change')); },
    tick(time) { audio.currentTime = time; audio.dispatchEvent(new dom.window.Event('timeupdate')); } };
}

test('Android headphone commands use the active recording even with the audio toolbar hidden', async (t) => {
  const f = await fixture(t);
  let paused = true;
  Object.defineProperty(f.audio, 'paused', { get: () => paused });
  f.audio.play = async () => { paused = false; f.audio.dispatchEvent(new window.Event('play')); };
  f.audio.pause = () => { paused = true; f.audio.dispatchEvent(new window.Event('pause')); };
  f.prefs.audioToolbarHidden = true;
  f.player.apply();
  assert.equal(document.querySelector('#narration-player').hidden, true);

  const messages = [];
  const port = { postMessage: (data) => messages.push(data), close() {} };
  window.eval(await readFile(new URL('../android/app/src/main/assets/reader-fullscreen.js', import.meta.url), 'utf8'));
  window.dispatchEvent(new window.MessageEvent('message', { data: '__LANGY_FULLSCREEN_TOKEN__', ports: [port] }));
  const command = (name, recording = 'book:recording') => port.onmessage({ data: `media:${name}:${recording}` });
  const state = () => JSON.parse(messages.at(-1).slice('media:state:'.length));
  assert.deepEqual(state(), { recording: 'book:recording', playing: false, title: 'Test audiobook', author: '' });
  command('toggle');
  assert.equal(state().playing, true);
  f.tick(100);
  command('forward');
  assert.equal(f.audio.currentTime, 110);
  command('rewind');
  assert.equal(f.audio.currentTime, 100);
  assert.equal(paused, false);
  command('toggle');
  assert.equal(state().playing, false);
  command('forward', 'previous:recording');
  assert.equal(f.audio.currentTime, 100);
  f.tick(4);
  command('rewind');
  assert.equal(f.audio.currentTime, 0);
  assert.equal(paused, true);
  f.player.stop();
  assert.equal(messages.at(-1), 'media:clear');
  command('toggle');
  assert.equal(paused, true);
  window.__langyFullscreenCleanup();
});

test('the reader opens PDF sync from either audio layout for its current page and recording', async (t) => {
  const source = { id: 'book', title: 'Test PDF', format: 'pdf', canEdit: true };
  const openings = [];
  const f = await fixture(t, { source, initialKey: 'pdf:2', showAudioTiming(book, recording, position) {
    openings.push([book.id, recording.id, position.key]);
  } });
  const adjust = document.querySelector('#narration-adjust-timing');
  let pauses = 0;
  f.audio.pause = () => { pauses++; };
  assert.equal(adjust.hidden, false);
  adjust.click();
  assert.equal(pauses, 1);
  assert.deepEqual(openings, [['book', 'recording', 'pdf:2']]);
  f.prefs.podcastMode = false; f.player.apply();
  assert.equal(adjust.hidden, false);
  source.canEdit = false; f.player.apply();
  assert.equal(adjust.hidden, true);
});

test('the EPUB sync editor opens at the current section, visible word and playhead', async (t) => {
  const source = { id: 'book', title: 'Test EPUB', format: 'epub' };
  const words = [{ word: 'beginning', from: 0, to: 9 }, { word: 'visible', from: 10, to: 17 }];
  const openings = [];
  const f = await fixture(t, { source, words, initialKey: 'epub:1', visible: (word) => word.from === 10,
    showAudioTiming(book, recording, position) { openings.push([book.id, recording.id, position]); } });
  f.audio.currentTime = 1843;
  const adjust = document.querySelector('#narration-adjust-timing');
  assert.equal(adjust.hidden, false);
  assert.equal(adjust.textContent, 'Adjust EPUB audio sync');
  assert.equal(adjust.getAttribute('aria-controls'), 'epub-timing-dialog');
  adjust.click();
  assert.deepEqual(openings, [['book', 'recording', { key: 'epub:1', from: 10, time: 1843 }]]);
});

test('playing from a word seeks to its chapter timestamp and starts rather than toggles playback', async (t) => {
  const words = [{ word: 'primero', from: 0, to: 7 }, { word: 'segundo', from: 20, to: 27 }];
  const f = await fixture(t, { words, initialKey: 'epub:1', timings: [{ word: 'primero', from: 0, start: 0, end: 2 }, { word: 'segundo', from: 20, start: 40, end: 42 }] });
  let plays = 0; f.audio.play = async () => { plays++; };
  const node = f.root.appendChild(document.createTextNode('primero segundo'));
  f.audio.currentTime = 2700;
  assert.equal(await f.player.playWord(node, 21), true); assert.equal(f.audio.currentTime, 1840); assert.equal(plays, 1);
  assert.equal(await f.player.playWord(node, 21), true); assert.equal(plays, 2, 'a repeated word request must play, never pause');
  node.remove(); assert.equal(await f.player.playWord(node, 21), false); assert.equal(plays, 2);
});

test('a word playback request survives delayed metadata and missing word timing uses nearby source anchors', async (t) => {
  const words = [{ word: 'first', from: 0, to: 5 }, { word: 'middle', from: 50, to: 56 }, { word: 'last', from: 100, to: 104 }];
  const f = await fixture(t, { words, delayMetadata: true, timings: [{ word: 'first', from: 0, start: 0, end: 2 }, { word: 'last', from: 100, start: 1000, end: 1002 }] });
  let plays = 0; f.audio.play = async () => { plays++; };
  const node = f.root.appendChild(document.createTextNode('middle'));
  assert.equal(await f.player.playWord(node, 51), true); assert.equal(plays, 0);
  f.metadata(); assert.equal(f.audio.currentTime, 500); assert.equal(plays, 1);
});

test('manual page turns cannot be pulled back by old audio timeupdates before the new page audio has loaded', async (t) => {
  const f = await fixture(t);
  f.tick(900); await delay(5); const before = f.navigations.length;
  const navigation = f.player.beginNavigation(); f.page('epub:1');
  assert.equal(f.player.playbackPosition(), null, 'a page turn cannot persist an audio clock from the old page');
  f.tick(950); await delay(5);
  assert.equal(f.navigations.length, before, 'old audio must not navigate back to the previous source section');
  await f.player.endNavigation(navigation);
  assert.equal(f.audio.currentTime, 1800, 'manual turns seek to the new section before audio following resumes');
  f.tick(2000); await delay(5); assert.equal(f.navigations.length, before);
});

test('audio waits for a resumed reader before seeking or following its saved chapter', async (t) => {
  const f = await fixture(t, { initialKey: 'epub:1', rendered: false });
  await f.player.refresh({ seekToPage: true }); await delay(20);
  assert.equal(f.audio.currentTime, 0, 'an unfinished reader cannot supply a page time');
  assert.equal(f.navigations.length, 0, 'audio cannot queue a source jump while the reader is opening');
  f.rendered(true); await f.player.refresh(); await delay(20);
  assert.equal(f.audio.currentTime, 1800); assert.equal(f.navigations.length, 0);
});

test('a resumed audio source keeps its saved chapter after delayed metadata resets the media clock', async (t) => {
  const f = await fixture(t, { initialKey: 'epub:1', delayMetadata: true });
  assert.equal(f.player.playbackPosition(), null);
  assert.equal(f.audio.currentTime, 0, 'a stale finite duration cannot make a new source ready for seeking');
  f.metadata(); await f.player.refresh(); await delay(20);
  assert.equal(f.audio.currentTime, 1800); assert.deepEqual(f.navigations, []);
});

test('a rounded audio seek at a chapter boundary does not return the reader to the previous chapter', async (t) => {
  const f = await fixture(t, { roundSeek: (time) => time === 1800 ? 1799.999999 : time });
  const navigation = f.player.beginNavigation(); f.page('epub:1');
  await f.player.endNavigation(navigation); await delay(20);
  assert.equal(f.audio.currentTime, 1799.999999, 'the media clock can round a chapter-start seek down');
  assert.equal(f.navigations.length, 0, 'manual chapter navigation must remain in the new chapter');
});

test('a page with unmatched audio words keeps its new position instead of snapping to the chapter beginning', async (t) => {
  let pageStart = 0;
  const words = [{ word: 'first', from: 0, to: 5 }, { word: 'middle', from: 50, to: 56 }, { word: 'last', from: 100, to: 104 }];
  const f = await fixture(t, { words, visible: (word) => word.from >= pageStart && word.from < pageStart + 20,
    timings: [{ word: 'first', from: 0, start: 0, end: 20 }, { word: 'last', from: 100, start: 1000, end: 1020 }] });
  const navigation = f.player.beginNavigation(); pageStart = 50;
  await f.player.endNavigation(navigation); await delay(10);
  assert.equal(f.audio.currentTime, 500, 'missing page timestamps interpolate between neighboring text anchors');
  f.tick(510); await delay(10); assert.equal(f.reveals.length, 0, 'a preceding aligned word cannot pull the reader back');
  f.player.skipBy(-10); await until(() => f.reveals.length === 1);
  assert.equal(f.reveals[0].from, 0, 'an explicit audio seek still follows the audio location');
});

test('a delayed audio reveal is discarded when a manual turn starts', async (t) => {
  const words = [{ word: 'first', from: 0, to: 5 }]; let visible = true;
  const f = await fixture(t, { words, visible: () => visible, timings: [{ word: 'first', from: 0, start: 0, end: 1800 }] });
  visible = false; f.tick(30); await Promise.resolve(); await Promise.resolve();
  const navigation = f.player.beginNavigation(); await delay(10);
  assert.equal(f.reveals.length, 0, 'an audio reveal queued before the turn must check its navigation generation');
  await f.player.endNavigation(navigation, { seekToPage: false });
});

test('audio times update immediately with player or settings speed while media position and seeking stay in recording seconds', async (t) => {
  const f = await fixture(t);
  f.tick(900); assert.equal(f.clock.textContent, '15:00 / 1:00:00');
  assert.equal(f.completion.textContent, '25% complete');
  f.speed(2);
  assert.equal(f.clock.textContent, '7:30 / 30:00'); assert.match(f.clock.title, /22:30 remaining at 2×/);
  assert.match(f.clock.title, /Recording position: 15:00 \/ 1:00:00/);
  assert.match(f.clock.getAttribute('aria-label'), /Listening time at 2×/);
  assert.equal(f.audio.currentTime, 900); assert.equal(f.seek.max, '3600'); assert.equal(f.seek.value, '900');
  assert.match(f.seek.getAttribute('aria-valuetext'), /7:30 of 30:00 at 2× · 25% complete/u);
  assert.equal(f.completion.textContent, '25% complete');
  const marker = () => document.querySelectorAll('.narration-marker')[1];
  assert.equal(marker().title, 'Second chapter · 15:00 at 2×'); assert.equal(marker().style.left, '50%');
  assert.deepEqual(f.positions.at(-1), { duration: 3600, position: 900, playbackRate: 2 });

  f.prefs.audioRate = .5; f.player.apply();
  assert.equal(f.clock.textContent, '30:00 / 2:00:00'); assert.match(f.clock.title, /1:30:00 remaining at 0.5×/);
  assert.equal(marker().title, 'Second chapter · 1:00:00 at 0.5×'); assert.equal(f.audio.currentTime, 900);
  f.prefs.audioRate = 1.6; f.player.apply();
  assert.equal(f.clock.textContent, '9:22 / 37:30'); assert.equal(document.querySelector('#narration-rate').value, '1.6');
  f.speed(1.5); assert.equal(f.clock.textContent, '10:00 / 40:00');
  assert.equal(f.navigations.length, 0, 'changing speed must not move to a different book page');
  f.seek.value = '1800'; f.seek.dispatchEvent(new f.dom.window.Event('input'));
  assert.equal(f.audio.currentTime, 1800); assert.equal(f.clock.textContent, '20:00 / 40:00');
  assert.equal(f.completion.textContent, '50% complete');
  await until(() => f.navigations.some((target) => target.key === 'epub:1'));
  assert.equal(document.querySelector('#narration-chapter').value, '1');
});

test('speed-adjusted chapter markers and chapter buttons keep their original seek targets and reset cleanly', async (t) => {
  const f = await fixture(t); f.speed(2);
  document.querySelectorAll('.narration-marker')[1].click();
  assert.equal(f.audio.currentTime, 1800); assert.equal(f.clock.textContent, '15:00 / 30:00');
  await until(() => f.navigations.some((target) => target.key === 'epub:1'));
  document.querySelector('#narration-previous-chapter').click();
  assert.equal(f.audio.currentTime, 0); assert.equal(f.clock.textContent, '0:00 / 30:00');
  await until(() => f.navigations.some((target) => target.key === 'epub:0'));
  document.querySelector('#narration-next-chapter').click(); assert.equal(f.audio.currentTime, 1800);
  f.tick(3600); assert.equal(f.clock.textContent, '30:00 / 30:00'); assert.match(f.clock.title, /^0:00 remaining/);
  assert.equal(f.completion.textContent, '100% complete');
  assert.equal(document.querySelector('#narration-forward').disabled, true);
  f.player.stop(); assert.equal(f.clock.textContent, '0:00 / 0:00'); assert.equal(f.completion.hidden, true); assert.equal(f.seek.disabled, true);
});

test('audio seek shortcuts share the toolbar seek path while hidden and scrolling over speed adjusts by 0.05×', async (t) => {
  const f = await fixture(t); f.tick(1795);
  f.prefs.audioToolbarHidden = true; f.player.apply();
  assert.equal(document.querySelector('#narration-player').hidden, true);
  f.player.skipBy(10); assert.equal(f.audio.currentTime, 1805);
  await until(() => f.navigations.some((target) => target.key === 'epub:1'));
  f.player.skipBy(-10); assert.equal(f.audio.currentTime, 1795);
  const rate = document.querySelector('#narration-rate'); let time = 0;
  function wheel(deltaY, options = {}) { const event = new f.dom.window.WheelEvent('wheel', { deltaY, cancelable: true, ...options });
    Object.defineProperty(event, 'timeStamp', { value: time += 100 }); rate.dispatchEvent(event); return event; }
  assert.equal(wheel(-100).defaultPrevented, true); assert.equal(f.prefs.audioRate, 1.05); assert.equal(rate.value, '1.05');
  wheel(100); assert.equal(f.prefs.audioRate, 1); assert.equal(f.audio.currentTime, 1795);
  assert.equal(wheel(-100, { ctrlKey: true }).defaultPrevented, false); assert.equal(f.prefs.audioRate, 1);
  f.prefs.audioRate = 2; f.player.apply(); wheel(-100); assert.equal(f.prefs.audioRate, 2);
  f.prefs.audioRate = .5; f.player.apply(); wheel(100); assert.equal(f.prefs.audioRate, .5);
  f.player.skipBy(-99999); assert.equal(f.audio.currentTime, 0); f.player.skipBy(99999); assert.equal(f.audio.currentTime, 3600);
});

test('sentence cues follow audio timestamps, speed, seeks and chapter changes with word coloring off', async (t) => {
  const cues = [];
  const f = await fixture(t, { onSpokenWord: cue => cues.push(cue), timings: [
    {from:0,to:4,start:0,end:1},{from:6,to:11,start:2,end:3,estimated:true}
  ] });
  f.tick(.8);
  assert.deepEqual(cues.at(-1),{key:'epub:0',from:0,approximate:false});
  f.tick(1.9);
  assert.equal(cues.at(-1).from,0);
  f.speed(1.5);
  f.tick(2.2);
  assert.deepEqual(cues.at(-1),{key:'epub:0',from:6,approximate:true});
  await f.player.resumeAt(.1);
  assert.equal(cues.at(-1).from,0);
  await f.player.resumeAt(1802.3);
  await until(()=>cues.at(-1)?.key==='epub:1');
  assert.equal(cues.at(-1).from,6);
  f.player.stop();
  assert.equal(cues.at(-1),null);
});

test('browser and headset actions use ten-second jumps without changing chapter button behavior', async (t) => {
  const { handlers, audio, tick, player } = await fixture(t);
  let paused = true;
  Object.defineProperty(audio, 'paused', { get: () => paused });
  audio.play = async () => { paused = false; };
  audio.pause = () => { paused = true; };
  tick(1804);
  await handlers.play();
  assert.equal(paused, false);
  await handlers.previoustrack();
  assert.equal(audio.currentTime, 1794);
  await handlers.nexttrack();
  assert.equal(audio.currentTime, 1804);
  await handlers.pause();
  assert.equal(paused, true);
  await handlers.seekforward({ seekOffset: 30 });
  assert.equal(audio.currentTime, 1814);
  await handlers.seekbackward({ seekOffset: 2 });
  assert.equal(audio.currentTime, 1804);
  tick(3596); await player.transport('forward');
  assert.equal(audio.currentTime, 3600);
  tick(3); await player.transport('rewind');
  assert.equal(audio.currentTime, 0);
  assert.equal(paused, true);
  document.querySelector('#narration-next-chapter').click();
  assert.equal(audio.currentTime, 1800);
  player.stop();
  assert.equal(handlers.nexttrack, null);
  assert.equal(await player.transport('play'), false);
});

test('yellow playback follows the exact occurrence and subword across hidden EPUB notes', async t => {
  const indexedText = '小学生[1]，小学[2]生。';
  const timings = [
    { word: '小学生', from: 0, to: 3, start: 0, end: 1 },
    { word: '1', from: 4, to: 5, start: null, end: null },
    { word: '小学', from: 7, to: 9, start: 2, end: 3 },
    { word: '生', from: 12, to: 13, start: 3, end: 4 },
  ];
  const f = await fixture(t, { indexedText, html: '<p>小学生，<em>小学</em>生。</p>', timings,
    source: { id: 'book', format: 'epub', language: 'zh-Hans', epubPatterns: { patterns: ['[number]'] } } });
  window.CSS = { highlights: new Map() };
  window.Highlight = class extends Set { constructor(range) { super([range]); } };
  f.prefs.audioHighlight = true;
  const range = () => [...window.CSS.highlights.get('langy-narration')][0];
  f.tick(0.5);
  assert.equal(String(range()), '小学生');
  f.tick(2.5);
  assert.equal(String(range()), '小学');
  assert.equal(range().startContainer, f.root.querySelector('em').firstChild);
  f.tick(3.5);
  assert.equal(String(range()), '生');
  f.player.seekWord(f.root.querySelector('em').firstChild, 0);
  assert.equal(f.audio.currentTime, 2);
  assert.equal(await f.player.playWord(f.root.querySelector('p').lastChild, 0), true);
  assert.equal(f.audio.currentTime, 3);
});
