import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { setTimeout as delay } from 'node:timers/promises';
import { wordHelp } from '../src/words.js';
import { defaults } from '../src/settings.js';

const entry = { word: '卷发', pinyin: 'juǎn fà', senses: [{ pinyin: 'juǎn fà', meanings: ['curly hair', 'to curl hair'] }],
  characters: [{ character: '卷', pinyin: 'juǎn', readings: ['juǎn', 'juàn'], meanings: ['to roll up', 'to sweep up', 'to engulf'] },
    { character: '发', pinyin: 'fà', readings: ['fà', 'fā'], meanings: ['hair', 'Taiwan pronunciation'] }], note: 'Character meanings are separate clues.' };
async function until(check) { for (let n = 0; n < 250; n++) { if (check()) return; await delay(5); } throw new Error('Word meanings timed out'); }
function fixture(t, options = {}) {
  const dom = new JSDOM('<p id="book">卷发</p><div id="word-help" hidden><div data-word-mode></div><strong data-word></strong><div data-word-lemma></div><div data-word-answer></div></div>', { url: 'https://langy.test', pretendToBeVisual: true });
  const names = ['window', 'document', 'Node', 'AbortController'], original = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  const root = document.querySelector('#book'), bubble = document.querySelector('#word-help'), node = root.firstChild; let requests = 0;
  document.caretPositionFromPoint = () => ({ offsetNode: node, offset: 0 });
  dom.window.Range.prototype.getClientRects = () => [{ left: 0, top: 0, right: 50, bottom: 25, width: 50, height: 25 }];
  const help = wordHelp({ preferences: () => ({ ...defaults, translationLanguage: options.translation || 'en', ...options.preferences }), languages: () => ['zh'],
    dictionaryOnly: Boolean(options.onlineDictionary), onlineDictionary: options.onlineDictionary,
    async request(path, parameters) { requests++; if (path === '/api/mandarin/word') return entry; options.onTranslation?.(parameters.body); return options.extra; } });
  help.bind(root, 'zh', () => root.textContent);
  t.after(() => { help.clear(); dom.window.close(); for (const [name, value] of original) { if (value) Object.defineProperty(globalThis, name, value); else delete globalThis[name]; } });
  return { dom, root, bubble, help, requests: () => requests, show() { const event = new dom.window.MouseEvent('pointerup', { clientX: 10, clientY: 10, bubbles: true }); Object.defineProperty(event, 'pointerType', { value: 'touch' }); root.dispatchEvent(event); },
    down(key = 'ArrowDown') { const event = new dom.window.KeyboardEvent('keydown', { key, cancelable: true }); assert.equal(help.keydown(event), true); assert.equal(event.defaultPrevented, true); } };
}

test('Mandarin shows one card, cycles whole word then characters with arrows, and resets on reopening', async (t) => {
  const f = fixture(t); f.show(); await until(() => f.bubble.querySelector('.mandarin-card'));
  const picker = () => f.bubble.querySelector('.meaning-choices');
  const word = () => f.bubble.querySelector('[data-word]').textContent;
  const definition = () => f.bubble.querySelector('.mandarin-definition').textContent;
  assert.equal(f.bubble.querySelectorAll('.meaning-choices').length, 1);
  assert.equal(f.bubble.querySelectorAll('.mandarin-card').length, 1);
  assert.equal(word(), '卷发'); assert.equal(definition(), 'curly hair');
  assert.ok(picker().querySelector('.meaning-options').hidden);
  assert.equal(f.bubble.querySelector('details').open, false);
  const top = f.bubble.style.top; picker().querySelector('.meaning-toggle').focus();
  picker().querySelector('.meaning-toggle').click(); assert.equal(picker().querySelector('.meaning-options').hidden, false);
  assert.equal(f.bubble.style.top, top, 'opening alternatives does not move the popup away from its focused control');
  f.bubble.dispatchEvent(new f.dom.window.MouseEvent('pointerleave')); await delay(200); assert.equal(f.bubble.hidden, false, 'a focused list remains usable with the keyboard');
  picker().querySelectorAll('[role="option"]')[1].click(); assert.equal(word(), '卷'); assert.equal(definition(), 'to roll up');
  assert.equal(f.bubble.querySelectorAll('.mandarin-card').length, 1);
  f.down(); assert.equal(word(), '发'); assert.equal(definition(), 'hair');
  f.down(); assert.equal(word(), '卷发'); assert.equal(definition(), 'curly hair');
  f.down('ArrowUp'); assert.equal(word(), '发');
  f.down('Escape'); assert.equal(f.bubble.hidden, true);
  f.show(); await until(() => !f.bubble.hidden); assert.equal(word(), '卷发'); assert.equal(definition(), 'curly hair');
  assert.equal(f.requests(), 1, 'closing resets only the selection, keeping the dictionary lookup cache');
});

