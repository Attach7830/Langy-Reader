import test from 'node:test';
import assert from 'node:assert/strict';
import { readingPreferences, fontSizeChange, noteTouchPinch } from '../src/touch-preferences.js';
import { defaults, validatePreferences } from '../shared/reader-preferences.js';
import { JSDOM } from 'jsdom';
import { readerDocks } from '../src/reader-docks.js';
import { temporaryControls } from '../src/reader-peek.js';

test('a narrow phone keeps its touch size when the primary pointer changes', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'matchMedia', original); else delete globalThis.matchMedia;
    if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
  });
  const device = { maxTouchPoints: 5 };
  Object.defineProperty(globalThis, 'navigator', {configurable: true, value: device});
  let narrow = true;
  globalThis.matchMedia = query => ({ matches: narrow && query === '(max-width: 600px)' });
  assert.deepEqual(fontSizeChange(24), { touchSize: 24 });
  narrow = false;
  assert.deepEqual(fontSizeChange(24), { size: 24 });
  narrow = true; device.maxTouchPoints = 0;
  assert.deepEqual(fontSizeChange(24), { size: 24 });
  noteTouchPinch();
  assert.deepEqual(fontSizeChange(24), { touchSize: 24 });
});
test('pinch size changes affect the touch reader without overwriting desktop size', () => {
  const settings = { ...defaults, size: 19, ...fontSizeChange(31, true) };
  assert.equal(readingPreferences(settings, true).size, 31); assert.equal(readingPreferences(settings, false).size, 19);
  const desktop = { ...settings, ...fontSizeChange(23, false) };
  assert.equal(readingPreferences(desktop, true).size, 31); assert.equal(readingPreferences(desktop, false).size, 23);
  assert.deepEqual(validatePreferences({ touchSize: 31, doubleTapToTurn: true }), { touchSize: 31, doubleTapToTurn: true });
  assert.throws(() => validatePreferences({ touchSize: 200 })); assert.equal(fontSizeChange(200, true).touchSize, 40);
});
test('the temporary player hides after inactivity, remains while scrubbing, and resets on leaving a book', () => {
  const callbacks = new Map(), changes = []; let id = 0;
  const player = temporaryControls({ changed: (value) => changes.push(value), setTimer: (fn, delay) => { assert.equal(delay, 2000); callbacks.set(++id, fn); return id; }, clearTimer: (value) => callbacks.delete(value) });
  player.show(); assert.equal(player.visible, true); player.hold(); assert.equal(callbacks.size, 0);
  player.release(); assert.equal(callbacks.size, 1); player.activity(); assert.equal(callbacks.size, 1);
  [...callbacks.values()][0](); assert.equal(player.visible, false); assert.deepEqual(changes, [true, false]);
  player.show(); player.reset(); assert.equal(player.visible, false); assert.equal(callbacks.size, 0);
});

test('fullscreen docks wait two seconds from the last interaction without a second delay after temporary audio', (t) => {
  const { window } = new JSDOM('<main><header class="reader-top"><button>Menu</button></header><footer class="reader-footer"></footer><div class="reader-dock-edge"></div></main>');
  t.after(() => window.close());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const screen = window.document.querySelector('main'), toggle = readerDocks(screen);
  const hidden = () => screen.classList.contains('docks-hidden');
  toggle(true);
  t.mock.timers.tick(1999); assert.equal(hidden(), false);
  t.mock.timers.tick(1); assert.equal(hidden(), true);
  screen.querySelector('.reader-dock-edge').click();
  assert.equal(hidden(), false);
  screen.querySelector('footer').dispatchEvent(new window.Event('pointerdown'));
  t.mock.timers.tick(3000); assert.equal(hidden(), false);
  window.document.dispatchEvent(new window.Event('pointerup'));
  t.mock.timers.tick(1999); assert.equal(hidden(), false);
  t.mock.timers.tick(1); assert.equal(hidden(), true);
  toggle(false); assert.equal(hidden(), false);
  toggle(true, true); assert.equal(hidden(), true);
  toggle(false); t.mock.timers.tick(2000); assert.equal(hidden(), false);
});

test('page color follows the mobile reader theme and releases the viewport on exit or opt-out', async (t) => {
  const { readerBackground } = await import('../src/reader-background.js');
  const { window } = new JSDOM('<meta name="viewport" content="width=device-width"><meta name="theme-color" content="#f7f5ef"><main hidden></main>');
  t.after(() => window.close());
  const mobile = new window.EventTarget();
  mobile.matches = true;
  window.matchMedia = () => mobile;
  const root = window.document.documentElement, screen = window.document.querySelector('main');
  const [viewport, theme] = window.document.querySelectorAll('meta');
  root.style.setProperty('--surface', '#f7ead1');
  const apply = readerBackground(screen);
  apply(defaults.fillScreenBackground);
  assert.equal(root.dataset.readerEdge, undefined);
  screen.hidden = false; apply(true);
  assert.equal(root.dataset.readerEdge, '#f7ead1');
  assert.equal(viewport.content, 'width=device-width, viewport-fit=cover');
  root.style.setProperty('--surface', '#08090b'); apply(true);
  assert.equal(theme.content, '#08090b');
  assert.equal(root.dataset.readerEdge, '#08090b');
  apply(false); assert.equal(root.dataset.readerEdge, undefined);
  assert.equal(viewport.content, 'width=device-width');
  assert.equal(theme.content, '#f7f5ef');
  apply(true); mobile.matches = false; mobile.dispatchEvent(new window.Event('change'));
  assert.equal(root.dataset.readerEdge, undefined);
  mobile.matches = true; mobile.dispatchEvent(new window.Event('change'));
  assert.equal(root.dataset.readerEdge, '#08090b');
  screen.hidden = true; apply(true); assert.equal(theme.content, '#f7f5ef');
  assert.deepEqual(validatePreferences({ fillScreenBackground: false }), { fillScreenBackground: false });
});
