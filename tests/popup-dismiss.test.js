import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { dismissPopups, dismissOnBackdrop } from '../src/dialog-backdrop.js';

function setup(t) {
  const { window } = new JSDOM(readFileSync(new URL('../index.html', import.meta.url),'utf8'));
  t.after(() => window.close());
  const doc = window.document;
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  dismissPopups(doc);
  return { doc, window };
}

test('click-away works on static and dynamically created menus, but keeps inline disclosures open', t => {
  const { doc, window } = setup(t);
  doc.body.insertAdjacentHTML('beforeend','<details class="book-learning"><summary>Book options</summary><button>Read</button></details>');
  const table = doc.querySelector('.proficiency-data'); table.open = true;
  for (const menu of doc.querySelectorAll('.account-menu, .mobile-library-menu, .library-view-options, .reader-more, .book-learning')) {
    menu.open = true;
    menu.lastElementChild.dispatchEvent(new window.MouseEvent('click',{bubbles:true}));
    assert.ok(menu.open);
    doc.body.click(); assert.ok(!menu.open);
    menu.open = true; doc.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'})); assert.ok(!menu.open);
  }
  assert.ok(table.open);
  const filters = doc.querySelector('#mobile-filters-toggle');
  filters.setAttribute('aria-expanded','true');
  doc.querySelector('#library-filters').click(); assert.equal(filters.getAttribute('aria-expanded'),'true');
  doc.body.click(); assert.equal(filters.getAttribute('aria-expanded'),'false');
});

test('every modal dismisses on a backdrop click while respecting cancellation guards, drags and stacked dialogs', t => {
  const { doc, window } = setup(t);
  const event = (target,type,x) => target.dispatchEvent(new window.MouseEvent(type,{button:0,bubbles:true,clientX:x,clientY:120}));
  for (const dialog of doc.querySelectorAll('dialog')) {
    dialog.open = true;
    dialog.getBoundingClientRect = () => ({ left:40, right:300, top:50, bottom:500 });
    event(dialog,'pointerdown',50); event(dialog,'click',3); assert.ok(dialog.open);
    event(dialog,'pointerdown',3); event(dialog,'pointercancel',3); event(dialog,'click',3); assert.ok(dialog.open);
    dialog.addEventListener('cancel', e => e.preventDefault(), { once: true });
    dismissOnBackdrop(dialog);
    event(dialog,'pointerdown',3); event(dialog,'click',3); assert.ok(dialog.open);
    event(dialog,'pointerdown',3); event(dialog,'click',3); assert.ok(!dialog.open,dialog.id);
  }
  const [parent,child]=doc.querySelectorAll('dialog');
  parent.open=child.open=true;
  event(child,'pointerdown',3); event(child,'click',3);
  assert.ok(parent.open && !child.open);
});