test('a late translated gloss preserves the selected card and appears only on the whole-word card', async (t) => {
  let finish; const extra = new Promise((resolve) => { finish = resolve; });
  let translated;
  const f = fixture(t, { extra, preferences: { languageDefaultsMode: 'per-language', languageDefaults: { zh: { translationLanguage: 'es' } } }, onTranslation(body) { translated = body; } }); f.show(); await until(() => f.bubble.querySelector('.mandarin-card'));
  const before = f.bubble.querySelector('.mandarin-card');
  f.down(); assert.equal(f.bubble.querySelector('[data-word]').textContent, '卷');
  finish({ text: 'cabello rizado' }); await until(() => f.bubble.querySelector('.mandarin-card') !== before && f.requests() === 2);
  assert.equal(translated.translationLanguage, 'es', 'Mandarin uses its own translation default while the shared default remains English');
  await delay(10);
  assert.equal(f.bubble.querySelector('[data-word]').textContent, '卷');
  assert.equal(f.bubble.querySelector('.mandarin-definition').textContent, 'to roll up');
  assert.equal(f.bubble.textContent.includes('cabello rizado'), false);
  f.down('ArrowUp'); assert.ok(f.bubble.textContent.includes('cabello rizado'));
  f.help.clear(); f.show(); await until(() => !f.bubble.hidden); assert.equal(f.bubble.querySelector('[data-word]').textContent, '卷发');
});

test('a late web entry keeps the Mandarin card in place and offers an online dictionary separately', async (t) => {
  let finish, query;
  const pending = new Promise((resolve) => { finish = resolve; });
  const f = fixture(t, { onlineDictionary(body) { query = body; return pending; } });
  f.show(); await until(() => f.bubble.querySelector('.mandarin-card'));
  f.down();
  assert.equal(f.bubble.querySelector('[data-word]').textContent, '卷');
  const sourceUrl = 'https://en.wiktionary.org/wiki/%E5%8D%B7%E5%8F%91';
  finish({ sourceUrl, senses: [{ label: 'Hair with curls.', terms: ['鬈髮'], labelLanguage: 'en', partOfSpeech: 'noun' }] });
  await until(() => !f.bubble.querySelector('.word-source-controls').hidden);
  assert.equal(f.bubble.querySelector('[data-word]').textContent, '卷');
  const [online, bundled] = f.bubble.querySelector('.word-source-controls').children;
  online.click();
  assert.equal(f.bubble.querySelector('[data-word]').textContent, '卷发');
  assert.ok(f.bubble.textContent.includes('Synonyms · 鬈髮'));
  assert.equal(f.bubble.querySelector('a').href, sourceUrl);
  bundled.click();
  assert.equal(f.bubble.querySelector('[data-word]').textContent, '卷');
  assert.deepEqual(query, { word: '卷发', language: 'zh', lemma: undefined });
  assert.equal(f.requests(), 1);
});

test('touch taps cycle popup cards without new requests, while scrolling, controls, and mouse events do not', async (t) => {
  const f = fixture(t); f.show(); await until(() => f.bubble.querySelector('.mandarin-card'));
  const word = () => f.bubble.querySelector('[data-word]').textContent;
  function pointer(type, target = f.bubble.querySelector('.mandarin-definition'), fields = {}) {
    const event = new f.dom.window.MouseEvent(type, { bubbles: true, clientX: 20, clientY: 20, ...fields });
    Object.defineProperties(event, { pointerType: { value: fields.pointerType || 'touch' }, pointerId: { value: 1 } }); target.dispatchEvent(event);
  }
  for (const expected of ['卷', '发', '卷发']) { pointer('pointerdown'); pointer('pointerup'); assert.equal(word(), expected); }
  pointer('pointerdown'); pointer('pointermove', f.bubble, { clientY: 60 }); pointer('pointerup'); assert.equal(word(), '卷发');
  pointer('pointerdown'); pointer('pointercancel'); pointer('pointerup'); assert.equal(word(), '卷发');
  const control = f.bubble.querySelector('.meaning-toggle'); pointer('pointerdown', control); pointer('pointerup', control); assert.equal(word(), '卷发');
  pointer('pointerdown', undefined, { pointerType: 'mouse' }); pointer('pointerup', undefined, { pointerType: 'mouse' }); assert.equal(word(), '卷发');
  pointer('pointerleave', f.bubble); await delay(220); assert.equal(f.bubble.hidden, false, 'lifting a finger keeps the popup open');
  assert.equal(f.requests(), 1);
});
