import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { libraryPinch, pinchLayout } from '../src/library-pinch.js';

test('pinch changes Android cover density only on the library and saves once on release', () => {
  const dom = new JSDOM('<body data-auth="ready"><header id="library-header"></header><main id="library-screen"><div id="books" data-layout="5"></div></main><dialog></dialog>');
  const doc = dom.window.document, grid = doc.querySelector('#books'), saved = [];
  const enable = libraryPinch(grid, value => { saved.push(value); grid.dataset.layout = value; });
  function touch(type, width) {
    const e = new dom.window.Event(type, { cancelable: true, bubbles: true });
    e.touches = width ? [{ clientX: 0, clientY: 0 }, { clientX: width, clientY: 0 }] : [];
    grid.dispatchEvent(e);
    return e.defaultPrevented;
  }
  assert.equal(touch('touchstart', 100), false);
  enable(true);
  assert.equal(touch('touchstart', 100), true);
  touch('touchmove', 109); assert.equal(grid.dataset.layout, '5');
  touch('touchmove', 120); assert.equal(grid.dataset.layout, '4');
  touch('touchmove', 200); assert.equal(grid.dataset.layout, '3');
  assert.deepEqual(saved, []);
  touch('touchend');
  touch('touchstart', 200); touch('touchmove', 50); touch('touchend');
  assert.deepEqual(saved, ['3', '8']);
  touch('touchstart', 100); touch('touchmove', 130); touch('touchcancel');
  assert.equal(grid.dataset.layout, '8');
  doc.querySelector('dialog').open = true;
  assert.equal(touch('touchstart', 100), false);
  doc.querySelector('dialog').open = false;
  grid.parentNode.hidden = true;
  assert.equal(touch('touchstart', 100), false);
  grid.parentNode.hidden = false;
  enable(false);
  assert.equal(touch('touchstart', 100), false);
  assert.equal(pinchLayout(3, 1.3), '3');
  assert.equal(pinchLayout(8, .78), '8');
  dom.window.close();
});
