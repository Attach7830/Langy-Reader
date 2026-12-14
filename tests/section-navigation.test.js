import test from 'node:test';
import assert from 'node:assert/strict';
import { adjacentSection } from '../src/section-navigation.js';
import { coverSizeShortcut, findShortcut, readingShortcut } from '../src/reader-shortcuts.js';
import { defaults } from '../src/settings.js';
import { shortcutDefaults } from '../shared/reader-preferences.js';

test('T toggles sentence translations without taking over an existing shortcut or typing', () => {
  const key = (options = {}, keys = defaults.keys) =>
    readingShortcut({ key: 't', preventDefault() {}, ...options }, { keys });
  assert.equal(key(), 'sentenceTranslation');
  for (const event of [{ ctrlKey: true }, { repeat: true }, { isComposing: true }, { target: { closest: () => true } }])
    assert.equal(key(event), null);
  const keys = shortcutDefaults({ playback: 't' });
  assert.equal(keys.sentenceTranslation, '');
  assert.equal(key({}, keys), 'playback');
  assert.equal(key({ key: 'v' }, shortcutDefaults({ sentenceTranslation: 'v' })), 'sentenceTranslation');
});

test('section navigation follows logical boundaries and stops at the ends', () => {
  const entries = [0, 2, 7].map((position) => ({ position, target: position }));
  assert.equal(adjacentSection(entries, 3, 1), 7); assert.equal(adjacentSection(entries, 3, -1), 0);
  assert.equal(adjacentSection(entries, 0, -1), null); assert.equal(adjacentSection(entries, 8, 1), null);
});
test('find is reserved for Ctrl+F or Command+F without other modifiers', () => {
  const find = data => findShortcut({ key: 'f', ctrlKey: true, ...data });
  assert.equal(find({}), true);
  assert.equal(find({ key: 'F', ctrlKey: false, metaKey: true }), true);
  for (const options of [{ key: 'g' }, { ctrlKey: false }, { shiftKey: true }, { altKey: true }, { metaKey: true },
    { defaultPrevented: true }, { isComposing: true }]) assert.equal(find(options), false);
});

test('Ctrl arrows skip sections while plain arrows, editing and shift selection retain their behavior', () => {
  const event = (values = {}) => ({ key: 'ArrowRight', ctrlKey: true, preventDefault() { this.defaultPrevented = true; }, ...values });
  assert.equal(readingShortcut(event(), defaults), 'nextSection'); assert.equal(readingShortcut(event({ key: 'ArrowLeft' }), defaults), 'previousSection');
  assert.equal(readingShortcut(event({ ctrlKey: false }), defaults), 'next');
  for (const values of [{ repeat: true }, { shiftKey: true }, { metaKey: true }, { target: { closest: () => true } }, { target: { ownerDocument: { getSelection: () => 'selected words' } } }]) assert.equal(readingShortcut(event(values), defaults), null);
});

test('brackets cycle three to eight library columns and leave editing shortcuts alone', () => {
  assert.equal(coverSizeShortcut({key:'['}, '3'), '4');
  assert.equal(coverSizeShortcut({key:']'}, '3'), '8');
  assert.equal(coverSizeShortcut({key:'['}, '8'), '3');
  assert.equal(coverSizeShortcut({key:']'}, '7'), '6');
  for (const event of [{repeat:true},{ctrlKey:true},{altKey:true},{target:{closest:()=>true}},{isComposing:true}])
    assert.equal(coverSizeShortcut({key:'[',...event}, '3'), null);
});
