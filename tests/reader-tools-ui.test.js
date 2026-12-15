import { difficultyPreview } from '../src/difficulty-preview.js';
import { textReports } from '../src/text-errors.js';
import { translationPanel } from '../src/ui-translation.js';
import { sentenceReader } from '../src/sentence-reader.js';
import { trackText } from '../src/text-tracking.js';
import { adjustEpubTiming } from '../src/epub-timing.js';
import { proficiencyPage } from '../src/proficiency.js';
import { yearReviews } from '../src/year-reviews.js';
import { kavitaConnection } from '../src/kavita.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { libraryScreen } from '../src/ui-library.js';
import { deviceSettings } from '../src/ui-device-settings.js';
import { phraseHelp } from '../src/phrase-help.js';
import { offlineDownloads } from '../src/offline-downloads.js';
import { processTasks } from '../src/process-tasks.js';
import { processQueue } from '../src/process-queue.js';
import { getSettings, libraryThemeToggle, saveSettings } from '../src/settings.js';
import { folderAudiobookshelf } from '../src/folder-audiobookshelf.js';
import { pdfOCR } from '../src/pdf-ocr.js';
import { reviewPdfText } from '../src/pdf-review.js';
import { epubNarrationEditor } from '../src/epub-narration.js';
import { narration } from '../src/narration.js';

async function until(check) { for (let i = 0; i < 100; i++) { if (check()) return; await delay(10); } throw new Error('Reader tool did not update'); }
async function browser(t) {
  const dom = new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8'), { url: 'https://langy.test', pretendToBeVisual: true });
  const names = ['window', 'document', 'localStorage', 'navigator', 'Option', 'Node', 'location', 'CustomEvent', 'requestAnimationFrame', 'cancelAnimationFrame', 'FormData'];
  const saved = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])), originalFetch = globalThis.fetch;
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event('close')); };
  t.after(() => { globalThis.fetch = originalFetch; dom.window.close(); for (const [name, descriptor] of saved) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; });
  return dom;
}

test('EPUB tools use the stored edition and open the original scan number for corrections', async t => {
  await browser(t);
  const book = { id: 'scan', format: 'pdf', epubRevision: 'saved' };
  const requests = [], edited = [], sections = [{ key: 'pdf:5', title: 'Page 5' }];
  globalThis.fetch = async path => {
    requests.push(path);
    return Response.json({ state: 'ready', revision: 'ready', selection: { sectionKeys: ['pdf:5'], exclusions: [] },
      sections, section: { key: 'pdf:5', text: 'Chapter 1\nThe river.', headings: [{ from: 0, to: 9 }] } });
  };
  const editor = epubNarrationEditor({ editPage: (...args) => edited.push(args) });
  editor.open(book);
  const form = document.querySelector('#epub-narration-form'), edit = form.querySelector('#epub-edit-page');
  await until(() => !edit.disabled);
  assert.equal(form.querySelector('#epub-edition-note').hidden, false);
  assert.equal(edit.hidden, false);
  form.querySelector('#epub-space-headings').click();
  assert.equal(form.querySelector('#epub-narration-preview p').textContent, 'Chapter 1\n\nThe river.');
  window.confirm = () => false;
  edit.click();
  assert.equal(edited.length, 0);
  window.confirm = () => true;
  edit.click();
  assert.deepEqual(edited, [[book, 5]]);
  assert.deepEqual(requests, ['/api/books/scan/epub-narration']);
  editor.open({ id: 'images', format: 'epub' });
  await until(() => !form.querySelector('#epub-checklist').disabled);
  assert.equal(edit.hidden, true);
  assert.equal(form.querySelector('#epub-edition-note').hidden, true);
});

test('EPUB section selection opens passage exclusions and saves cleanup for the included sections', async (t) => {
  const dom = await browser(t);
  const sections = [{ key: 'first', title: 'First' }, { key: 'skipped', title: 'Interlude' }, { key: 'second', title: 'Second' }];
  const original = 'A2B（你好③）★。';
  const content = { first: original, skipped: 'This section is skipped.', second: '朋友 (Pīnyīn)！' };
  let selection = { sectionKeys: null, exclusions: [] }, submitted;
  globalThis.fetch = async (path, options) => {
    const url = new URL(path, 'https://langy.test');
    assert.equal(url.pathname, '/api/books/epub/epub-narration');
    if (options.method === 'PUT') {
      submitted = JSON.parse(options.body);
      selection = { sectionKeys: submitted.sectionKeys, cleanup: submitted.cleanup, patterns: submitted.patterns,
        exclusions: submitted.exclusions.map((range) => ({ ...range, preview: content[range.key].slice(range.from, range.to) })) };
    }
    const key = url.searchParams.get('key') || sections[0].key;
    return Response.json({ state: 'ready', revision: 'edition', selection, sections, section: { key, text: content[key] } });
  };
  const dialog = document.querySelector('#epub-narration-dialog'), form = dialog.querySelector('form');
  const { section, text } = form.elements;
  const included = form.querySelector('#epub-checklist'), boxes = () => [...included.querySelectorAll('input')];
  const switchTo = name => form.querySelector('#epub-tab-' + name).click();
  const numbers = form.querySelector('[data-epub-cleanup="numerals"]'), latin = form.querySelector('[data-epub-cleanup="latin"]');
  const symbols = form.querySelector('[data-epub-cleanup="symbols"]');
  const preview = form.querySelector('#epub-narration-preview'), cleaned = preview.querySelector('[data-user-content]');
  const submit = () => form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  const editor = epubNarrationEditor({ saved() {} }), book = { id: 'epub', format: 'epub' };
  editor.open(book);
  await until(() => !included.disabled);
  assert.equal(text.disabled, false);
  assert.equal(form.querySelector('#epub-narration-save').disabled, false);
  assert.equal(form.querySelector('#epub-count').textContent, '3 / 3');
  form.querySelector('#epub-scope').click();
  boxes()[1].click();
  form.querySelector('#epub-section-done').click();
  await until(() => !text.disabled);
  assert.deepEqual(Array.from(section.options, (option) => option.value), ['first', 'second']);
  assert.equal(preview.hidden, false);
  assert.equal(cleaned.textContent, original);
  const field = form.querySelector('.exclusion-patterns textarea');
  switchTo('audio');
  numbers.click();
  switchTo('patterns');
  const preset = form.querySelector('.number-rules input[value="[number]"]');
  preset.click();
  assert.equal(field.value, '[number]');
  assert.equal(form.querySelector('#epub-format-actions').hidden, false);
  assert.equal(form.querySelector('#epub-pattern-note').hidden, false);
  assert.equal(numbers.getAttribute('aria-pressed'), 'false');
  assert.equal(numbers.disabled, true);
  field.value += '\n(number)\nPage number';
  field.dispatchEvent(new dom.window.Event('input'));
  assert.equal(form.querySelector('.number-rules input[value="(number)"]').checked, true);
  preset.click();
  assert.equal(field.value, '(number)\nPage number');
  field.value = '[number]';
  field.dispatchEvent(new dom.window.Event('input'));
  assert.equal(preview.hidden, false);
  preset.click();
  assert.equal(cleaned.textContent, original);
  switchTo('audio');
  const passages = form.querySelector('#epub-choose-passage');
  passages.click();
  assert.equal(preview.hidden, true);
  text.setSelectionRange(0, 3);
  text.dispatchEvent(new dom.window.Event('select'));
  form.querySelector('#epub-narration-exclude').click();
  assert.equal(form.querySelector('#epub-narration-selection').textContent, 'A2BRestore passage');
  passages.click();
  assert.equal(cleaned.textContent, '（你好③）★。');
  numbers.click();
  assert.equal(preview.hidden, false);
  assert.equal(cleaned.textContent, '（你好）★。');
  latin.click();
  assert.equal(cleaned.textContent, '（你好）★。');
  symbols.click();
  assert.equal(cleaned.textContent, '你好。');
  symbols.click();
  assert.equal(symbols.getAttribute('aria-pressed'), 'false');
  assert.equal(cleaned.textContent, '（你好）★。');
  symbols.click();
  assert.equal(text.value, original);
  assert.equal(text.selectionStart, 3);

  section.value = 'second';
  section.dispatchEvent(new dom.window.Event('change'));
  await until(() => text.value === content.second && !text.disabled);
  assert.equal(form.querySelector('#epub-narration-selection').hidden, true);
  assert.equal(cleaned.textContent, '朋友 ！');
  assert.equal(numbers.getAttribute('aria-pressed'), 'true');
  submit();
  await until(() => !dialog.open);
  assert.deepEqual(submitted, { revision: 'edition', sectionKeys: ['first', 'second'],
    exclusions: [{ key: 'first', from: 0, to: 3 }], cleanup: ['numerals', 'latin', 'symbols'] });

  const firstOption = boxes()[0];
  editor.open(book);
  assert.equal(boxes()[0], firstOption);
  assert.equal(included.disabled, true);
  await until(() => !text.disabled);
  assert.equal(boxes()[0], firstOption);
  assert.deepEqual(boxes().filter(box => box.checked).map(box => box.value), ['first', 'second']);
  assert.equal(symbols.getAttribute('aria-pressed'), 'true');
  assert.equal(cleaned.textContent, original);
  switchTo('audio');
  assert.equal(cleaned.textContent, '你好。');
  form.querySelector('#epub-narration-reset').click();
  assert.equal(cleaned.textContent, original);
  for (const button of [numbers, latin, symbols]) assert.equal(button.getAttribute('aria-pressed'), 'false');
  submit();
  await until(() => !dialog.open);
  assert.deepEqual(submitted, { revision: 'edition', sectionKeys: sections.map(({ key }) => key), exclusions: [], cleanup: [] });
});

test('EPUB section picker filters ranges, skips omitted sections and protects stale selections', async t => {
  const { window } = await browser(t);
  const sections = ['Day 1', 'Interlude', 'Day 2', 'Day 3', 'Notes'].map((title, i) => ({ title, key: 's' + i }));
  globalThis.fetch = async path => {
    const key = new URL(path, 'https://langy.test').searchParams.get('key') || 's0';
    return Response.json({ state: 'ready', revision: 'edited', outdated: true, sections,
      selection: { sectionKeys: null, exclusions: [] }, section: { key, text: 'Text ' + key } });
  };
  const editor = epubNarrationEditor({ saved() {} });
  editor.open({ id: 'edited', format: 'epub' });
  const get = id => document.querySelector('#epub-' + id);
  await until(() => !get('checklist').disabled);
  assert.equal(get('sections').hidden, false);
  assert.equal(get('narration-save').disabled, true);
  const search = value => {
    get('section-search').value = value;
    get('section-search').dispatchEvent(new window.Event('input'));
  };
  search('no matches');
  assert.equal(get('no-results').hidden, false);
  search('DAY');
  const boxes = get('checklist').querySelectorAll('input');
  boxes[0].click();
  boxes[3].dispatchEvent(new window.MouseEvent('click', { shiftKey: true, bubbles: true }));
  assert.equal(get('count').textContent, '3 / 5');
  assert.equal(get('narration-all').indeterminate, true);
  get('section-done').click();
  const text = get('narration-form').elements.text;
  await until(() => !text.disabled);
  assert.equal(get('prev').disabled, true);
  get('next').click();
  await until(() => text.value === 'Text s2');
  get('next').click();
  await until(() => text.value === 'Text s3');
  assert.equal(get('next').disabled, true);
  get('prev').click();
  await until(() => text.value === 'Text s2');
  get('scope').click();
  assert.equal(get('section-search').value, '');
  assert.equal(boxes[1].parentElement.hidden, false);
  get('narration-all').click();
  assert.equal(get('count').textContent, '5 / 5');
  get('narration-all').click();
  assert.equal(get('section-done').disabled, true);
  assert.equal(get('narration-save').disabled, true);
  get('narration-reset').click();
  assert.equal(get('count').textContent, '5 / 5');
  await until(() => text.value === 'Text s0' && !text.disabled);
  get('tab-format').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(get('tab-patterns').getAttribute('aria-selected'), 'true');
  assert.equal(get('patterns').hidden, false);
  assert.equal(get('audio').hidden, true);
  const formula = get('patterns').querySelector('textarea');
  formula.value = 'X'.repeat(101);
  formula.dispatchEvent(new window.Event('input'));
  get('tab-audio').click();
  assert.equal(get('narration-save').disabled, true);
  assert.equal(document.querySelector('.epub-messages .form-error').hidden, false);
  get('narration-reset').click();
  assert.equal(formula.value, '');
  assert.equal(get('narration-save').disabled, false);
  get('narration-dialog').close();
  editor.open({ id: 'edited', format: 'epub' }, { fromAudio: true });
  await until(() => !get('checklist').disabled);
  assert.equal(get('tab-audio').getAttribute('aria-selected'), 'true');
});

test('EPUB title editing separates repeated words, persists per section and restores automatic detection', async t => {
  const dom = await browser(t);
  let selection = { sectionKeys: null, exclusions: [] }, savedOptions;
  const source = '1 我是猫我是猫。我一岁了。';
  globalThis.fetch = async (path, options = {}) => {
    if (options.method === 'PUT') selection = JSON.parse(options.body);
    return Response.json({ state: 'ready', revision: 'a', selection, sections: [{ key: 'one', title: '1' }],
      section: { key: 'one', text: source, headings: [{ from: 0, to: 1 }] } });
  };
  const editor = epubNarrationEditor({ saved(book, options) { savedOptions = options; } });
  const form = document.querySelector('#epub-narration-form');
  const button = id => form.querySelector('#epub-' + id);
  const open = async () => { editor.open({ id: 'test' }); await until(() => !button('choose-title').disabled); };
  const save = async () => {
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !form.closest('dialog').open);
  };
  await open();
  button('choose-title').click();
  assert.ok(button('narration-save').disabled);
  form.elements.text.setSelectionRange(5, 5);
  form.elements.text.click();
  assert.equal(button('title-sample').textContent, '1 我是猫');
  button('set-title').click();
  assert.ok(button('space-headings').checked);
  assert.equal(form.elements.section.selectedOptions[0].textContent, '1 我是猫');
  assert.equal(button('narration-preview').querySelector('p').textContent, '1 我是猫\n\n我是猫。我一岁了。');
  assert.equal(form.elements.text.value, source);
  await save();
  assert.deepEqual(savedOptions.chapterTitles, { one: { from: 0, to: 5, title: '1 我是猫' } });
  assert.deepEqual(selection.chapterTitles, savedOptions.chapterTitles);
  await open();
  button('tab-audio').click();
  button('detect-headings').click();
  assert.equal(button('heading-preview').querySelector('li').textContent, '1 我是猫');
  button('tab-format').click();
  button('choose-title').click();
  assert.equal(form.elements.text.selectionEnd, 5);
  button('auto-title').click();
  assert.equal(button('narration-preview').querySelector('p').textContent, '1\n\n我是猫我是猫。我一岁了。');
  await save();
  assert.equal(selection.chapterTitles, undefined);
});

test('EPUB chapter detection previews titles and persists until reset', async t => {
  const dom = await browser(t);
  let selection = { sectionKeys: null, exclusions: [] };
  globalThis.fetch = async (path, options = {}) => {
    if (options.method === 'PUT') selection = JSON.parse(options.body);
    return Response.json({ state: 'ready', revision: 'a', selection, sections: [{ key: 'one', title: 'Section 1' }],
      section: { key: 'one', text: 'Chapter 2 More text https://example.com/path', headings: [{ from: 0, to: 9 }] } });
  };
  const editor = epubNarrationEditor({ saved() {} });
  const form = document.querySelector('#epub-narration-form'), detect = form.querySelector('#epub-detect-headings');
  const preview = form.querySelector('#epub-heading-preview');
  const spacing = form.querySelector('#epub-space-headings'), links = form.querySelector('#epub-remove-links');
  const save = () => form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  const open = async () => { editor.open({ id: 'test' }); await until(() => !detect.disabled); };
  await open();
  assert.equal(detect.checked, false);
  spacing.click(); await until(() => !form.elements.text.disabled);
  assert.equal(preview.hidden, false);
  assert.equal(detect.checked,false);
  assert.equal(preview.open, false);
  assert.equal(preview.querySelector('small').textContent, '1');
  links.click();
  assert.equal(form.querySelector('#epub-narration-preview p').textContent,'Chapter 2\n\nMore text https://example.com/path');
  assert.equal(form.elements.text.value,'Chapter 2\nMore text https://example.com/path');
  spacing.click();
  assert.equal(form.elements.text.value,'Chapter 2 More text https://example.com/path');
  spacing.click();
  assert.equal(form.querySelector('#epub-format-actions').hidden,false);
  form.querySelector('#epub-tab-audio').click();
  detect.click();
  assert.equal(form.querySelector('#epub-narration-preview p').textContent,'Chapter 2\n\nMore text');
  assert.equal(preview.hidden, false);
  assert.equal(preview.querySelector('li').textContent, 'Chapter 2');
  assert.equal(form.querySelectorAll('#epub-checklist input:checked').length, 1);
  save(); await until(() => !form.closest('dialog').open);
  assert.equal(selection.detectHeadings, true);
  assert.equal(selection.spaceHeadings,true); assert.equal(selection.removeLinks,true);
  await open();
  assert.equal(detect.checked, true);
  assert.equal(links.checked && spacing.checked,true);
  form.querySelector('#epub-narration-reset').click();
  assert.equal(links.checked || spacing.checked,false);
  assert.equal(form.querySelector('#epub-format-actions').hidden,true);
  assert.equal(detect.checked, false);
  assert.equal(preview.hidden, true);
});

test('rapid successive edits open the requested book and an older refresh cannot reset the newer save', async (t) => {
  const dom = await browser(t); let releaseRefresh, releaseSecond, holdRefresh = false, refreshing = false, savingSecond = false;
  const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; }), secondGate = new Promise((resolve) => { releaseSecond = resolve; });
  const books = ['First book', 'Second book'].map((title, index) => ({ id: String(index + 1), title, author: '', language: 'es', format: 'epub', addedAt: index + 1 }));
  globalThis.fetch = async (path, options = {}) => {
    if (path === '/api/library') {
      if (holdRefresh) { refreshing = true; await refreshGate; }
      return Response.json({ books, categories: [], maxUpload: 1000000, demo: false, storage: { available: false } });
    }
    const id = path.split('/').at(-1), book = books.find((item) => item.id === id);
    assert.equal(options.method, 'PATCH'); assert.ok(book);
    if (id === '2') { savingSecond = true; await secondGate; }
    Object.assign(book, JSON.parse(options.body)); return Response.json(book);
  };
  const ui = libraryScreen({ progress: {}, onRemove() {} });
  t.after(() => { releaseRefresh(); releaseSecond(); ui.dispose(); }); await ui.refresh();
  document.querySelector('[aria-label="Edit First book"]').click();
  const form = document.querySelector('#book-form'); form.elements.series.value = 'First series';
  holdRefresh = true; form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => refreshing && !document.querySelector('#book-dialog').open);
  document.querySelector('[aria-label="Edit Second book"]').click();
  assert.equal(form.elements.title.value, 'Second book'); assert.equal(document.querySelector('#book-submit').disabled, false);
  form.elements.series.value = 'Second series'; form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => savingSecond); releaseRefresh(); await delay(25);
  assert.equal(document.querySelector('#book-dialog').open, true); assert.equal(form.elements.title.value, 'Second book');
  assert.equal(document.querySelector('#book-submit').disabled, true, 'the older save must not unlock the newer submit');
  releaseSecond(); await until(() => !document.querySelector('#book-dialog').open);
  assert.equal(books[0].series, 'First series'); assert.equal(books[1].series, 'Second series');
});

test('PDF review preserves text and undo history while the arrow keys turn pages outside input fields', async (t) => {
  const dom = await browser(t);
  const original = '端午Pīnyīn①２٣Ⅳ\n故事cafe\u0301ñ。', noLatin = '端午①２٣Ⅳ\n故事。', cleaned = '端午\n故事。';
  let saved;
  globalThis.fetch = async (path, options) => {
    if (options.method === 'PUT') { saved = JSON.parse(options.body); return Response.json({ revision: 'updated' }); }
    const page = Number(path.split('=').at(-1)), text = page === 1 ? original : '下一頁。';
    return Response.json({ state: 'ready', revision: 'review', total: 2, excluded: [], page: { number: page, original: text, text, boxes: [] } });
  };
  reviewPdfText({ saved() {} }).open({ id: 'pdf', language: 'zh' });
  const form = document.querySelector('#pdf-review-form'), text = form.elements.text;
  const undo = document.querySelector('#pdf-review-undo'), redo = document.querySelector('#pdf-review-redo');
  const preview = document.querySelector('#pdf-review-preview');
  const press = (target, key, modifiers = {}) => target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }));
  const shortcut = (shiftKey = false) => press(text, 'z', { ctrlKey: true, shiftKey });
  function input(value, inputType = 'insertText') {
    text.dispatchEvent(new dom.window.InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true }));
    text.value = value;
    text.dispatchEvent(new dom.window.InputEvent('input', { inputType, bubbles: true }));
  }
  await until(() => !text.disabled);
  assert.equal(undo.disabled, true);
  text.setSelectionRange(original.length, original.length);
  document.querySelector('#pdf-review-remove-latin').click();
  assert.equal(text.value, noLatin);
  assert.equal(text.selectionStart, noLatin.length);
  document.querySelector('#pdf-review-remove-numerals').click();
  assert.equal(text.value, cleaned);
  shortcut();
  assert.equal(text.value, noLatin);
  assert.equal(redo.disabled, false);

  assert.equal(press(text, 'ArrowRight'), true, 'the textarea keeps its cursor keys');
  assert.equal(press(form.elements.excluded, 'ArrowRight'), true);
  assert.equal(press(preview, 'ArrowRight', { shiftKey: true }), true);
  assert.equal(press(preview, 'ArrowLeft'), true, 'the shortcut stops at page one');
  assert.equal(press(preview, 'ArrowRight'), false);
  await until(() => !text.disabled && form.elements.page.value === '2');
  assert.equal(press(preview, 'ArrowRight'), true, 'the shortcut stops at the last page');
  assert.equal(undo.disabled, true);
  input('第二頁。★12 [12] (34)');
  form.querySelector('.number-rules input[value="[number]"]').click();
  form.querySelector('#pdf-review-remove-symbols').click();
  assert.equal(form.querySelector('#pdf-pattern-preview p').textContent, '第二頁。12 (34)');
  assert.equal(form.querySelector('.exclusion-patterns .pattern-count span').textContent, '1');
  assert.equal(text.value, '第二頁。12 [12] (34)');
  const outside = form.querySelector('.number-rules input[value="outside(number)"]');
  outside.click();
  assert.equal(form.querySelector('#pdf-pattern-preview p').textContent, '第二頁。 (34)');
  assert.deepEqual([...form.querySelectorAll('.pattern-samples del')].map((el) => el.textContent), ['12', '[12]']);
  assert.equal(form.querySelector('#pdf-review-remove-numerals').disabled, true);
  outside.click();
  assert.equal(press(preview, 'ArrowLeft'), false);
  await until(() => !text.disabled && form.elements.page.value === '1');
  shortcut(true);
  assert.equal(text.value, cleaned);
  text.dispatchEvent(new dom.window.CompositionEvent('compositionstart'));
  input(cleaned + 'r', 'insertCompositionText');
  input(cleaned + '人', 'insertCompositionText');
  text.dispatchEvent(new dom.window.CompositionEvent('compositionend'));
  shortcut();
  assert.equal(text.value, cleaned, 'one undo reverses the whole IME composition');
  redo.click();
  assert.equal(text.value, cleaned + '人');
  document.querySelector('#pdf-review-original').click();
  assert.equal(text.value, original);
  text.dispatchEvent(new dom.window.InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true }));
  assert.equal(text.value, cleaned + '人');
  undo.click();
  input(cleaned + '們');
  assert.equal(redo.disabled, true, 'new typing clears the redo history');
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => !document.querySelector('#pdf-review-dialog').open);
  assert.equal(press(preview, 'ArrowRight'), true);
  assert.deepEqual(saved.edits.sort((a, b) => a.page - b.page), [{ page: 1, text: cleaned + '們' }, { page: 2, text: '第二頁。12 [12] (34)' }]);
  assert.deepEqual(saved.patterns, ['[number]']);
});

test('Analysis & audio shows the saved summary and file size before details arrive', async (t) => {
  await browser(t);
  const details = Promise.withResolvers();
  const learning = { state: 'ready', counts: { words: 48 }, lemmaCount: 12, wordCount: 48, reading: { band: 'Intermediate' } };
  const book = { id: 'one', title: 'Story', author: '', language: 'es', format: 'epub', bytes: 1572864, learning };
  globalThis.fetch = async (path) => {
    if (path === '/api/library') return Response.json({ books: [book], categories: [], demo: false });
    if (path === '/api/books/one/learning') {
      await details.promise;
      return Response.json({ analysis: { ...learning, counts: { words: 51 } }, chapters: [], narration: { audio: { state: 'missing' } } });
    }
    if (path.endsWith('/recordings')) return Response.json({ available: true, recordings: [] });
    if (path.endsWith('/ivoox')) return Response.json({ job: null });
    if (path.endsWith('/audiobookshelf')) return Response.json({ connected: false });
    throw new Error('Unexpected path ' + path);
  };
  const ui = libraryScreen({ progress: {}, onRemove() {} });
  t.after(() => { details.resolve(); ui.dispose(); });
  await ui.refresh();
  document.querySelector('[aria-label="Analysis and audio for Story"]').click();
  assert.equal(document.querySelector('#learning-file-size').hidden, false);
  assert.equal(document.querySelector('#learning-epub-download[download]').pathname, '/api/books/one/download.epub');
  assert.equal(document.querySelector('#learning-file-size').textContent, 'File size: 1.5 MiB · EPUB');
  assert.equal(document.querySelector('#learning-word-count').textContent, '48 words');
  assert.equal(document.querySelector('#generate-book-audio').disabled, false, 'saved selected word count is enough before details arrive');
  assert.match(document.querySelector('#learning-estimate').textContent, /Intermediate/u);
  await until(() => !document.querySelector('#upload-audio-form').hidden);
  assert.match(document.querySelector('#learning-stats').textContent, /12 unique lemmas/u);
  details.resolve();
  await until(() => document.querySelector('#learning-word-count').textContent === '51 words');
  assert.equal(document.querySelector('#generate-book-audio').disabled, true, 'authoritative empty chapter selection takes precedence');
  document.querySelector('#learning-dialog').close();
  await ui.refresh();
});

test('Analysis & audio reveals ready controls while an unrelated iVoox request remains pending; empty Uncategorized is hidden', async (t) => {
  const dom = await browser(t); let release, books = [{ id: 'book', title: 'My book', author: '', language: 'es', format: 'epub', bytes: 2 * 1024 ** 2, categoryId: 'folder', addedAt: 1 }], ocrJob = { state: 'queued', notice: 'Waiting for the OCR worker' };
  const held = new Promise((resolve) => { release = resolve; });
  globalThis.fetch = async (path) => {
    if (path === '/api/library') return Response.json({ books, categories: [{ id: 'folder', name: 'Spanish' }], maxUpload: 1000000, demo: false, storage: { available: false }, vocabulary: { byLanguage: [] } });
    if (path === '/api/books/book/learning') return Response.json({ analysis: { state: 'ready', wordCount: 20, lemmaCount: 5, reading: { state: 'ready', band: 'Intermediate' }, counts: { words: 20 } }, chapters: [], narration: { audio: { state: 'missing' } } });
    if (path === '/api/books/book/recordings') return Response.json({ available: true, recordings: [] });
    if (path === '/api/books/book/ocr') return Response.json({ available: true, languages: ['spa'], job: ocrJob });
    if (path === '/api/books/book/ivoox') { await held; return Response.json({ job: null }); }
    if (path === '/api/settings/audiobookshelf') return Response.json({ connected: false });
    throw new Error('Unexpected path ' + path);
  };
  const ui = libraryScreen({ progress: {}, onRemove() {} }); t.after(() => ui.dispose()); await ui.refresh();
  assert.equal([...document.querySelectorAll('#categories button')].some((item) => item.textContent.includes('Uncategorized')), false);
  assert.equal([...document.querySelectorAll('#mobile-category option')].some((item) => item.value === 'uncategorized'), false);
  document.querySelector('[aria-label="Analysis and audio for My book"]').click();
  const size = document.querySelector('#learning-file-size');
  assert.equal(size.hidden, false);
  assert.equal(size.textContent, 'File size: 2 MiB · EPUB');
  await until(() => !document.querySelector('#upload-audio-form').hidden && document.querySelector('#learning-stats').textContent.includes('5 unique lemmas'));
  assert.equal(document.querySelector('#find-similar-books').disabled, false, 'slow import status must not block vocabulary tools');
  release(); await delay(20); document.querySelector('#learning-dialog').close();
  books[0].categoryId = ''; books[0].format = 'pdf'; delete books[0].bytes; await ui.refresh();
  document.querySelector('[aria-label="Analysis and audio for My book"]').click();
  assert.equal(size.hidden, true, 'older offline snapshots must not show the previous file size');
  assert.equal(document.querySelector('#learning-epub-download').hidden, true);
  assert.equal(document.querySelector('#learning-epub-download').hasAttribute('href'), false);
  assert.equal(document.querySelector('[data-book="book"] .book-learning a[download]'), null);
  document.querySelector('#learning-dialog').close();
  assert.equal([...document.querySelectorAll('#categories button')].some((item) => item.textContent.includes('Uncategorized')), true);
  window.dispatchEvent(new dom.window.CustomEvent('langy-open-process', { detail: { kind: 'ocr', bookId: 'book' } }));
  await until(() => document.querySelector('#ocr-dialog').open && document.querySelector('#ocr-progress').textContent.includes('Waiting for the OCR worker'));
  assert.equal(document.querySelector('#learning-dialog').open, false, 'OCR Details opens the scan status instead of unrelated audio tools');
  document.querySelector('#ocr-dialog').close();
  ocrJob = { state: 'ready', inPlace: true, book: { id: 'book' }, pages: 51, textPages: 51, recognizedCharacters: 0, scannedPages: 51, skippedPages: 0 };
  window.dispatchEvent(new dom.window.CustomEvent('langy-open-process', { detail: { kind: 'ocr', bookId: 'book' } }));
  await until(() => document.querySelector('#ocr-progress').textContent.includes('0 new characters recognized'));
  assert.match(document.querySelector('#ocr-progress').textContent, /51\/51 pages have text.*0 new characters recognized.*51 pages scanned/u);
  await delay(0); document.querySelector('#ocr-dialog').close();
});

test('Devices displays OPDS connection independently of slow progress sync', async (t) => {
  await browser(t); let release;
  const held = new Promise((resolve) => { release = resolve; });
  globalThis.fetch = async (path) => {
    if (path === '/api/settings/audiobookshelf') return Response.json({ configurable: false, connected: false });
    if (path === '/api/settings/opds') return Response.json({ available: true, path: '/opds', authenticated: true, username: 'reader' });
    if (path === '/api/settings/sync') { await held; return Response.json({ available: true, deviceAvailable: true, path: '/kosync', username: 'reader' }); }
    throw new Error('Unexpected path');
  };
  const ui = deviceSettings(), loaded = ui.load();
  await until(() => !document.querySelector('#opds-connection').hidden);
  assert.equal(document.querySelector('#sync-connection').hidden, true); assert.match(document.querySelector('#opds-url').value, /\/opds$/u);
  release(); await loaded; assert.equal(document.querySelector('#sync-connection').hidden, false);
});

test('PDF OCR offers Spanish and Portuguese beyond account preferences and submits both languages', async (t) => {
  const dom = await browser(t);
  let submitted;
  globalThis.fetch = async (_path, options) => {
    if (options.method === 'POST') {
      submitted = JSON.parse(options.body);
      return Response.json({ id: 'scan', state: 'queued' });
    }
    return Response.json({ available: true, languages: ['chi_sim', 'spa', 'por', 'eng'] });
  };
  const ui = pdfOCR({ changed() {}, readingLanguages: () => ['en'] });
  t.after(() => ui.dispose());
  ui.show({ id: 'book', title: 'Leitura', language: 'pt-BR', format: 'pdf' });
  const picker = document.querySelector('#ocr-languages');
  await until(() => picker.options.length);
  assert.deepEqual([...picker.options].map(option => option.value), ['por', 'eng', 'chi_sim', 'spa']);
  assert.deepEqual([...picker.selectedOptions].map(option => option.value), ['por']);
  const headers = document.querySelector('#ocr-layout [data-layout-headers]');
  assert.equal(headers.value, 'off');
  assert.deepEqual([...headers.options].map(option => option.value), ['off', 'separate', 'remove']);
  headers.value = 'separate';
  picker.querySelector('[value="spa"]').selected = true;
  document.querySelector('#ocr-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => !document.querySelector('#ocr-dialog').open);
  assert.deepEqual(submitted.languages, ['por', 'spa']);
  assert.equal(submitted.headerMode, 'separate');
  assert.equal(submitted.turns, undefined);
});

test('OCR validation returns to Scan and leaves layout selections intact', async t => {
  await browser(t);
  globalThis.fetch = async () => Response.json({ available: true, languages: ['spa'] });
  const ui = pdfOCR({ changed() {} });
  t.after(() => ui.dispose());
  ui.show({ id: 'scan', title: 'Un libro', format: 'pdf', language: 'es' });
  const submit = document.querySelector('#ocr-submit');
  await until(() => !submit.disabled);
  document.querySelector('#ocr-languages').selectedIndex = -1;
  document.querySelector('#ocr-tab-layout').click();
  const sections = document.querySelector('#ocr-layout [data-layout-sections]');
  sections.checked = true;
  assert.equal(document.querySelector('#ocr-scan').hidden, true);
  submit.click();
  assert.equal(document.querySelector('#ocr-scan').hidden, false);
  assert.equal(document.querySelector('#ocr-tab-scan').getAttribute('aria-selected'), 'true');
  assert.equal(document.querySelector('#ocr-layout-panel').hidden, true);
  assert.equal(sections.checked, true);
  document.querySelector('#ocr-dialog').close();
});

test('retrying OCR without opening Layout keeps the saved per-page rotations', async t => {
  await browser(t);
  let submitted;
  globalThis.fetch = async (_path, options = {}) => {
    if (options.method === 'POST') {
      submitted = JSON.parse(options.body);
      return Response.json({ state: 'queued' });
    }
    return Response.json({ available: true, languages: ['spa'], job: { state: 'error', turns: '103' } });
  };
  const ui = pdfOCR({ changed() {} });
  t.after(() => ui.dispose());
  ui.show({ id: 'retry', title: 'Un libro', format: 'pdf', language: 'es' });
  const submit = document.querySelector('#ocr-submit');
  await until(() => !submit.disabled);
  assert.equal(document.querySelector('#ocr-layout-panel').hidden, true);
  submit.click();
  await until(() => submitted && !document.querySelector('#ocr-dialog').open);
  assert.equal(submitted.turns, '103');
  assert.equal(submitted.rotate, false);
});

test('submitting OCR closes its dialog only after queue acceptance, while Details and rejected submissions remain open', async (t) => {
  const dom = await browser(t); let job = null, reject = false, posts = 0;
  globalThis.fetch = async (_path, options = {}) => {
    if (options.method === 'POST') { posts++; if (reject) return Response.json({ error: 'Choose an installed OCR language.' }, { status: 422 }); job = { id: 'scan', state: 'queued' }; return Response.json(job); }
    return Response.json({ available: true, languages: ['spa'], job });
  };
  const ui = pdfOCR({ changed() {} }); t.after(() => ui.dispose());
  const book = { id: 'one', title: 'A PDF', format: 'pdf', language: 'es' };
  ui.show(book); await until(() => !document.querySelector('#ocr-submit').disabled);
  document.querySelector('#ocr-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => !document.querySelector('#ocr-dialog').open); assert.equal(posts, 1);
  ui.show(book); await until(() => document.querySelector('#ocr-progress').textContent.includes('queued'));
  assert.equal(document.querySelector('#ocr-dialog').open, true, 'opening Details for active work must remain useful');
  document.querySelector('#ocr-dialog').close(); job = null; reject = true;
  ui.show(book); await until(() => !document.querySelector('#ocr-submit').disabled);
  document.querySelector('#ocr-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => document.querySelector('#ocr-error').textContent.includes('installed OCR language'));
  assert.equal(document.querySelector('#ocr-dialog').open, true); document.querySelector('#ocr-dialog').close();
});

test('cover imports close immediately, allow another book to be edited, and preserve quick failures in Process queue', async (t) => {
  const dom = await browser(t); processTasks.setAccount('cover-dialog-reader'); processTasks.clearFinished();
  let release, fail = false, imports = 0;
  const held = new Promise((resolve) => { release = resolve; });
  const books = ['one', 'two'].map((id) => ({ id, title: id === 'one' ? 'First book' : 'Second book', author: '', language: 'es', format: 'epub', addedAt: 1 }));
  globalThis.fetch = async (path, options = {}) => {
    if (path === '/api/library') return Response.json({ books, categories: [], maxUpload: 1000000, demo: false, storage: { available: false } });
    assert.equal(path, '/api/books/one/cover'); imports++;
    assert.equal(JSON.parse(options.body).url, 'https://images.example.org/cover.png');
    if (fail) return Response.json({ error: 'Image could not be decoded.' }, { status: 422 });
    await held; return Response.json({ ...books[0], thumbnailType: 'image/png', coverRevision: 'updated' });
  };
  const ui = libraryScreen({ progress: {}, onRemove() {} }); t.after(() => { release(); ui.dispose(); processTasks.clearFinished(); }); await ui.refresh();
  document.querySelector('[aria-label="Edit First book"]').click();
  document.querySelector('[name=coverUrl]').value = 'https://images.example.org/cover.png';
  document.querySelector('#book-import-cover').click();
  assert.equal(document.querySelector('#book-dialog').open, false); assert.equal(imports, 1);
  assert.equal(processTasks.snapshot().tasks.find((job) => job.kind === 'cover')?.title, 'First book');
  document.querySelector('[aria-label="Edit Second book"]').click();
  document.querySelector('#book-form [name=author]').value = 'An unsaved author'; release();
  await until(() => !processTasks.snapshot().tasks.some((job) => job.kind === 'cover' && job.state === 'running'));
  assert.equal(document.querySelector('#book-dialog').open, true);
  assert.equal(document.querySelector('#book-form [name=title]').value, 'Second book');
  assert.equal(document.querySelector('#book-form [name=author]').value, 'An unsaved author');
  document.querySelector('#book-dialog').close(); fail = true;
  document.querySelector('[aria-label="Edit First book"]').click();
  document.querySelector('[name=coverUrl]').value = 'https://images.example.org/cover.png'; document.querySelector('#book-import-cover').click();
  await until(() => processTasks.snapshot().tasks.some((job) => job.kind === 'cover' && job.state === 'failed'));
  assert.equal(document.querySelector('#book-dialog').open, false);
  assert.match(processTasks.snapshot().tasks.find((job) => job.state === 'failed').detail, /could not be decoded/u);
});

test('saving a selected cover saves edited series metadata first and closes while its image is importing', async (t) => {
  const dom = await browser(t); processTasks.setAccount('save-cover-reader'); processTasks.clearFinished();
  let release, saved, calls = [];
  const held = new Promise((resolve) => { release = resolve; });
  let book = { id: 'one', title: 'Original title', author: '', language: 'es', languages: [], format: 'epub', addedAt: 1 };
  globalThis.fetch = async (path, options = {}) => {
    if (path === '/api/library') return Response.json({ books: [book], categories: [], maxUpload: 1000000, demo: false, storage: { available: false } });
    calls.push(path);
    if (path === '/api/books/one') { saved = JSON.parse(options.body); book = { ...book, ...saved }; return Response.json(book); }
    assert.equal(path, '/api/books/one/cover'); await held; return Response.json(book);
  };
  const ui = libraryScreen({ progress: {}, onRemove() {} }); t.after(() => { release(); ui.dispose(); processTasks.clearFinished(); }); await ui.refresh();
  document.querySelector('[aria-label="Edit Original title"]').click(); const fields = document.querySelector('#book-form').elements;
  fields.title.value = 'Saved title'; fields.series.value = 'My series'; fields.series.dispatchEvent(new dom.window.Event('input')); fields.seriesIndex.value = '2.5'; fields.coverUrl.value = 'https://images.example.org/cover.png';
  document.querySelector('#book-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => !document.querySelector('#book-dialog').open);
  assert.deepEqual(calls, ['/api/books/one', '/api/books/one/cover']); assert.equal(saved.title, 'Saved title'); assert.equal(saved.series, 'My series'); assert.equal(saved.seriesIndex, '2.5');
  assert.equal(processTasks.snapshot().tasks.find((job) => job.kind === 'cover')?.title, 'Saved title');
  release(); await until(() => !processTasks.snapshot().tasks.some((job) => job.kind === 'cover' && job.state === 'running'));
});

test('author sorting respects the active category and keeps titles in natural order and blank authors last', async (t) => {
  const dom = await browser(t);
  const books = [
    { id: 'outside', title: 'Another book', author: 'Bruno', categoryId: 'other' },
    { id: 'last', title: 'A story', author: 'Zélia', starredAt: 2 },
    { id: 'ten', title: 'Historia 10', author: ' Álvaro ' },
    { id: 'two', title: 'Historia 2', author: 'álvaro' },
    { id: 'unknown', title: 'Anonymous', author: '  ' },
  ].map(book => ({ categoryId: 'stories', language: 'es', format: 'epub', addedAt: 1, ...book }));
  const categories = [{ id: 'stories', name: 'Stories' }, { id: 'other', name: 'Other' }];
  globalThis.fetch = async () => Response.json({ books, categories, maxUpload: 1000000, demo: false, storage: { available: false } });
  const ui = libraryScreen({ progress: {}, onRemove() {} });
  t.after(() => ui.dispose());
  await ui.refresh();
  const visible = () => [...document.querySelectorAll('#books .book-card')].map(node => node.dataset.book);
  const change = (selector, value) => {
    const select = document.querySelector(selector);
    select.value = value;
    select.dispatchEvent(new dom.window.Event('change'));
  };
  document.querySelector('#categories .rail-item').click();
  change('#book-sort', 'author');
  assert.deepEqual(visible(), ['two', 'ten', 'last', 'unknown']);
  change('#book-sort', 'author-desc');
  assert.deepEqual(visible(), ['last', 'two', 'ten', 'unknown']);
  change('#mobile-category', 'other');
  assert.deepEqual(visible(), ['outside']);
  change('#mobile-category', 'all');
  assert.deepEqual(visible(), ['last', 'outside', 'two', 'ten', 'unknown']);
});

test('series controls filter the visible library and show numeric sequence order across folders', async (t) => {
  const dom = await browser(t);
  const books = [
    { id: 'ten', title: 'Tenth', series: 'Stories', seriesIndex: 10, starredAt: 1 },
    { id: 'two', title: 'Second', series: 'Stories', seriesIndex: 2, categoryId: 'folder' },
    { id: 'half', title: 'Prequel', series: 'Stories', seriesIndex: 0.5 },
    { id: 'alone', title: 'Standalone' },
    { id: 'hidden', title: 'Hidden shared book', series: 'Hidden series', sharedWithMe: true, canEdit: false },
  ].map((book) => ({ ...book, author: '', language: 'es', format: 'epub', addedAt: 1 }));
  globalThis.fetch = async () => Response.json({ books, categories: [{ id: 'folder', name: 'A folder' }], maxUpload: 1000000, demo: false, storage: { available: false } });
  const ui = libraryScreen({ progress: {}, onRemove() {}, preferences: () => ({ showSharedBooks: false }) }); t.after(() => ui.dispose()); await ui.refresh();
  const filter = document.querySelector('#book-series-filter');
  assert.equal([...filter.options].some((option) => option.text === 'Hidden series'), false);
  filter.value = 'series:stories'; filter.dispatchEvent(new dom.window.Event('change'));
  assert.equal(document.querySelector('#book-sort').value, 'series');
  assert.deepEqual([...document.querySelectorAll('#books .book-card')].map((node) => node.dataset.book), ['half', 'two', 'ten']);
  assert.match(document.querySelector('[data-book=half] .book-series').textContent, /Book 0\.5/u);
  filter.value = 'none'; filter.dispatchEvent(new dom.window.Event('change'));
  assert.deepEqual([...document.querySelectorAll('#books .book-card')].map((node) => node.dataset.book), ['alone']);
  filter.value = ''; filter.dispatchEvent(new dom.window.Event('change'));
  document.querySelector('#search').value = 'Stories'; document.querySelector('#search').dispatchEvent(new dom.window.Event('input'));
  assert.equal(document.querySelectorAll('#books .book-card').length, 3);
});

test('completed OCR refreshes library metadata once even when its status dialog has closed', async (t) => {
  let queue; t.after(() => queue?.dispose());
  const dom = await browser(t); let notifications = 0, reads = 0;
  let jobs = [{ id: 'ocr:one', kind: 'ocr', label: 'Scan PDF with OCR', state: 'running', bookId: 'one' }];
  const changed = () => { notifications++; }; window.addEventListener('langy-library-changed', changed);
  globalThis.fetch = async () => { reads++; return Response.json({ accountId: 'ocr-completion-reader', jobs }); };
  queue = processQueue(); queue.setAccount('ocr-completion-reader'); await until(() => reads > 0);
  await delay(20); jobs = [{ ...jobs[0], state: 'completed' }]; window.dispatchEvent(new dom.window.CustomEvent('langy-processes-changed'));
  await until(() => notifications === 1); const before = reads;
  window.dispatchEvent(new dom.window.CustomEvent('langy-processes-changed')); await until(() => reads > before); assert.equal(notifications, 1);
  window.removeEventListener('langy-library-changed', changed);
});

test('text selection offers icon-only bookmark and explain actions and aborts stale explanations', async (t) => {
  const dom = await browser(t), root = document.createElement('article'); root.innerHTML = '<p>La viajera tenía muchas ganas de leer esta historia.</p>'; document.body.append(root);
  dom.window.Range.prototype.getBoundingClientRect = () => ({ left: 30, top: 100, bottom: 125 });
  const calls = []; let selected = 0, pending;
  const ui = phraseHelp({ book: () => ({ id: 'book', language: 'es', languages: ['es', 'pt'] }), preferences: () => ({ translationLanguage: 'en', languageDefaultsMode: 'per-language', languageDefaults: { es: { translationLanguage: 'pt' }, pt: { translationLanguage: 'es' } } }), onSelection() { selected++; },
    async request(path, options) { calls.push({ path, ...options }); return pending ? await pending : { text: 'Significa estar com muita vontade de ler.' }; } });
  const unbind = ui.bind(root); t.after(unbind);
  const range = document.createRange(); range.setStart(root.firstChild.firstChild, 17); range.setEnd(root.firstChild.firstChild, 28); const selection = document.getSelection(); selection.removeAllRanges(); selection.addRange(range); document.dispatchEvent(new dom.window.Event('selectionchange'));
  await until(() => !document.querySelector('#phrase-help').hidden);
  assert.equal(calls.length, 0, 'selection itself must not spend tokens'); assert.equal(selected, 1);
  const actions = [...document.querySelectorAll('#phrase-help button:not([hidden])')];
  assert.deepEqual(actions.map((button) => button.getAttribute('aria-label')), ['Bookmark selection', 'Explain phrase']);
  assert.ok(actions.every((button) => button.querySelector('[data-lucide]') && button.textContent.trim() === ''));
  assert.equal(document.querySelector('.phrase-response').hidden, true);
  document.querySelector('[data-explain-phrase]').click(); await until(() => document.querySelector('[data-phrase-answer]').textContent.includes('Significa'));
  assert.equal(calls[0].path, '/api/ai/phrase'); assert.equal(calls[0].body.translationLanguage, 'pt'); assert.ok(calls[0].body.context.includes(calls[0].body.phrase));
  root.setAttribute('lang', 'pt'); ui.clear(); document.dispatchEvent(new dom.window.Event('selectionchange')); await until(() => !document.querySelector('#phrase-help').hidden);
  document.querySelector('[data-explain-phrase]').click(); await until(() => calls.length === 2);
  assert.equal(calls[1].body.language, 'pt'); assert.equal(calls[1].body.translationLanguage, 'es', 'the phrase language chooses its override even when the primary book language differs');
  let resolve; pending = new Promise((done) => { resolve = done; }); document.querySelector('[data-explain-phrase]').click(); await delay(0);
  ui.clear(); assert.equal(calls.at(-1).signal.aborted, true); resolve({ text: 'Late answer' }); await delay(0); assert.equal(document.querySelector('#phrase-help').hidden, true); assert.equal(document.querySelector('[data-phrase-answer]').textContent, '');
});

test('a touch passage stays highlighted during extension and can be bookmarked after the browser selection collapses', async (t) => {
  const dom = await browser(t), viewer = document.querySelector('#viewer'), root = document.createElement('p');
  root.textContent = 'A quiet harbor at sunset.'; viewer.append(root);
  const node = root.firstChild;
  viewer.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 450 });
  dom.window.Range.prototype.getBoundingClientRect = () => ({ left: 30, top: 100, bottom: 125, height: 25 });
  document.caretPositionFromPoint = () => ({ offsetNode: node, offset: 21 });
  let bookmarked;
  const ui = phraseHelp({ book: () => ({ id: 'book', language: 'en' }), preferences: () => ({}), roots: () => [root],
    onBookmark(_range, text) { bookmarked = text; return true; } });
  const remove = ui.bind(root);
  t.after(remove);
  const gesture = ui.selectPassage({ node, index: 2, word: 'quiet' });
  assert.equal(ui.touchSelected, true);
  assert.equal(document.querySelector('#phrase-help').hidden, true);
  gesture.extend({ x: 195, y: 110 }, { node, index: 18, word: 'sunset' });
  gesture.finish();
  assert.equal(document.querySelector('#phrase-help').hidden, false);
  assert.equal(document.querySelector('#selection-handles').hidden, false);
  document.getSelection().removeAllRanges();
  document.querySelector('[data-bookmark-selection]').click();
  assert.equal(bookmarked, 'quiet harbor at sunset');
  assert.equal(ui.touchSelected, false);
  assert.equal(document.querySelector('#selection-handles').hidden, true);
});

test('library PDF tools find editable PDFs in covers-only view, independent of filters', async (t) => {
  const dom = await browser(t);
  const books = [
    { id: 'mine', title: 'Los días', author: 'María', language: 'es', format: 'pdf', canEdit: true },
    { id: 'received', title: 'Shared', author: 'María', language: 'es', format: 'pdf', canEdit: false, sharedWithMe: true },
    { id: 'other', title: 'Novel', author: 'María', language: 'es', format: 'epub', canEdit: true },
  ];
  let demo = false;
  globalThis.fetch = async path => {
    if (path === '/api/library') return Response.json({ books, categories: [], demo, storage: { available: false } });
    if (path === '/api/books/mine/ocr') return Response.json({ available: true, languages: ['spa'] });
    throw new Error('Unexpected path ' + path);
  };
  const ui = libraryScreen({ progress: {}, onRemove() {}, preferences: () => ({ coversOnly: true, libraryFormat: 'epub' }) });
  t.after(() => ui.dispose());
  await ui.refresh();
  const picker = document.querySelector('#pdf-picker'), trigger = document.querySelector('#library-pdf-tools');
  assert.ok(trigger.closest('#library-rail'));
  assert.equal(document.querySelector('.view-menu [aria-controls="pdf-picker"]'), null);
  assert.equal(trigger.hidden, false);
  trigger.click();
  assert.equal(picker.open, true);
  const search = document.querySelector('#pdf-picker-search');
  search.value = 'missing'; search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(document.querySelector('#pdf-picker-empty').hidden, false);
  search.value = 'MARÍA'; search.dispatchEvent(new dom.window.Event('input'));
  const options = picker.querySelectorAll('#pdf-picker-books button');
  assert.equal(options.length, 1);
  options[0].click();
  assert.equal(picker.open, false);
  assert.equal(document.querySelector('#ocr-book-title').textContent, 'Los días');
  document.querySelector('#ocr-dialog').close();
  demo = true; await ui.refresh();
  assert.equal(trigger.hidden, true);
  assert.equal(document.querySelector('#mobile-pdf-tools').hidden, true);
});

test('format and shared-book filters combine, persist in preferences and expose completed OCR labels', async (t) => {
  const dom = await browser(t); let preferences = { quietLibrary: true, showSharedBooks: true }, saved;
  const books = [{ id: 'own', title: 'Own shared book', author: '', language: 'es', format: 'pdf', ocrComplete: true, epubRevision: 'reviewed', shared: true, sharedWithMe: false, canEdit: true },
    { id: 'theirs', title: 'Received shared book', author: '', language: 'es', format: 'epub', shared: true, sharedWithMe: true, canEdit: false }];
  globalThis.fetch = async (path) => {
    if (path === '/api/library') return Response.json({ books, categories: [], sharingAvailable: true, maxUpload: 1000000, demo: false, storage: { available: false } });
    throw new Error('Unexpected path ' + path);
  };
  const progress = { own: {target:2,percent:0.25} };
  const ui = libraryScreen({ progress, onRemove() {}, preferences: () => preferences, changePreferences(value) { saved = value; preferences = { ...preferences, ...value }; } }); t.after(() => ui.dispose()); await ui.refresh();
  assert.equal(document.querySelector('#shared-books-control').hidden, false); assert.equal(document.querySelectorAll('#books .book-card').length, 2);
  assert.equal(document.querySelector('[aria-label="Edit Received shared book"]'), null);
  const card = () => document.querySelector('[data-book="own"]');
  const coverLink = () => card().querySelector('.book-cover').closest('a');
  assert.equal(card().querySelectorAll('a[href^="#read/"]').length, 1);
  assert.equal(card().querySelector('.book-title').closest('a'), coverLink());
  assert.equal(coverLink().getAttribute('aria-label'), 'Read Own shared book');
  assert.equal(coverLink().querySelector('.button'), null);
  assert.equal(document.querySelector('#learning-dialog a[href^="#read/"], #learning-read'), null);
  assert.equal(card().querySelector('.book-pdf-tools').textContent, 'PDF tools');
  assert.equal(document.querySelector('[data-book="theirs"] .book-pdf-tools'), null);
  assert.equal(coverLink().hash, '#read/own');
  assert.equal(document.querySelector('#switch-format').closest('header').className, 'reader-top');
  document.querySelector('[data-book="own"] .book-mobile-menu').click();
  assert.equal(document.querySelector('#book-actions-body a:not([download])'), null);
  const simplified = document.querySelector('#book-actions-body a[download]');
  assert.equal(simplified.textContent, 'Download simplified EPUB');
  assert.equal(simplified.pathname, '/api/books/own/download.epub');
  const icons = [...document.querySelectorAll('#book-actions-body > .button')].map(button =>
    button.querySelector('svg[aria-hidden="true"]')?.dataset.lucide);
  assert.deepEqual(icons, ['download','headphones','file-text','file-scan','book-check','archive','pencil']);
  assert.equal(card().querySelector('.book-epub-tools').textContent, 'EPUB tools');
  assert.equal(document.querySelector('[data-book="theirs"] .book-epub-tools'), null);
  assert.equal(document.querySelector('[data-book="theirs"] .book-learning a[download]').pathname, '/api/books/theirs/download.epub');
  document.querySelector('#book-actions-dialog').close();
  progress.own.readingFormat = 'epub';
  books[0].starredAt = Date.now();
  await ui.refresh();
  assert.equal(coverLink().hash, '#read/own/epub');
  assert.doesNotMatch(card().textContent, /Resume|Read PDF|Read simplified EPUB/);
  card().querySelector('.book-mobile-menu').click();
  assert.equal(document.querySelector('#book-actions-body a:not([download])'), null);
  document.querySelector('#book-actions-dialog').close();
  books[0].epubRevision = null;
  await ui.refresh();
  assert.ok(card().querySelector('.book-epub-tools'), 'a completed scan can be opened while indexing');
  books[0].ocrComplete = false;
  await ui.refresh();
  assert.equal(card().querySelector('.book-epub-tools'), null);
  books[0].ocrComplete = true;
  await ui.refresh();
  assert.equal(coverLink().hash, '#read/own');
  const toggle = document.querySelector('#show-shared-books'); toggle.checked = false; toggle.dispatchEvent(new dom.window.Event('change'));
  assert.deepEqual(saved, { showSharedBooks: false }); assert.equal(document.querySelectorAll('#books .book-card').length, 1); assert.match(document.querySelector('#books').textContent, /Own shared book/u);
  assert.equal(document.querySelector('#books .book-format').textContent, 'PDF · OCR');
  const format = document.querySelector('#book-format-filter'); format.value = 'epub'; format.dispatchEvent(new dom.window.Event('change'));
  assert.equal(document.querySelectorAll('#books .book-card').length, 0); assert.equal(document.querySelector('#empty-title').textContent, 'No matching books');
  toggle.checked = true; toggle.dispatchEvent(new dom.window.Event('change'));
  assert.equal(document.querySelector('#books .book-format').textContent, 'EPUB');
  format.value = 'pdf'; format.dispatchEvent(new dom.window.Event('change')); assert.deepEqual(saved, { libraryFormat: 'pdf' });
  await ui.refresh(); assert.equal(format.value, 'pdf'); assert.equal(document.querySelectorAll('#books .book-card').length, 1);
  format.value = ''; format.dispatchEvent(new dom.window.Event('change')); assert.equal(document.querySelectorAll('#books .book-card').length, 2);
  document.querySelector('[aria-label="Edit Own shared book"]').click();
  assert.equal(document.querySelector('#book-sharing-controls').hidden, false);
  assert.equal(document.querySelector('#book-sharing-mode').value, 'everyone');
  document.querySelector('#book-dialog').close(); document.querySelector('#import-book').click();
  assert.equal(document.querySelector('#book-sharing-mode').value, 'private', 'new books are private by default');
});

test('switching PDF views keeps the recording loaded and follows the new view’s timing', async (t) => {
  const { window } = await browser(t);
  const media = document.querySelector('#narration-audio');
  let paused = true, loads = 0, epub = false, key = 'pdf:2';
  Object.defineProperties(media, { paused: { get: () => paused }, duration: { value: 20 } });
  t.mock.method(media, 'play', async () => { paused = false; });
  t.mock.method(media, 'pause', () => { paused = true; });
  t.mock.method(media, 'load', () => { loads++; });
  const audioURL = '/api/books/book/audio/recording';
  const requests = [];
  globalThis.fetch = async (path) => {
    const url = new URL(path, window.location.href);
    if (url.pathname.endsWith('/narration')) {
      requests.push(url.search);
      const text = url.searchParams.get('view') === 'epub';
      const boundary = text ? 10 : 12;
      return Response.json({ audio: { id: 'recording', url: audioURL, state: 'ready', duration: 20, alignmentRevision: 1,
        segments: [
          { key: 'pdf:2', start: 0, end: boundary, scale: 1, pageOnly: !text },
          { key: 'pdf:4', start: boundary, end: 20, scale: 1, pageOnly: !text },
        ], markers: [] } });
    }
    return Response.json({ key: decodeURIComponent(url.pathname.split('/').at(-1)), audio: { timings: [] } });
  };
  const root = document.querySelector('#viewer');
  const renderer = { audioUnit: () => ({ root, key, track: () => ({ annotate() {}, match: () => new Map() }) }), audioTarget: (target) => target };
  const audio = narration({ book: () => ({ id: 'book', format: 'pdf' }), textEdition: () => epub, renderer: () => renderer,
    preferences: () => ({ audioEnabled: true, audioRate: 1 }), editableTiming: () => false,
    async navigate(target) { key = target; return true; } });
  audio.apply();
  await audio.refresh();
  media.dispatchEvent(new window.Event('loadedmetadata'));
  await audio.resumeAt(11);
  assert.equal(key, 'pdf:2');
  audio.toggle();
  assert.equal(paused, false);

  audio.stop({ keepPlayback: true });
  epub = true;
  audio.apply();
  await audio.refresh();
  await until(() => key === 'pdf:4');
  assert.equal(media.getAttribute('src'), audioURL);
  assert.equal(media.currentTime, 11);
  assert.equal(paused, false);
  assert.equal(loads, 0);

  audio.pause();
  audio.stop({ keepPlayback: true });
  epub = false;
  audio.apply();
  await audio.refresh();
  await until(() => key === 'pdf:2');
  assert.equal(media.currentTime, 11);
  assert.equal(paused, true);
  assert.deepEqual(requests, ['', '?recording=recording&view=epub', '?recording=recording']);
  audio.stop();
});

test('completed offline downloads leave the queue automatically without removing the downloaded book', async (t) => {
  await browser(t); let publish, removed = 0;
  const native = document.createElement('fieldset'); native.id = 'android-app-controls'; document.querySelector('[data-settings-panel="devices"]').append(native);
  const job = { id: 'pack', book: { id: 'book', title: 'My offline book' }, state: 'downloading', progress: { percent: 40 } };
  const queue = { subscribe(listener) { publish = listener; listener([job]); return () => {}; }, snapshot: () => [job], close() {}, remove() { removed++; } };
  const ui = offlineDownloads({ queue }); t.after(() => ui.dispose());
  assert.equal(document.querySelectorAll('#offline-download-list .download-card').length, 1);
  job.state = 'complete'; publish([job]);
  assert.equal(document.querySelectorAll('#offline-download-list .download-card').length, 0);
  assert.deepEqual(processTasks.snapshot().downloads, []); assert.equal(removed, 0, 'clearing the queue must not delete the downloaded pack');
  job.state = 'failed'; job.error = 'Reconnect and retry'; publish([job]);
  assert.equal(document.querySelectorAll('#offline-download-list .download-card').length, 1);
  assert.match(document.querySelector('#offline-download-list').textContent, /Retry download/u);
});

test('the process panel refreshes active server tasks and removes completed tasks without dismissal', async (t) => {
  let panel; t.after(() => panel?.dispose());
  await browser(t); processTasks.clearFinished(); processTasks.setDownloads([]); let state = 'running';
  globalThis.fetch = async () => Response.json({ accountId: 'queue-reader', jobs: [{ id: 'server-task', state, label: 'Work in progress' }] });
  panel = processQueue(); panel.setAccount('queue-reader');
  document.querySelector('#open-process-queue').click();
  await until(() => Boolean(document.querySelector('[data-process="server-task"]')));
  state = 'completed'; window.dispatchEvent(new window.CustomEvent('langy-processes-changed'));
  await until(() => !document.querySelector('[data-process="server-task"]'));
  assert.equal(document.querySelector('#process-empty').hidden, false);
});

test('library sidebar restores a local preference and remains reachable when collapsed', async (t) => {
  await browser(t);
  const key = 'langy-library-sidebar-collapsed';
  localStorage.setItem(key, 'true');
  const ui = libraryScreen({ progress: {}, onRemove() {} });
  t.after(() => ui.dispose());
  const button = document.querySelector('#library-rail-toggle');
  const sidebar = document.getElementById(button.getAttribute('aria-controls'));
  const option = document.querySelector('#library-show-sidebar');
  assert.equal(button.textContent.trim(), '');
  assert.equal(button.getAttribute('aria-label'), 'Show sidebar');
  assert.equal(option.checked, false);
  assert.equal(sidebar.hidden, true);
  assert.equal(button.closest('[hidden]'), null);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  button.click();
  assert.equal(sidebar.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(localStorage.getItem(key), 'false');
  assert.equal(sidebar.firstElementChild, button);
  assert.equal(button.textContent.trim(), '');
  assert.equal(button.getAttribute('aria-label'), 'Hide sidebar');
  assert.equal(option.checked, true);
  button.click();
  assert.equal(sidebar.hidden, true);
  assert.equal(button.closest('.library-title-row')?.firstElementChild, button);
  assert.equal(option.checked, false);
  assert.equal(localStorage.getItem(key), 'true');
  option.click();
  assert.equal(sidebar.firstElementChild, button);
  assert.equal(sidebar.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(localStorage.getItem(key), 'false');
  option.click();
  assert.equal(sidebar.hidden, true);
  assert.equal(button.closest('[hidden]'), null);
  assert.equal(localStorage.getItem(key), 'true');
});

test('library format labels and every selected layout render independently of the covers-only preference', async (t) => {
  const dom = await browser(t); let prefs = { libraryLayout: 'auto', coversOnly: false, quietLibrary: true };
  globalThis.fetch = async (path) => {
    assert.equal(path, '/api/library'); return Response.json({ books: ['epub', 'pdf'].map((format) => ({ id: format, title: `${format} book`, format, language: 'es', addedAt: 1 })), categories: [], storage: { available: false } });
  };
  const ui = libraryScreen({ progress: {}, onRemove() {}, preferences: () => prefs, changePreferences(change) { prefs = { ...prefs, ...change }; } }); t.after(() => ui.dispose()); await ui.refresh();
  assert.deepEqual([...document.querySelectorAll('.book-format')].map((node) => node.textContent), ['EPUB', 'PDF']);
  for (const layout of ['3', '4', '5', '6', '7', '8', 'list']) {
    const input = document.querySelector('#library-layout'); input.value = layout; input.dispatchEvent(new dom.window.Event('change'));
    assert.equal(document.querySelector('#books').dataset.layout, layout); assert.equal(prefs.libraryLayout, layout);
  }
  const covers = document.querySelector('#library-covers-only'); covers.checked = true; covers.dispatchEvent(new dom.window.Event('change'));
  assert.equal(document.querySelector('#books').dataset.coversOnly, 'true'); assert.equal(document.querySelectorAll('.book-cover').length, 2);
});

test('Imported download entries expire after five seconds without removing books or resetting on refresh', async (t) => {
  await browser(t); t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const books = [{ id: 'imported-book', title: 'Imported book', format: 'epub', language: 'es', addedAt: 1 }];
  let jobs = [{ id: 'done', state: 'ready', completedAt: 100000, details: { title: 'Finished download' } },
    { id: 'old', state: 'ready', completedAt: 90000, details: { title: 'Previous download' } },
    { id: 'queued', state: 'queued', details: { title: 'Pending download' } },
    { id: 'error', state: 'error', error: 'Retry needed', details: { title: 'Failed download' } }];
  globalThis.fetch = async (path) => {
    assert.equal(path, '/api/library', 'expiry must not issue a delete or download request');
    return Response.json({ books, categories: [], storage: { available: false }, archive: { jobs } });
  };
  const ui = libraryScreen({ progress: {}, onRemove() {} }); t.after(() => ui.dispose()); await ui.refresh();
  const list = document.querySelector('#archive-download-list'), panel = document.querySelector('#archive-downloads');
  assert.match(list.textContent, /Finished downloadImported/u); assert.doesNotMatch(list.textContent, /Previous download/u);
  t.mock.timers.tick(4999); await ui.refresh(); assert.match(list.textContent, /Finished downloadImported/u);
  t.mock.timers.tick(1); assert.doesNotMatch(list.textContent, /Finished download/u);
  assert.match(list.textContent, /Pending download/u); assert.match(list.textContent, /Failed download/u);
  assert.equal(document.querySelectorAll('#books .book-card').length, 1);
  await ui.refresh(); assert.doesNotMatch(list.textContent, /Finished download/u);
  jobs = jobs.filter((job) => job.state === 'ready'); await ui.refresh(); assert.equal(panel.hidden, true);
  ui.dispose();
  const reopened = libraryScreen({ progress: {}, onRemove() {} }); t.after(() => reopened.dispose()); await reopened.refresh();
  assert.equal(panel.hidden, true, 'saved completion times keep imported entries dismissed when the view reopens');
});

test('synced audio is visible in quiet and covers-only libraries and refreshes after recording changes', async (t) => {
  const dom = await browser(t);
  const books = ['synced', 'unsynced'].map((id) => ({ id, title: id, format: 'epub', language: 'es', addedAt: 1, audioSynced: id === 'synced' }));
  globalThis.fetch = async (path) => {
    assert.equal(path, '/api/library'); return Response.json({ books, categories: [], storage: { available: false } });
  };
  const ui = libraryScreen({ progress: {}, onRemove() {}, preferences: () => ({ quietLibrary: true, coversOnly: true }) });
  t.after(() => ui.dispose()); await ui.refresh();
  assert.equal(document.querySelector('[data-book="synced"] .book-cover .book-audio-badge').textContent, '');
  assert.match(document.querySelector('[data-book="synced"] a').getAttribute('aria-label'), /Audio synced/);
  assert.equal(document.querySelector('[data-book="unsynced"] .book-audio-badge'), null);
  assert.equal(document.querySelector('#books').dataset.coversOnly, 'true');
  assert.equal(document.querySelector('[data-book="synced"] .book-reading-details').hidden, true);
  assert.equal(document.querySelector('[data-book="synced"] .book-audio-badge').closest('.book-info'), null, 'the badge remains outside hidden cover metadata');
  books[0].audioSynced = false; books[1].audioSynced = true;
  window.dispatchEvent(new dom.window.CustomEvent('langy-audio-updated', { detail: { book: 'synced' } }));
  await until(() => !document.querySelector('[data-book="synced"] .book-audio-badge'));
  assert.ok(document.querySelector('[data-book="unsynced"] .book-cover .book-audio-badge svg'));
});

test('folder editor loads its ABS link, saves a folder-scoped change and keeps existing mappings when untouched', async (t) => {
  const dom = await browser(t), writes = [];
  globalThis.fetch = async (path, options = {}) => {
    if (options.method === 'PATCH') { writes.push([path, JSON.parse(options.body)]); return Response.json({}); }
    if (path === '/api/settings/audiobookshelf') return Response.json({ configurable: true, connected: true, categoryDestinations: { folder: { libraryId: 'lib', folderId: 'one' } } });
    if (path === '/api/audiobookshelf/libraries') return Response.json({ libraries: [{ id: 'lib', name: 'Books', folders: [{ id: 'one', path: '/one' }, { id: 'two', path: '/two' }] }] });
    assert.fail(path);
  };
  const link = folderAudiobookshelf(); await link.load({ id: 'folder' }); assert.equal(document.querySelector('#category-abs-folder').value, 'one'); await link.save('folder'); assert.equal(writes.length, 0);
  const input = document.querySelector('#category-abs-folder'); input.value = 'two'; input.dispatchEvent(new dom.window.Event('change')); await link.save('folder');
  assert.deepEqual(writes[0], ['/api/settings/audiobookshelf/categories/folder', { destination: { libraryId: 'lib', folderId: 'two' } }]);
});

test('a blocked scheduled audiobook retries analysis in place without showing generation progress', async t => {
  let panel, retry;
  t.after(() => panel?.dispose());
  await browser(t);
  const job = { id: 'scheduled-narration:book', bookId: 'book', kind: 'scheduled-narration',
    state: 'waiting', label: 'Scheduled audiobook', detail: 'Book analysis failed.', retryAnalysis: true };
  globalThis.fetch = async (path, options = {}) => {
    if (options.method === 'POST') {
      retry = path;
      job.retryAnalysis = false; job.detail = 'Book analysis is in progress.';
      return Response.json({});
    }
    return Response.json({ accountId: 'reader', jobs: [job] });
  };
  panel = processQueue(); panel.setAccount('reader');
  document.querySelector('#open-process-queue').click();
  const card = () => document.querySelector('[data-process="scheduled-narration:book"]');
  await until(() => card());
  assert.equal(card().querySelector('progress'), null);
  assert.match(card().textContent, /Needs attention/);
  [...card().querySelectorAll('button')].find(button => button.textContent === 'Analyze again').click();
  await until(() => card()?.textContent.includes('in progress'));
  assert.equal(retry, '/api/books/book/learning');
  assert.doesNotMatch(card().textContent, /Analyze again/);
});

test('queue history is separate from badges and dismiss timers and clears when changing accounts', async t => {
  let panel; t.after(()=>panel?.dispose());
  const dom = await browser(t);
  let clock = 5000000;
  const checkedAt = 9000000;
  globalThis.fetch = async () => Response.json({ accountId:'first', jobs:[], checkedAt, recent:[
    {label:'Generate audiobook', title:'<b>New</b>', finished:checkedAt - 1000, requester:'Ada'},
    {label:'Vocabulary analysis', title:'Old', finished:checkedAt - 1800000},
  ] });
  panel = processQueue({ now:()=>clock });
  const $ = selector => document.querySelector(selector);
  panel.setAccount('first');
  $('#open-process-queue').click();
  await until(() => Boolean($('#process-recent-list li')));
  $('#process-views button:last-child').click();
  assert.equal($('#process-recent').hidden,false);
  assert.equal($('#process-current').hidden,true);
  assert.equal($('#process-queue-count').hidden,true);
  assert.equal($('#process-recent-count').textContent,'1');
  assert.ok($('#process-recent-list').textContent.includes('<b>New</b> · Ada'));
  assert.equal($('#process-recent-list b'),null);
  assert.equal($('#process-recent-list time').dateTime, new Date(checkedAt - 1000).toISOString());
  clock += 1799000;
  $('#process-dismiss-minutes').dispatchEvent(new dom.window.Event('change'));
  assert.equal($('#process-recent-empty').hidden,false);
  panel.setAccount('second');
  assert.equal($('#process-recent-list').textContent,'');
});

test('Process approval buttons submit an explicit decision and completed work respects the chosen delay', async (t) => {
  let panel; t.after(() => panel?.dispose()); const dom = await browser(t);
  saveSettings({ processDismissMinutes: 2 }); let clock = 1000000, approved, reads = 0, jobs = [{ id: 'audiobookshelf:proposal', bookId: 'book', kind: 'audiobookshelf', state: 'waiting', label: 'Import audio', decision: 'proposal' }, { id: 'work', state: 'running', label: 'Work' }];
  globalThis.fetch = async (path, options = {}) => {
    if (path.endsWith('/decision')) { approved = JSON.parse(options.body); jobs = jobs.filter((job) => !job.decision); return Response.json({}); }
    reads++; return Response.json({ accountId: 'approval-reader', jobs });
  };
  panel = processQueue({ now: () => clock }); panel.setAccount('approval-reader'); document.querySelector('#open-process-queue').click();
  await until(() => Boolean(document.querySelector('[data-process="work"]')));
  const minutes = document.querySelector('#process-dismiss-minutes'); minutes.focus(); minutes.value = '3'; const before = reads;
  window.dispatchEvent(new dom.window.CustomEvent('langy-processes-changed')); await until(() => reads > before); await delay(30);
  assert.equal(minutes.value, '3', 'a status poll must preserve an in-progress edit'); minutes.value = '2'; minutes.blur();
  const replace = [...document.querySelectorAll('#process-list button')].find((button) => button.textContent === 'Import and replace Langy audio'); replace.click(); await until(() => Boolean(approved)); assert.deepEqual(approved, { replace: true });
  jobs = []; window.dispatchEvent(new dom.window.CustomEvent('langy-processes-changed')); await until(() => document.querySelector('[data-process="work"]')?.textContent.includes('Finished'));
  clock += 120001; const input = document.querySelector('#process-dismiss-minutes'); input.dispatchEvent(new dom.window.Event('change')); assert.equal(document.querySelector('[data-process="work"]'), null);
});


test('library theme button remembers the last palette in each mode and preserves other settings', async t => {
  await browser(t);
  const button = document.querySelector('#library-theme');
  const showTheme = libraryThemeToggle(button, theme => showTheme(saveSettings({theme}).theme));
  showTheme(saveSettings({theme:'paper',size:22}).theme);
  assert.equal(button.title,'Switch to dark mode');
  button.click();
  assert.equal(getSettings().theme,'dark');
  assert.equal(button.getAttribute('aria-label'),'Switch to light mode');
  assert.ok(button.hasAttribute('data-dark'));
  showTheme(saveSettings({theme:'midnight'}).theme);
  button.click();
  assert.equal(getSettings().theme,'paper');
  showTheme(saveSettings({theme:'sepia'}).theme);
  button.click();
  assert.equal(getSettings().theme,'midnight');
  showTheme(saveSettings({theme:'dusk'}).theme);
  button.click();
  assert.equal(getSettings().theme,'sepia');
  assert.equal(getSettings().size,22);
  assert.equal(button.hasAttribute('data-dark'),false);
});

test('a failed year review image leaves language totals available and retries without generating a new preview', async t => {
  const dom = await browser(t);
  t.mock.method(globalThis, 'setInterval', () => 0);
  const queue = [401,404,503,200];
  const paths = [];
  globalThis.fetch = async (path,options={}) => {
    paths.push(path);
    if (path.endsWith('/languages')) return Response.json({languages:[
      {language:'es',days:10,books:2,milliseconds:600000,fresh:50},
    ]});
    if (path.includes('.png')) {
      const status=queue.shift();
      return new Response('test', {status, headers:{'Content-Type':'image/png'}});
    }
    return Response.json({years:[2026],featured:2026,version:'dec'});
  };
  yearReviews();
  assert.equal(document.querySelector('#review-heading').textContent,'Year in Review');
  const dialog = document.querySelector('#review-dialog'), retry=document.querySelector('#review-retry');
  const preview = document.querySelector('#review-preview');
  document.querySelector('[data-year-archive]').click();
  for (const [status,reason] of [[401,/Sign in again/],[404,/unavailable/],[503,/server could not load/]]) {
    await until(() => !retry.hidden && !document.querySelector('#review-languages').hidden);
    const note = document.querySelector('#review-note').textContent;
    assert.match(note,reason);
    assert.ok(note.includes('HTTP '+status));
    assert.match(document.querySelector('#review-rows').textContent,/Spanish/);
    assert.ok(preview.hidden);
    retry.click();
  }
  await until(() => preview.src.startsWith('blob:'));
  preview.dispatchEvent(new dom.window.Event('load'));
  assert.equal(preview.hidden,false);
  assert.equal(document.querySelector('#review-download').href,preview.src);
  assert.ok(!paths.includes('/api/proficiency/reviews/preview'));
  dialog.close();
  assert.equal(preview.hasAttribute('src'),false);
});

test('a saved year review uses the frozen daily totals, switches editions and retains legacy posters', async t => {
  const {window}=await browser(t), get=s=>document.querySelector(s);
  t.mock.method(globalThis, 'setInterval', () => 0);
  window.matchMedia=()=>({matches:true});
  const minutes=Array(366).fill(0);
  minutes[59]=25;
  const summary={minutes,days:1,books:1,longest:1,months:[0,1,...Array(10).fill(0)],previewDate:'2024-12-12'};
  const languages=['es','zh'].map(language=>({language,days:1,books:1,milliseconds:750000,fresh:3}));
  let updates=0;
  globalThis.fetch=async path=>{
    if (path.endsWith('/preview')) updates++;
    if (path.endsWith('/languages')) return Response.json(path.includes('2024')?{languages,summary}:{languages:null,summary:null});
    if (path.includes('.png')) return new Response('poster',{headers:{'Content-Type':'image/png'}});
    return Response.json({years:[2024,2023],featured:2024,version:'snapshot'});
  };
  yearReviews({username:'ian'});
  await until(()=>!get('#review-feature').hidden);
  assert.equal(get('#review-feature-title').textContent,'ian’s Year in Review 2024');
  get('#review-feature').click();
  assert.equal(get('#review-heading').textContent,'ian’s Year in Review');
  const img=get('#review-preview'), year=get('#review-year'), button=get('#review-expand');
  await until(()=>img.src.startsWith('blob:') && !get('#review-totals').hidden);
  assert.equal(img.alt,'ian’s Year in Review 2024');
  img.dispatchEvent(new window.Event('load'));
  assert.equal(img.hidden,true);
  assert.equal(get('#review-download').hidden,false);
  assert.deepEqual([...document.querySelectorAll('#review-totals dd')].map(n=>n.textContent),['25m 0s','1','1','1']);
  assert.equal(document.querySelectorAll('#review-days .reading-day').length,366);
  const leap=get('#review-days [data-date="2024-02-29"]');
  leap.click();
  assert.match(get('#review-caption').textContent,/Feb 29.*25 min/);
  leap.dispatchEvent(new window.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
  assert.equal(document.activeElement.dataset.date,'2024-03-01');
  assert.equal(get('#review-days [data-date="2024-12-13"]').disabled,true);
  assert.equal(button.ariaExpanded,'false');
  button.click();
  assert.equal(button.ariaExpanded,'true');
  assert.match(get('#review-rows').textContent,/new characters/);
  assert.equal(updates,0);
  get('#review-update').click();
  await until(()=>updates===1 && !get('#review-update').disabled && img.src.startsWith('blob:'));
  const previous=img.src;
  year.value='2023';
  year.dispatchEvent(new window.Event('change'));
  await until(()=>img.src.startsWith('blob:') && img.src!==previous);
  assert.equal(img.alt,'ian’s Year in Review 2023');
  img.dispatchEvent(new window.Event('load'));
  assert.ok(!img.hidden && get('#review-calendar').hidden && get('#review-update').hidden);
  assert.equal(get('#review-days').childElementCount,0);
  assert.equal(get('#review-download').download,'Langy-2023-Year-in-Review.png');
  get('#review-dialog').close();
  assert.equal(get('#review-download').hasAttribute('href'),false);
});

test('reading profile renders one language at a time, removes L1 even from stale results and saves account-scoped hours', async (t) => {
  let ui; t.after(()=>ui?.leave()); const dom = await browser(t); let l1 = 'en-US', saved;
  const language = (code) => ({ language:code, unit:code==='zh'?'characters':'lemmas', seen:30, likelyKnown:5, exposures:120, trackedExposures:100, completionExposures:20, books:2, authors:1, trackedHours:1, outsideHours:2, totalHours:3, readingCheck:2, listeningCheck:1, readingEstimate:{range:'Novice–Intermediate',evidence:'Partial exposure record'}, listeningEstimate:{range:'Novice',evidence:'Partial exposure record'}, history:{seen:[{date:'2026-11-20',seen:20},{date:'2026-11-26',seen:30}],observations:[{date:'2026-11-26',known:5,threshold:20,hours:3}]} });
  const data={accountId:'reader-account',threshold:20,today:'2026-11-26',languages:['en','es','zh'].map(language)};
  data.languages[1].activity=[{date:'2026-11-20',books:[1],fresh:20,ms:7000},{date:'2026-11-26',books:[1,2],fresh:10,ms:15000}];
  globalThis.fetch=async(_path,options={})=>{if(options.method==='PUT')saved=JSON.parse(options.body);return Response.json(data);};
  document.querySelector('#proficiency-chart').getBoundingClientRect=()=>({width:340});
  ui=proficiencyPage({preferences:()=>({nativeLanguage:l1})});await ui.open();
  assert.deepEqual([...document.querySelector('#proficiency-language').options].map((item)=>item.value),['es','zh']);
  assert.equal(document.querySelector('#proficiency-chart svg').getAttribute('viewBox'),'0 0 340 260');
  assert.equal(document.querySelectorAll('#proficiency-chart svg').length,1);assert.match(document.querySelector('#proficiency-reading-range').textContent,/Novice/u);
  assert.equal(document.querySelectorAll('.reading-day').length,365);
  const dateCell = date => document.querySelector('.reading-day[data-date="'+date+'"]');
  assert.equal(dateCell('2026-11-27').disabled,true);
  dateCell('2026-11-20').click();
  assert.match(document.querySelector('#reading-day-label').textContent,/20, 2026 · <1 min/);
  dateCell('2026-11-20').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));
  assert.equal(document.activeElement,dateCell('2026-11-19'));
  assert.equal(dateCell('2026-11-19').getAttribute('aria-label').endsWith('0 min'),true);
  document.querySelector('#proficiency-input-hours').value='150';
  Object.defineProperty(document, 'hidden', { configurable:true, value:false });
  data.updated = Date.now();
  data.languages[1].activity[0].ms = 180000;
  document.dispatchEvent(new dom.window.Event('visibilitychange'));
  await until(() => dateCell('2026-11-20').getAttribute('aria-label').endsWith('3 min'));
  assert.equal(document.querySelector('#proficiency-input-hours').value,'150');
  assert.equal(document.querySelector('#proficiency-language').value,'es');
  for (const [period,seconds] of [['year',15],['month',15],['week',15],['day',15]]) {
    document.querySelector('[data-period='+period+']').click();
    assert.ok(document.querySelector('#period-totals').textContent.includes(seconds+'s'));
  }
  document.querySelector('#period-prev').click();
  assert.equal(document.querySelector('#period-date').value,'2026-11-25');
  assert.equal(document.querySelector('#proficiency-chart svg'),null);
  document.querySelector('#period-next').click();
  assert.equal(document.querySelectorAll('#proficiency-history tr').length,1);
  document.querySelector('#proficiency-form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await until(()=>Boolean(saved));assert.equal(saved.accountId,'reader-account');assert.equal(saved.hours,150);assert.equal(saved.language,'es');
  l1='zh-Hant';await ui.open();assert.ok(![...document.querySelector('#proficiency-language').options].some((item)=>item.value==='zh'));
  ui.leave();assert.equal(document.querySelectorAll('#proficiency-chart svg').length,0);
});

test('Kavita settings clear secrets after testing and catalogue imports queue without locking the library',async(t)=>{
  let ui;t.after(()=>ui?.reset());const dom=await browser(t);let connected=false,connection,queued;
  globalThis.fetch=async(path,options={})=>{
    if(path==='/api/settings/kavita'){if(options.method==='PUT'){connection=JSON.parse(options.body);connected=true;}return Response.json({available:true,connected,origin:connected?'http://kavita.test:5000':''});}
    if(path==='/api/library')return Response.json({categories:[{id:'folder',name:'Stories'}]});
    if(path.startsWith('/api/kavita/catalogue'))return Response.json({title:'Kavita books',node:'feed-token',searchable:false,navigation:[],entries:[{title:'A story',author:'A Writer',summary:'A useful story',acquisitions:[{id:'book-token',format:'epub'}]}]});
    if(path==='/api/imports/kavita'){queued=JSON.parse(options.body);return Response.json({state:'queued'});}assert.fail(path);
  };
  ui=kavitaConnection();await ui.load();document.querySelector('#kavita-url').value='http://kavita.test:5000/api/Opds/secret-key';document.querySelector('#kavita-username').value='reader';document.querySelector('#kavita-password').value='secret-password';document.querySelector('#kavita-save').click();await until(()=>connected&&document.querySelector('#kavita-url').value==='');assert.ok(connection.url.endsWith('secret-key'));assert.equal(document.querySelector('#kavita-password').value,'');
  document.querySelector('#kavita-browse').click();await until(()=>document.querySelector('#kavita-entries button'));document.querySelector('#kavita-folder').value='folder';document.querySelector('#kavita-entries button').click();await until(()=>Boolean(queued));assert.deepEqual(queued,{item:'book-token',categoryId:'folder',language:''});assert.equal(document.querySelector('#kavita-dialog').open,true);assert.doesNotMatch(document.querySelector('#kavita-entries').textContent,/secret-key|secret-password/u);
});

test('Shift-click starts selection on the shelf and extends over visible books in either direction', async t => {
  const { window } = await browser(t), get = selector => document.querySelector(selector);
  const books = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map(title => ({
    title, id: title, format: 'epub', language: 'en', author: title === 'Charlie' ? 'Other' : 'Group',
  }));
  let offline = false;
  globalThis.fetch = async () => Response.json({ books, categories: [], offline, storage: { available: false } });
  const ui = libraryScreen({ progress: {} });
  t.after(() => ui.dispose());
  await ui.refresh();
  const click = (id, selector, modifiers = {}) => {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true, ...modifiers });
    get(`[data-book="${id}"] ${selector}`).dispatchEvent(event);
    return event.defaultPrevented;
  };
  const selected = () => [...document.querySelectorAll('#books .book-check:checked')].map(input => input.value).sort();
  assert.equal(click('Delta', '.book-cover'), true);
  assert.deepEqual(selected(), ['Delta']);
  assert.equal(get('#bulk-toolbar').hidden, false);
  await ui.refresh();
  click('Bravo', '.book-title');
  assert.deepEqual(selected(), ['Bravo', 'Charlie', 'Delta']);
  get('#bulk-cancel').click();
  get('#search').value = 'Group';
  get('#search').dispatchEvent(new window.Event('input'));
  click('Alpha', '.book-title');
  click('Echo', '.book-cover');
  assert.deepEqual(selected(), ['Alpha', 'Bravo', 'Delta', 'Echo']);
  get('#bulk-clear').click();
  get('[data-book="Bravo"] .book-cover').click();
  click('Echo', '.book-cover');
  assert.deepEqual(selected(), ['Bravo', 'Delta', 'Echo']);
  get('#bulk-cancel').click();
  offline = true;
  await ui.refresh();
  assert.equal(click('Alpha', '.book-cover'), false);
  assert.equal(get('#bulk-toolbar').hidden, true);
});

test('bulk selection follows filters, supports ranges, and shares owned titles with multiple users', async t => {
  const { window } = await browser(t), get = selector => document.querySelector(selector);
  const books = ['Alpha', 'Beta', 'Gamma', 'Received'].map(title => ({
    title, id: title, format: 'epub', language: 'es', author: '', canEdit: title !== 'Received', sharedWithMe: title === 'Received',
  }));
  let submitted, fail = true;
  globalThis.fetch = async (path, options) => {
    if (path === '/api/library') return Response.json({ books, categories: [], sharingAvailable: true, storage: { available: false } });
    if (path === '/api/sharing/recipients') return Response.json({ users: [{ id: 'a', username: 'Alex' }, { id: 'b', username: 'Sam' }] });
    if (path === '/api/library/bulk') {
      submitted = JSON.parse(options.body);
      return fail ? Response.json({ error: 'Try again' }, { status: 422 }) : Response.json({ count: 3, failed: [] });
    }
    throw new Error('Unexpected request ' + path);
  };
  const ui = libraryScreen({ progress: {} });
  t.after(() => ui.dispose());
  await ui.refresh();
  get('#select-books').click();
  const filter = value => { get('#search').value = value; get('#search').dispatchEvent(new window.Event('input')); };
  filter('Alpha');
  get('#bulk-all').click();
  filter('Beta');
  assert.equal(get('#bulk-all').checked, false);
  assert.match(get('#bulk-count').textContent, /Hidden: 1/u);
  get('#books .book-choice').click();
  filter('');
  await ui.refresh();
  assert.equal(document.querySelectorAll('.book-check:checked').length, 2);
  assert.equal(get('#bulk-all').indeterminate, true);
  get('#bulk-clear').click();
  const checks = document.querySelectorAll('.book-check');
  checks[0].click();
  checks[2].dispatchEvent(new window.MouseEvent('click', { shiftKey: true, bubbles: true }));
  assert.equal(document.querySelectorAll('.book-check:checked').length, 3);
  get('#bulk-all').click();
  assert.equal(document.querySelectorAll('.book-check:checked').length, 4);
  get('#bulk-actions').click();
  const choose = value => {
    if (get('#bulk-picker').hidden) get('#bulk-back').click();
    get('#bulk-picker button[value="' + value + '"]').click();
  };
  assert.equal(get('#bulk-form').hidden, true);
  for (const button of document.querySelectorAll('.bulk-choice')) {
    assert.ok(button.querySelector('svg'));
    assert.ok(button.textContent.trim());
  }
  choose('share');
  await until(() => get('#bulk-users input'));
  assert.equal(get('#bulk-apply').disabled, true);
  assert.equal(get('#bulk-excluded').hidden, false);
  assert.doesNotMatch(get('#bulk-titles').textContent, /Received/u);
  choose('read');
  assert.equal(get('#bulk-titles').children.length, 4);
  choose('share');
  assert.equal(get('#bulk-title').textContent, 'Share books with users');
  for (const input of document.querySelectorAll('#bulk-users input')) input.click();
  get('#bulk-apply').click();
  await until(() => !get('#bulk-error').hidden);
  assert.deepEqual(submitted, { action: 'share', bookIds: ['Alpha', 'Beta', 'Gamma'], shareWith: ['a', 'b'] });
  assert.equal(get('#bulk-dialog').open, true);
  fail = false;
  get('#bulk-apply').click();
  await until(() => get('#bulk-toolbar').hidden);
  assert.ok(get('#books a'));
  assert.equal(get('#bulk-dialog').open, false);
  get('#select-books').click();
  get('[data-book="Received"] input').click();
  get('#bulk-actions').click();
  assert.equal(get('#bulk-picker button[value="share"]'), null);
  assert.equal(get('#bulk-picker button[value="analyze"]'), null);
  assert.equal(get('#bulk-picker button[value="move"]'), null);
});

test('folder imports filter files, send separate book details and retry only failed uploads', async (t) => {
  const dom = await browser(t), uploads = [], $ = selector => document.querySelector(selector);
  let queueChecks = 0;
  const ui = libraryScreen({ progress: {}, preferences: () => ({ nativeLanguage:'en' }), onRemove() {}, async detectMetadata(file) {
    return file.name === 'retry.pdf' ? { title: 'PDF title', author: 'PDF author', language: 'pt' } : {};
  } });
  t.after(() => ui.dispose());
  globalThis.fetch = async (path, { body }) => {
    if (path === '/api/library') return Response.json({ books: [], categories: [{ id: 'folder', name: 'My books' }],
      sentenceTranslationEnabled:true, imports: Array.from({ length: 10 }, () => ({ state: 'converting' })), maxUpload: 120 * 1024 ** 2, demo: false, sharingAvailable: true, storage: { available: false } });
    if (path === '/api/imports/web') {
      queueChecks++;
      return Response.json({ jobs: [{ state: 'ready' }] });
    }
    const name = body.get('file').name;
    uploads.push({ path, name, body });
    if (name === 'retry.pdf' && uploads.length === 2) return Response.json({ error: 'Temporary failure' }, { status: 500 });
    return Response.json({ id: name });
  };
  await ui.refresh();
  $('#import-book').click();
  const form = $('#book-form'), folder = $('#book-folder');
  assert.ok($('#book-file').multiple && folder.hasAttribute('webkitdirectory'));
  form.elements.title.value = 'Single book';
  form.elements.coverUrl.value = 'invalid URL';
  form.elements.categoryId.value = 'folder';
  $('#book-sharing-mode').value = 'everyone';
  assert.equal(form.elements.sentenceTarget.checked, false);
  form.elements.sentenceTarget.click();
  form.elements.autoAudiobook.click();
  const files = ['first.EPUB', 'sub/retry.pdf', 'sub/文.md', 'unchecked.rtf', 'other.png', '.hidden/file.pdf', 'empty.pdf', 'large.docx'].map(path => {
    const file = new dom.window.File([path], path.split('/').at(-1));
    Object.defineProperty(file, 'webkitRelativePath', { value: 'books/' + path });
    if (path.startsWith('empty')) Object.defineProperty(file, 'size', { value: 0 });
    if (path.startsWith('large')) Object.defineProperty(file, 'size', { value: 31 * 1024 ** 2 });
    return file;
  });
  Object.defineProperty(folder, 'files', { value: files });
  folder.dispatchEvent(new dom.window.Event('change'));
  assert.equal(form.checkValidity(), true);
  assert.equal($('#book-batch-count').textContent, 'Selected: 4 / 4');
  assert.match($('#book-batch-skipped').textContent, /hidden: 2 · Too large: 1 · Empty files: 1/);
  assert.equal(uploads.length, 0);
  $('#book-batch-list label:last-child input').click();
  $('#book-submit').click();
  await until(() => $('#book-batch-result').textContent.includes('Failed: 1'));
  assert.equal(queueChecks, 1, 'check for a free conversion slot before submitting the document');
  assert.deepEqual(uploads.map(({ path, name }) => [path, name]), [
    ['/api/books', 'first.EPUB'], ['/api/books', 'retry.pdf'], ['/api/imports/convert', '文.md'],
  ]);
  for (const { body } of uploads) {
    assert.equal(body.getAll('file').length, 1);
    assert.equal(body.has('coverUrl') || body.has('series'), false);
    const metadata = ['title', 'author', 'language'].map(key => body.get(key));
    assert.deepEqual(metadata, body.get('file').name === 'retry.pdf' ? ['PDF title', 'PDF author', 'pt'] : [null, null, null]);
    assert.equal(body.get('categoryId'), 'folder');
    assert.equal(body.get('sentenceTarget'), 'en');
    assert.equal(body.get('autoAudiobook'), 'true');
    assert.equal(body.get('shared'), 'true');
  }
  assert.match($('#book-batch-list').textContent, /Temporary failure/);
  assert.equal($('#book-batch-count').textContent, 'Selected: 1 / 2');
  $('#book-submit').click();
  await until(() => !$('#book-dialog').open);
  assert.deepEqual(uploads.map(item => item.name), ['first.EPUB', 'retry.pdf', '文.md', 'retry.pdf']);
  $('#import-book').click();
  assert.ok($('#book-batch').hidden);
  assert.equal(form.elements.title.matches(':disabled'), false);
});

test('multiple files upload one at a time, support stopping and resume without duplicates', async (t) => {
  const dom = await browser(t), uploads = [], $ = selector => document.querySelector(selector);
  let finish;
  const ui = libraryScreen({ progress: {}, onRemove() {} });
  t.after(() => ui.dispose());
  globalThis.fetch = async (path, { body }) => {
    if (path === '/api/library') return Response.json({ books: [], categories: [], maxUpload: 1000000, demo: false, storage: { available: false } });
    uploads.push(body.get('file').name);
    if (uploads.length === 1) await new Promise(resolve => { finish = resolve; });
    return Response.json({ ok: true });
  };
  await ui.refresh();
  $('#import-book').click();
  const picker = $('#book-file');
  Object.defineProperty(picker, 'files', { value: ['1.pdf', '2.pdf'].map(name => new dom.window.File(['pdf'], name)) });
  picker.dispatchEvent(new dom.window.Event('change'));
  $('#book-submit').click();
  $('#book-submit').click();
  await until(() => finish);
  assert.deepEqual(uploads, ['1.pdf']);
  $('#book-batch-progress button').click();
  finish();
  await until(() => $('#book-batch-result').textContent.includes('Upload stopped'));
  assert.deepEqual(uploads, ['1.pdf']);
  $('#book-submit').click();
  await until(() => !$('#book-dialog').open);
  assert.deepEqual(uploads, ['1.pdf', '2.pdf']);
});

test('EPUB timing discovers existing recordings, captures the tapped word and undoes a saved correction', async (t) => {
  const dom = await browser(t);
  const field = (name) => document.querySelector('#epub-timing-' + name);
  const audio = field('audio'), changes = [];
  let paused = true, saved = 0;
  const event = name => new dom.window.Event(name, { bubbles: true });
  Object.defineProperties(audio, { duration: { value: 100 }, readyState: { value: 1 }, paused: { get: () => paused } });
  audio.pause = () => { paused = true; audio.dispatchEvent(event('pause')); };
  audio.play = async () => { paused = false; audio.dispatchEvent(event('play')); };
  audio.load = () => {};
  const data = { revision: 1, url: '/audio/ready', sections: [{ key: 'epub:2', title: 'Two' }],
    section: { key: 'epub:2', start: 40, end: 50, text: 'El sol, y la luna.', points: [], words: [[0,2,40],[3,6,41],[13,17,45]] } };
  globalThis.fetch = async (path, options) => {
    if (path.endsWith('/epub-timing')) return Response.json({ recordings: [{ id: 'ready', name: 'Original', duration: 100 }, { id: 'two', name: 'Second', duration: 100 }] });
    if (options.method === 'PUT') {
      const body = JSON.parse(options.body);
      changes.push({ path, ...body }); data.section.points = body.points; data.revision++;
    }
    return Response.json({ ...data, url: path.endsWith('two') ? '/audio/two' : data.url });
  };
  const ui = adjustEpubTiming({ saved() { saved++; } });
  ui.open({ id: 'test' }, { id: 'failed', state: 'error' });
  await until(() => !field('play').disabled);
  audio.dispatchEvent(event('loadedmetadata'));
  assert.equal(field('recording').value, 'ready');
  assert.equal(audio.currentTime, 40);
  assert.equal(field('text').textContent, data.section.text);
  assert.equal(field('text').querySelectorAll('button').length, 3);
  field('play').click();
  audio.currentTime = 42;
  const word = field('text').querySelectorAll('button')[1];
  word.dispatchEvent(event('pointerdown')); audio.currentTime = 42.2;
  word.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, detail: 1 }));
  assert.equal(paused, true); assert.equal(audio.currentTime, 42);
  document.querySelector('[data-epub-nudge="-0.1"]').click();
  field('preview').click(); assert.equal(audio.currentTime, 40.4);
  audio.currentTime = 43.5; audio.dispatchEvent(event('timeupdate'));
  assert.equal(audio.currentTime, 41.9); assert.equal(paused, true);
  field('save').click(); await until(() => saved === 1);
  assert.deepEqual(changes[0], { path: '/api/books/test/epub-timing/ready', revision: 1, key: 'epub:2', points: [{ from: 3, time: 41.9 }] });
  field('undo').click(); await until(() => saved === 2);
  assert.deepEqual(changes[1].points, []); assert.equal(changes[1].revision, 2);
  field('recording').value = 'two'; field('recording').dispatchEvent(event('change'));
  await until(() => audio.getAttribute('src') === '/audio/two');
  assert.equal(field('undo').disabled, true);
  field('dialog').close();
});

test('an unsynced EPUB upload can be aligned explicitly without generating another audiobook', async (t) => {
  await browser(t);
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push([path, options.method || 'GET']);
    if (options.method === 'POST') return Response.json({ state: 'queued' });
    return Response.json({ recordings: [], uploads: [{ id: 'file', name: 'My upload', state: requests.length === 1 ? 'uploaded' : 'syncing' }] });
  };
  adjustEpubTiming({ saved() {} }).open({ id: 'book' });
  await until(() => document.querySelector('#epub-timing-uploads button'));
  assert.equal(requests.length, 1);
  document.querySelector('#epub-timing-uploads button').click();
  await until(() => document.querySelector('#epub-timing-status').textContent.includes('Preparing'));
  assert.deepEqual(requests[1], ['/api/books/book/recordings/file/sync', 'POST']);
  document.querySelector('#epub-timing-dialog').close();
});

test('audio requests use ready library counts, ignore stale details and prevent duplicate submissions', async (t) => {
  await browser(t);
  const held = Promise.withResolvers(), submit = Promise.withResolvers(), refreshed = Promise.withResolvers();
  const learning = { state: 'ready', counts: { words: 0, characters: 250 }, wordCount: 0 };
  const books = [{}, {canEdit:false}, {learning:{...learning,audioPending:true}}, {learning:{...learning,state:'running'}}]
    .map((fields,index) => ({ id: String(index), title:'Story'+index, format:'epub', language:'zh', learning, familiarity:{byLanguage:[]}, ...fields }));
  let calls = 0, posts = 0;
  const pending = {state:'queued',complete:0,total:2};
  globalThis.fetch = async (path, options) => {
    if (path === '/api/library') return Response.json({books,categories:[],demo:false});
    if (path.endsWith('/narration')) {
      posts++; await submit.promise; return Response.json({audio:pending});
    }
    if (path.includes('/learning')) {
      if (path.startsWith('/api/books/0/')) {
        assert.ok(path.endsWith('?familiarity=library'));
        await (++calls === 1 ? held : refreshed).promise;
      }
      return Response.json({analysis:learning,chapters:[{narratable:true}],narration:{audio:{state:'missing'}}});
    }
    if (path.endsWith('/recordings')) return Response.json({available:true,recordings:[]});
    return Response.json({connected:false, job:null});
  };
  const ui = libraryScreen({progress:{},onRemove(){}});
  t.after(()=>{held.resolve(); submit.resolve(); refreshed.resolve(); ui.dispose();});
  await ui.refresh();
  const button = document.querySelector('#generate-book-audio'), dialog = document.querySelector('#learning-dialog');
  for (const i of [1,2,3,0]) {
    document.querySelector('[aria-label="Analysis and audio for Story'+i+'"]').click();
    assert.equal(button.disabled,i!==0);
    if(i) { dialog.close(); await delay(5); }
  }
  button.click(); await delay(15); button.click();
  assert.equal(posts,1); assert.equal(button.disabled,true);
  submit.resolve(); await until(()=>calls===2);
  held.resolve(); await delay(10);
  assert.equal(button.disabled,true);
  assert.match(document.querySelector('#book-audio-status').textContent,/Generating book audio/);
  refreshed.resolve(); await until(()=>!button.disabled);
  dialog.close(); await delay(10);
});

test('one sentence meaning follows visible words, taps and the media clock even while hidden', async t => {
  await browser(t);
  const $ = selector => document.querySelector(selector);
  let first = true, calls = 0;
  const book = { id:'test', language:'es', format:'epub', sentenceTranslation:{target:'en'} };
  const root = $('#viewer'), words = [{from:0,to:4},{from:6,to:11}];
  root.textContent = 'Hola. Adiós.';
  const track = () => ({ match: () => new Map(words.entries()), visible: word => first || word === words[1],
    at: (_node,offset) => ({word:words[offset < 6 ? 0 : 1]}) });
  const view = { vocabularyPages: () => [{key:'epub:0',root,track}] };
  const reader = sentenceReader({book:()=>book, renderer:()=>view, closeSummary(){}, request:async path=>{
    calls++;
    assert.equal(path,'/api/books/test/sentence-translations?key=epub%3A0&target=en');
    if (book.sentenceTranslation.selectionRevision) return {job:{state:'ready',target:'en'}, pairs:[]};
    return {job:{state:'ready',target:'en'}, text:root.textContent,pairs:[
      {from:0,to:5,translation:'<b>Hello.</b>'},{from:6,to:12,translation:'Goodbye.'}]};
  }});
  t.after(reader.close);
  reader.available(true);
  $('#sentence-toggle').click();
  const meaning = () => $('#sentence-meaning').textContent;
  await until(() => meaning() === '<b>Hello.</b>');
  assert.equal($('#sentence-meaning b'),null);
  assert.equal($('#sentence-meaning').lang,'en');
  assert.ok($('#stage').classList.contains('sentence-open'));
  assert.ok(!$('#stage').classList.contains('summary-open'));
  $('#sentence-visibility').click();
  assert.ok($('#sentence-display').hidden);
  reader.sync({key:'epub:0',from:6,approximate:true});
  $('#sentence-visibility').click();
  assert.ok(!$('#sentence-display').hidden && !$('#sentence-estimated').hidden);
  assert.equal(meaning(),'Goodbye.');
  // A cue in an excluded gap must clear the strip, never jump to the next sentence.
  reader.sync({key:'epub:0',from:5,approximate:false});
  assert.equal(meaning(),'');
  reader.sync({key:'epub:0',from:0,approximate:false});
  assert.equal(meaning(),'<b>Hello.</b>');
  assert.ok($('#sentence-estimated').hidden);
  reader.point(root.firstChild,7);
  assert.equal(meaning(),'Goodbye.');
  reader.sync(null);
  assert.equal(meaning(),'<b>Hello.</b>');
  first = false; reader.refresh();
  await until(()=>meaning()==='Goodbye.');
  assert.equal(calls,1);
  book.sentenceTranslation = { target:'en', selectionRevision:'exclude-this-section' };
  reader.available(true);
  await until(() => calls === 2 && $('#sentence-progress').textContent === 'No saved translations on this page.');
  assert.equal(meaning(),'');
  $('#sentence-visibility').click();
  reader.toggle();
  assert.ok(!$('#sentence-display').hidden && reader.isOpen());
  reader.toggle();
  assert.ok(!reader.isOpen());
  reader.toggle();
  assert.ok(reader.isOpen());
  reader.available(false);
  reader.toggle();
  assert.ok($('#sentence-panel').hidden && $('#sentence-toggle').hidden);
  assert.ok(!$('#stage').classList.contains('sentence-open'));
});

test('reopening analysis restores the chapter list instantly while audio status refreshes', async t => {
  await browser(t);
  const $ = selector => document.querySelector(selector);
  const held = Promise.withResolvers(), learning = { state:'ready', counts:{words:4} };
  const book = { id:'saved', language:'es', format:'epub', title:'Saved', learning };
  let queries = [];
  globalThis.fetch = async path => {
    if (path === '/api/library') return Response.json({books:[book],categories:[],demo:false});
    if (path.includes('/learning')) {
      queries.push(path);
      if (queries.length > 1) await held.promise;
      return Response.json({analysis:{...learning,chapterVersion:'v1'},narration:{audio:{state:'missing'}},
        chapters: queries.length === 1 ? [{key:'epub:0',title:'Stored chapter',narratable:true}] : undefined});
    }
    return Response.json({available:true,recordings:[],connected:false,job:null});
  };
  const ui = libraryScreen({progress:{},onRemove(){}});
  t.after(()=>{held.resolve();ui.dispose();});
  await ui.refresh();
  const open = () => $('[aria-label="Analysis and audio for Saved"]').click();
  open();
  await until(()=>$('#learning-chapters').textContent.includes('Stored chapter'));
  $('#learning-dialog').close();
  await delay(5);
  open();
  assert.match($('#learning-chapters').textContent,/Stored chapter/);
  await until(()=>queries.length === 2);
  assert.ok(queries[1].includes('chapterVersion=v1'));
  const row = $('#learning-chapters').firstChild;
  held.resolve(); await delay(20);
  assert.equal($('#learning-chapters').firstChild,row);
  $('#learning-dialog').close();
  await delay(10);
});

test('AI cleanup skips excluded pages, respects unsaved text, previews, and keeps undo per page', async t => {
  const dom = await browser(t), $ = selector => document.querySelector(selector), calls = [];
  let saved;
  globalThis.fetch = async (path, options) => {
    if (options.method === 'PUT') { saved = JSON.parse(options.body); return Response.json({revision:'new'}); }
    if (path.endsWith('/cleanup/jobs')) {
      const body = JSON.parse(options.body); calls.push(body);
      return Response.json({job:{id:'cleanup',state:'ready',revision:body.revision,suggestions:body.pages.map(page=>({
        page, original:body.edits.find(e=>e.page===page)?.text ?? 'page ' + page, text:'corrected ' + page,
      }))}});
    }
    const number = Number(path.split('=').at(-1));
    return Response.json({state:'ready',revision:'current',total:4,excluded:[2],page:{number,original:'page '+number,text:'page '+number,boxes:[]}});
  };
  reviewPdfText({ saved() {} }).open({id:'pdf',language:'es'});
  const form = $('#pdf-review-form'), text = form.elements.text;
  await until(()=>text.value === 'page 1' && !text.disabled);
  text.value = 'draft';
  text.dispatchEvent(new dom.window.Event('input'));
  $('#pdf-ai').open = true;
  $('#pdf-ai-scope').value = 'all';
  $('#pdf-ai-start').click();
  await until(()=>!$('#pdf-ai-review').hidden);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].pages,[1,3,4]);
  assert.deepEqual(calls[0].edits,[{page:1,text:'draft'}]);
  assert.equal($('#pdf-ai-before').value,'draft');
  assert.equal(text.value,'draft');
  assert.equal($('#pdf-review-save').disabled,true);
  $('#pdf-ai-reject').click();
  assert.equal($('#pdf-ai-page').value,'3');
  $('#pdf-ai-after').value = 'my correction';
  $('#pdf-ai-after').dispatchEvent(new dom.window.Event('input'));
  $('#pdf-ai-all').click();
  assert.equal(saved,undefined);
  form.elements.page.value = '3'; form.elements.page.dispatchEvent(new dom.window.Event('change'));
  await until(()=>text.value==='my correction' && !text.disabled);
  $('#pdf-review-undo').click();
  assert.equal(text.value,'page 3');
  $('#pdf-review-redo').click();
  assert.equal(text.value,'my correction');
  $('#pdf-review-save').click();
  await until(()=>!$('#pdf-review-dialog').open);
  assert.deepEqual(saved.edits.sort((a,b)=>a.page-b.page),[{page:1,text:'draft'},{page:3,text:'my correction'},{page:4,text:'corrected 4'}]);
});

test('the local split-word button previews repairs for included pages and saves only accepted changes', async t => {
  await browser(t);
  const $ = selector => document.querySelector(selector);
  const original = 'La lectura co- mienza.', text = 'La lectura comienza.';
  let request, saved;
  globalThis.fetch = async (path, options) => {
    if (options.method === 'PUT') { saved = JSON.parse(options.body); return Response.json({revision:'new'}); }
    if (path.endsWith('/cleanup/jobs')) {
      request = JSON.parse(options.body);
      return Response.json({job:{id:'local',state:'ready',revision:'current',wordsOnly:true,suggestions:[{page:1,original,text}]}});
    }
    return Response.json({state:'ready',revision:'current',total:3,excluded:[2],page:{number:1,original,text:original,boxes:[]}});
  };
  reviewPdfText({ saved() {} }).open({id:'pdf',language:'es'});
  const field = $('#pdf-review-form').elements.text;
  await until(() => field.value === original && !field.disabled);
  $('#pdf-ai').open = true;
  $('#pdf-ai-scope').value = 'all';
  $('#pdf-ai-headers').checked = true;
  $('#pdf-ai-join').click();
  await until(() => !$('#pdf-ai-review').hidden);
  assert.equal(request.wordsOnly, true);
  assert.equal(request.removeHeaders, false);
  assert.deepEqual(request.pages, [1,3]);
  assert.equal(field.value, original);
  assert.equal($('#pdf-ai-after').value, text);
  assert.equal(saved, undefined);
  $('#pdf-ai-apply').click();
  assert.equal(field.value, text);
  $('#pdf-review-save').click();
  await until(() => !$('#pdf-review-dialog').open);
  assert.deepEqual(saved.edits, [{page:1,text}]);
});

test('closing AI cleanup leaves the job running and reopening restores drafts, suggestions and stop', async t => {
  const dom = await browser(t), $ = selector => document.querySelector(selector);
  let job, stops = 0;
  globalThis.fetch = async (path, options) => {
    if (path.endsWith('/cleanup/jobs')) {
      job = {id:'abc',revision:'current',state:'queued',total:2,complete:0,draft:JSON.parse(options.body)};
      return Response.json({job});
    }
    if (path.endsWith('/abc/stop')) {
      stops++;
      job.state='stopped'; job.complete=1;
      job.suggestions=[{page:1,original:'manual',text:'corrected'}];
      return Response.json({job});
    }
    return Response.json({state:'ready',revision:'current',total:2,excluded:[],page:{number:1,original:'A',text:'A',boxes:[]},cleanup:job});
  };
  const editor = reviewPdfText({saved(){}}), book = {id:'pdf',language:'en'};
  editor.open(book);
  const text = $('#pdf-review-form').elements.text;
  await until(()=>!$('#pdf-ai-start').disabled && !$('#pdf-ai').hidden);
  text.value='manual'; text.dispatchEvent(new dom.window.Event('input'));
  $('#pdf-ai-scope').value='all';
  $('#pdf-ai-start').click();
  await until(()=>!$('#pdf-ai-running').hidden);
  $('#pdf-ai-background').click();
  await delay(10);
  assert.equal($('#pdf-review-dialog').open,false);
  assert.equal(stops,0);
  editor.open(book);
  await until(()=>!$('#pdf-ai-running').hidden);
  assert.equal(text.value,'manual');
  $('#pdf-ai-cancel').click();
  await until(()=>!$('#pdf-ai-review').hidden);
  assert.equal(stops,1);
  assert.equal($('#pdf-ai-after').value,'corrected');
  assert.equal(text.value,'manual');
  $('#pdf-review-dialog').close();
});

test('reuse PDF text keeps the heading controls available without an OCR model', async t => {
  const dom = await browser(t);
  let submitted;
  globalThis.fetch = async (_path, options) => {
    if (options.method === 'POST') {
      submitted = JSON.parse(options.body);
      return Response.json({ state: 'queued', mode: 'reflow' });
    }
    return Response.json({ available: true, languages: [], error: 'OCR offline', revision: 'scan-1' });
  };
  const ui = pdfOCR({ changed() {} });
  t.after(() => ui.dispose());
  ui.show({ id: 'reusable', format: 'pdf', title: 'A scanned book', ocrComplete: true, language: 'es' });
  const submit = document.querySelector('#ocr-submit');
  await until(() => !submit.disabled);
  const mode = document.querySelector('#ocr-form [name=mode]');
  assert.equal(mode.value, 'reflow');
  assert.equal(document.querySelector('#ocr-languages').disabled, true);
  assert.equal(document.querySelector('#ocr-error').hidden, true);
  mode.value = 'redo';
  mode.dispatchEvent(new dom.window.Event('change'));
  assert.equal(submit.disabled, true);
  document.querySelector('#ocr-reflow').click();
  assert.equal(mode.value, 'reflow');
  assert.equal(document.querySelector('#ocr-reflow').hidden, true);
  assert.equal(submit.disabled, false);
  document.querySelector('#ocr-layout [data-layout-sections]').click();
  document.querySelector('#ocr-layout [data-layout-chapters]').click();
  document.querySelector('#ocr-layout [data-layout-headers]').value = 'remove';
  submit.click();
  await until(() => submitted && !document.querySelector('#ocr-dialog').open);
  assert.deepEqual(submitted, { mode: 'reflow', sourceRevision: 'scan-1', headerMode: 'remove', sectionHeadings: true, chapterBreaks: true });
});

test('a newly completed scan defaults to reuse even if the library card is still stale', async t => {
  await browser(t);
  let opened;
  globalThis.fetch = async () => Response.json({
    available: true, revision: 'new', languages: ['spa'],
    job: { state: 'ready', mode: 'skip', inPlace: true, sectionHeadings: true, book: { id: 'finished', ocrComplete: true } },
  });
  const ui = pdfOCR({ changed() {}, editEpub(book) { opened = book; } });
  t.after(() => ui.dispose());
  ui.show({ id: 'finished', title: 'Book', format: 'pdf', language: 'es', ocrComplete: false });
  await until(() => !document.querySelector('#ocr-submit').disabled);
  assert.equal(document.querySelector('#ocr-form [name=mode]').value, 'reflow');
  assert.equal(document.querySelector('#ocr-layout [data-layout-sections]').checked, true);
  const tools = document.querySelector('#ocr-epub-tools');
  assert.equal(tools.hidden, false);
  tools.click();
  assert.equal(document.querySelector('#ocr-dialog').open, false);
  assert.equal(opened.id, 'finished');
  assert.equal(opened.ocrComplete, true);
});

test('the default translation action links to the original and only an explicit export creates an EPUB', async t => {
  await browser(t);
  const $ = selector => document.querySelector(selector);
  const dialog = $('#learning-dialog'), requests = [];
  const config = { enabled:true, languages:['en','es','pt'], source:'es', native:'en' };
  let saved, source;
  const book = { id:'uno', language:'es', format:'pdf' };
  globalThis.fetch = async (path, options = {}) => {
    if (options.method !== 'POST') return Response.json(config);
    const body = JSON.parse(options.body);
    requests.push([path,body]);
    if (path.endsWith('/sentence-translations'))
      return Response.json({id:'job',target:body.target,state:'ready',complete:2,total:2});
    return Response.json({...config,job:{target:body.target,state:'ready',complete:1,total:1,output:'copy'}});
  };
  const panel = translationPanel(dialog, async()=>{}, {
    readLink: b => '#read/'+b.id+'/epub', openSource: id => { source = id; },
    setSentences: (id, job) => { saved = [id,job]; },
  });
  function show() { panel.show(book,true); dialog.showModal(); panel.load(); }
  show();
  await until(()=>!$('#translation-options').hidden);
  assert.equal($('#translation-target').value,'en');
  assert.equal($('#translation-copy').open,false);
  assert.equal($('#translation-start').textContent,'Generate translation');
  $('#translation-start').click();
  await until(()=>!$('#translation-read').hidden);
  assert.equal($('#translation-read').getAttribute('href'),'#read/uno/epub/sentences');
  assert.deepEqual(requests,[['/api/books/uno/sentence-translations',{target:'en'}]]);
  assert.equal(saved[0],'uno');
  assert.equal(saved[1].target,'en');
  $('#translation-copy').open = true;
  $('#translation-audio').checked = true;
  $('#translation-copy-start').click();
  await until(()=>!$('#translation-open').hidden);
  assert.deepEqual(requests[1],['/api/books/uno/translation',{target:'en',mode:'epub',autoAudiobook:true}]);
  dialog.close();
  config.job = {state:'ready',target:'pt',output:'copy',complete:1,total:1};
  show();
  await until(()=>!$('#translation-options').hidden);
  assert.equal($('#translation-target').value,'en', 'prefer L1 for a new translation even with an older export');
  $('#translation-target').value = 'pt';
  $('#translation-target').dispatchEvent(new window.Event('change'));
  assert.equal($('#translation-start').textContent,'Link existing translation');
  assert.equal($('#translation-reuse').hidden,false);
  $('#translation-start').click();
  await until(()=>!$('#translation-read').hidden);
  assert.deepEqual(requests[2],['/api/books/uno/sentence-translations',{target:'pt'}]);
  dialog.close();
  config.original = 'uno';
  panel.show({...book,id:'copy'},true); dialog.showModal(); panel.load();
  await until(()=>!$('#translation-source').hidden);
  $('#translation-source').click();
  assert.equal(source,'uno');
  dialog.close();
});

test('blocked PDF save opens only this book’s active audio jobs and keeps the draft through a cancellation', async t => {
  let panel; t.after(()=>panel?.dispose());
  const dom = await browser(t), $ = selector => document.querySelector(selector);
  const jobs = [
    { id:'narration:one', label:'Generate audiobook', bookId:'pdf', kind:'narration', state:'running', cancellable:true },
    { id:'recording:two', label:'Sync audiobook with text', bookId:'other', kind:'recording', state:'queued', cancellable:true },
    { id:'analysis:one', label:'Analyze book', bookId:'pdf', kind:'analysis', state:'queued', cancellable:true },
  ];
  const attempts = [];
  let saved = false;
  globalThis.fetch = async (path, options) => {
    if (path === '/api/processes') return Response.json({accountId:'editor', jobs});
    if (options.method === 'DELETE') {
      assert.equal(path,'/api/processes/narration%3Aone');
      jobs.shift();
      return new Response(null,{status:204});
    }
    if (options.method === 'PUT') {
      attempts.push(JSON.parse(options.body));
      if (jobs[0].kind === 'narration') return Response.json({code:'BOOK_AUDIO_BUSY',error:'Audio is busy.'},{status:409});
      return Response.json({revision:'new'});
    }
    return Response.json({state:'ready',revision:'original',total:3,excluded:[2],page:{number:1,original:'Texto.',text:'Texto.',boxes:[]}});
  };
  panel = processQueue();
  panel.setAccount('editor');
  reviewPdfText({saved(){saved = true;}}).open({id:'pdf',language:'es'});
  const field = $('#pdf-review-form').elements.text;
  await until(() => field.value === 'Texto.' && !field.disabled);
  const open = $('#pdf-review-processes');
  assert.ok(open.hidden);
  field.value = 'Texto corregido.';
  field.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  $('#pdf-review-save').click();
  await until(()=>!open.hidden);
  assert.equal(jobs.length,3);
  open.click();
  const queue = $('#downloads-dialog');
  assert.ok(queue.open && $('#pdf-review-dialog').open);
  assert.equal($('#process-list').children.length,1);
  assert.equal($('#process-list article').dataset.process,'narration:one');
  assert.equal($('#process-queue-count').textContent,'3');
  queue.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'r',bubbles:true}));
  $('#process-list button').click();
  await until(()=>!$('#process-empty').hidden);
  assert.equal(jobs.length,2);
  $('#process-back button').click();
  assert.ok(!queue.open && $('#pdf-review-dialog').open);
  assert.equal(field.value,'Texto corregido.');
  assert.equal($('#pdf-review-undo').disabled,false);
  $('#pdf-review-save').click();
  await until(()=>saved);
  assert.deepEqual(attempts[0].edits,[{page:1,text:'Texto corregido.'}]);
  assert.deepEqual(attempts[0].excluded,[2]);
  assert.deepEqual(attempts[1],attempts[0]);
  $('#open-process-queue').click();
  assert.ok($('#process-back').hidden);
  assert.ok($('[data-process="recording:two"]') && $('[data-process="analysis:one"]'));
});

test('difficulty shows unseen fractions by language, blank pages and no stale results across books', async t => {
  const dom = await browser(t), $ = id => document.querySelector(id);
  let calls = 0, finish;
  const item = {language:'es', unit:'lemmas', unseen:1, total:4};
  const chart = difficultyPreview(async path => {
    calls++;
    if (path.includes('/old/')) return new Promise(resolve => { finish = resolve; });
    if (path.includes('/none/')) return { sections:[] };
    return { sections:[
      { number:1, title:'El río', byLanguage:[item] },
      { number:2, title:'Otra', byLanguage:[] },
      { number:3, title:'La luna', byLanguage:[{ language:'zh', unit:'characters', unseen:3, total:6 }] },
    ] };
  });
  const book = {id:'current', language:'es', format:'epub'}, analysis = {state:'ready'};
  const stale = chart.show({...book,id:'old'}, analysis);
  await chart.show(book,analysis);
  finish({sections:[]}); await stale;
  assert.equal($('#difficulty').hidden,false);
  assert.match($('#difficulty-location').textContent,/El río/);
  assert.match($('#difficulty-value').textContent,/1 \/ 4 · 25%/);
  $('#difficulty-cursor').value = '1';
  $('#difficulty-cursor').dispatchEvent(new dom.window.Event('input'));
  assert.equal($('#difficulty-value').textContent, '—');
  await chart.show(book,analysis);
  assert.equal(calls,2);
  assert.equal($('#difficulty-cursor').value,'1');
  $('#difficulty-language').value = 'zh';
  $('#difficulty-language').dispatchEvent(new dom.window.Event('change'));
  assert.match($('#difficulty-location').textContent,/La luna/);
  assert.match($('#difficulty-value').textContent,/50%/);
  for (let i=0; i<2; i++) await chart.show({...book,id:'none'},analysis);
  assert.equal($('#difficulty').hidden,true);
  await chart.show(book,{...analysis,nativeExcluded:true});
  await chart.show(book,analysis,true);
  assert.equal(calls,3);
});

test('report dialog restricts PDF edits to unique passages and keeps a suggestion if narration blocks saving', async t => {
  const dom = await browser(t), $ = id => document.querySelector(id);
  const book = { id:'one', format:'pdf', canEdit:true };
  const requests = [], notices = [];
  const reports = textReports({book:()=>book,available:()=>true,locate:()=>2,notify:s=>notices.push(s),
    request:async(path,opts) => {
      if (!opts.method) return { state:'ready', revision:'r', sourceRevision:'', excluded:[1], page:{number:2,text:'Ella co-\n mienza aquí. Ella lee.'} };
      requests.push({path,...opts});
      if (opts.method==='PUT') throw Object.assign(new Error(),{details:{code:'BOOK_AUDIO_BUSY'}});
    }});
  t.after(reports.reset);
  assert.equal(reports.open(null,'Ella'),true);
  await until(() => $('#text-error-status').textContent.includes('unique'));
  assert.equal($('#text-error-apply').hidden,true);
  $('#text-error-dialog').close();
  reports.open(null,'co- mienza');
  await until(() => !$('#text-error-apply').hidden);
  assert.equal($('#text-error-quote mark').textContent,'co-\n mienza');
  const input=$('#text-error-replacement');
  input.value='comienza';input.dispatchEvent(new dom.window.Event('input'));
  $('#text-error-apply').click();
  await until(()=>$('#text-error-problem').textContent.includes('audio'));
  assert.deepEqual(requests[0].body,{fromReader:true,revision:'r',excluded:[1],edits:[{page:2,text:'Ella comienza aquí. Ella lee.'}]});
  assert.equal(input.value,'comienza');
  $('#text-error-save').click();
  await until(()=>!$('#text-error-dialog').open);
  assert.equal(requests[1].path,'/api/books/one/text-errors');
  assert.deepEqual(requests[1].body,{target:2,excerpt:'co- mienza',revision:'',suggestion:'comienza'});
  book.canEdit=false;
  reports.open(null,'Ella');
  assert.equal($('#text-error-apply').hidden,true);
  assert.equal($('#text-error-save').textContent,'Send to book owner');
  $('#text-error-remove').click();
  $('#text-error-save').click();
  await until(()=>!$('#text-error-dialog').open);
  assert.equal(requests[2].body.suggestion,null);
  assert.equal(requests[2].method,'POST');
});

test('demo book actions show EPUB tools but omit restricted processing actions', async t => {
  await browser(t);
  const books = [{ id: 'sample', title: 'Sample', format: 'epub', language: 'es' }];
  globalThis.fetch = async () => Response.json({
    books, demo: true, categories: [], sentenceTranslationEnabled: true, storage: { available: false },
  });
  const ui = libraryScreen({ progress: {} });
  t.after(() => ui.dispose());
  await ui.refresh();
  for (const id of ['select-books', 'bulk-all', 'bulk-actions']) document.getElementById(id).click();
  const option = key => document.querySelector('#bulk-picker button[value="' + key + '"]');
  for (const key of ['audio', 'translate', 'resync']) assert.equal(option(key), null);
  option('epub').click();
  assert.equal(document.querySelector('#bulk-epub-fields').hidden, false);
  document.querySelector('#bulk-back').click();
  assert.equal(document.activeElement, option('epub'));
});

test('batch tools preserve pick order, filter incompatible titles and retry only failed revisions', async t => {
  const { window } = await browser(t), get = selector => document.querySelector(selector);
  const books = [
    { id:'a', language:'es', format:'epub' }, { id:'b', language:'pt-BR', format:'pdf', epubRevision:'ocr' },
    { id:'c', language:'es', format:'pdf', l1Folder:true }, { id:'d', language:'es', format:'epub', sharedWithMe:true },
  ].map(book => ({ title:book.id, author:'', ...book }));
  const requests = [];
  globalThis.fetch = async (path, options) => {
    if (path === '/api/library') return Response.json({ books, categories:[], sentenceTranslationEnabled:true, storage:{available:false} });
    assert.equal(path, '/api/library/bulk');
    const body = JSON.parse(options.body);
    requests.push(body);
    if (body.action === 'epub' && body.bookIds.length > 1) return Response.json({
      count:1, failed:['b'], errors:[{id:'b', message:'Wait until the EPUB text has been indexed.'}],
    });
    return Response.json({ count:body.bookIds.length, failed:[] });
  };
  const ui = libraryScreen({ progress:{}, preferences:()=>({ nativeLanguage:'pt', showSharedBooks:true }) });
  t.after(() => ui.dispose());
  await ui.refresh();
  const change = (selector, value) => {
    const field = get(selector);
    field.value = value;
    field.dispatchEvent(new window.Event('change'));
    assert.equal(field.value, value);
  };
  const pick = action => {
    get('#select-books').click();
    for (const id of ['b','a','c','d']) get('.book-check[value="'+id+'"]').click();
    get('#bulk-actions').click();
    get('#bulk-picker button[value="' + action + '"]').click();
  };
  async function submit() {
    get('#bulk-apply').click();
    await until(() => !get('#bulk-dialog').open && !get('#bulk-back').disabled);
  }
  pick('translate');
  assert.equal(get('#bulk-translation-target').value, 'pt');
  assert.equal(get('#bulk-titles').textContent, 'a');
  assert.equal(get('#bulk-skipped-count').textContent, '2');
  change('#bulk-translation-target','en');
  await submit();
  assert.deepEqual(requests[0], { action:'translate', target:'en', bookIds:['b','a'] });

  pick('epub');
  assert.equal(get('#bulk-apply').disabled,true);
  change('[data-revision="removeLinks"]','on');
  change('[data-revision="detectHeadings"]','off');
  change('#bulk-pattern-mode','add');
  assert.equal(get('#bulk-apply').disabled,true);
  const formulas = get('#bulk-epub-fields .exclusion-patterns textarea');
  assert.ok(formulas.closest('details').open);
  formulas.value = 'Page number';
  formulas.dispatchEvent(new window.Event('input', { bubbles: true }));
  get('#bulk-epub-fields input[value="[number]"]').click();
  get('#bulk-apply').click();
  await until(() => !get('#bulk-failures').hidden && !get('#bulk-back').disabled);
  assert.match(get('#bulk-failures').textContent,/indexed/);
  assert.equal(get('#bulk-titles').textContent,'b');
  assert.deepEqual(requests[1], { action:'epub', bookIds:['b','a'], settings:{removeLinks:true,detectHeadings:false,addPatterns:['Page number','[number]']} });
  await submit();
  assert.deepEqual(requests[2], { ...requests[1], bookIds:['b'] });

  pick('audio');
  assert.equal(get('#bulk-replace-audio').checked,false);
  get('#bulk-replace-audio').click();
  await submit();
  assert.deepEqual(requests[3], { action:'audio', bookIds:['b','a','c'], replace:true });
  pick('audio');
  assert.equal(get('#bulk-replace-audio').checked,false);
});

test('bulk re-sync previews owned books, ignores stale checks and retries only the failed recording', async t => {
  const {window}=await browser(t), get=s=>document.querySelector(s);
  const books=['one','empty','two','shared'].map(id=>({id,title:id,format:'epub',language:'es',sharedWithMe:id==='shared'}));
  let release, checks=0;
  const submitted=[];
  globalThis.fetch=async (path,options)=>{
    if (path==='/api/library') return Response.json({books,categories:[],storage:{available:false}});
    assert.equal(path,'/api/library/bulk');
    const body=JSON.parse(options.body);
    assert.equal(body.action,'resync');
    if (body.preview) {
      assert.deepEqual(body.bookIds,['two','empty','one']);
      if (!checks++) return new Promise(resolve=>{release=()=>resolve(Response.json({recordings:{empty:'wrong'}}));});
      if (checks===2) return Response.json({recordings:{}});
      return Response.json({recordings:{one:'first',two:'second'}});
    }
    submitted.push(body);
    return Response.json(submitted.length===1?{count:1,failed:['two'],errors:[{id:'two',message:'Busy'}]}:{count:1,failed:[]});
  };
  const library=libraryScreen({progress:{},preferences:()=>({showSharedBooks:true})});
  t.after(()=>library.dispose());
  await library.refresh();
  const pick=value=>{
    if (get('#bulk-picker').hidden) get('#bulk-back').click();
    get('#bulk-picker button[value="' + value + '"]').click();
  };
  get('#select-books').click();
  for(const id of ['two','empty','shared','one']) get('.book-check[value="'+id+'"]').click();
  get('#bulk-actions').click();
  pick('resync');
  assert.equal(get('#bulk-apply').disabled,true);
  assert.equal(get('#bulk-resync-check').hidden,false);
  pick('audio');
  release();
  await delay(0);
  assert.equal(get('#bulk-titles').textContent,'twoemptyone');
  pick('resync');
  await until(()=>get('#bulk-resync-check').hidden);
  assert.equal(get('#bulk-apply').disabled,true);
  assert.equal(get('#bulk-skipped').open,true);
  pick('audio');
  pick('resync');
  await until(()=>!get('#bulk-apply').disabled);
  assert.equal(get('#bulk-titles').textContent,'twoone');
  assert.equal(get('#bulk-excluded').hidden,false);
  assert.equal(get('#bulk-skipped-books').textContent,'empty');
  assert.equal(get('#bulk-audio-fields').hidden,true);
  get('#bulk-apply').click();
  await until(()=>!get('#bulk-failures').hidden && !get('#bulk-apply').disabled);
  assert.equal(get('#bulk-titles').textContent,'two');
  get('#bulk-apply').click();
  await until(()=>!get('#bulk-dialog').open);
  assert.deepEqual(submitted,[
    {action:'resync',bookIds:['two','one'],recordings:{two:'second',one:'first'}},
    {action:'resync',bookIds:['two'],recordings:{two:'second'}},
  ]);
});

test('sentence strip switches language on the same cue and discards late responses without losing the manual choice', async t => {
  const { window } = await browser(t), get = selector => document.querySelector(selector);
  const saved = ['fr','en','pt'].map(target => ({ id:target, target, state:'ready' }));
  const book = {id:'test', language:'es', sentenceTranslation:saved[1], sentenceTranslations:saved};
  let release;
  const reader = sentenceReader({ book:()=>book, renderer:()=>({ audioUnit:()=>({key:'epub:0'}) }), closeSummary(){},
    async request(path) {
      const target = new URL(path, 'https://langy.test').searchParams.get('target');
      if (target === 'fr') await new Promise(resolve => { release=resolve; });
      return {job:{target,state:'ready'}, text:'Hola. Adiós.', pairs:[
        {from:0,to:5,translation:target+' 1'}, {from:6,to:12,translation:target+' 2'}]};
    } });
  t.after(reader.close);
  reader.available(true);
  reader.sync({key:'epub:0',from:6});
  reader.open();
  const meaning = () => get('#sentence-meaning').textContent;
  const switchTo = target => {
    get('#sentence-target').value = target;
    get('#sentence-target').dispatchEvent(new window.Event('change'));
  };
  await until(()=>meaning() === 'en 2');
  assert.equal(get('#sentence-language').hidden, false);
  switchTo('fr');
  await until(()=>release);
  switchTo('pt');
  await until(()=>meaning() === 'pt 2');
  release();
  await delay(20);
  reader.available(true);
  assert.equal(meaning(), 'pt 2');
  reader.toggle(); reader.toggle();
  await until(()=>meaning() === 'pt 2');
  reader.available(false); reader.available(true);
  reader.open('en');
  // Leaving a book clears its audio cue. New books start on the visible sentence.
  await until(()=>meaning() === 'en 1');
  assert.equal(get('#sentence-target').value,'en');
});

test('translation panel selects L1, opens a chosen language explicitly and permits parallel language requests', async t => {
  const { window } = await browser(t), get = selector => document.querySelector(selector);
  const dialog = get('#learning-dialog');
  const saved = ['fr','en'].map(target=>({id:target,target,state:'ready',complete:2,total:2}));
  const config = { enabled:true, languages:['es','en','fr','pt'], native:'en', source:'es', sentenceTranslations:saved,
    jobs:[{target:'fr',state:'ready',output:'french',complete:1,total:1}] };
  let snapshot;
  globalThis.fetch = async (_, options={}) => options.method === 'POST'
    ? Response.json({id:'pt',target:'pt',state:'queued',complete:0,total:0}) : Response.json(config);
  const panel = translationPanel(dialog, async()=>{}, {readLink:()=> '#read/book', setSentences:(_, job, jobs)=>{snapshot={job,jobs};}});
  panel.show({id:'book',language:'es'},true); dialog.showModal(); panel.load();
  await until(()=>snapshot);
  const change = code => {
    get('#translation-target').value=code;
    get('#translation-target').dispatchEvent(new window.Event('change'));
  };
  assert.equal(get('#translation-target').value,'en');
  change('fr');
  assert.equal(get('#translation-open').getAttribute('href'),'#read/french');
  assert.equal(get('#translation-read').getAttribute('href'),'#read/book/sentences/fr');
  change('pt');
  assert.equal(get('#translation-open').hidden,true);
  assert.equal(get('#translation-read').hidden,true);
  get('#translation-start').click();
  await until(()=>snapshot.jobs.length===3);
  assert.equal(snapshot.job.target,'en');
  assert.equal(get('#translation-start').hidden,true);
  assert.equal(get('#translation-target').disabled,false);
  change('en');
  assert.equal(get('#translation-start').disabled,false);
  assert.equal(get('#translation-read').getAttribute('href'),'#read/book/sentences/en');
  dialog.close();
});

test('Delete reviews only owned books, respects text input and retries only failed deletions', async t => {
  const { window } = await browser(t), get = selector => document.querySelector(selector);
  let books = ['Alpha', 'Beta', 'Received'].map(title => ({
    title, id: title, format: 'epub', language: 'es', author: '', canEdit: title !== 'Received', sharedWithMe: title === 'Received',
  }));
  const calls = [], removed = [];
  globalThis.fetch = async (path, options) => {
    if (path === '/api/library') return Response.json({ books, categories: [], storage: { available: false } });
    assert.equal(options.method, 'DELETE');
    const id = path.split('/').pop();
    calls.push(id);
    if (id === 'Beta' && calls.length === 2) return Response.json({ error: 'Try again' }, { status: 409 });
    books = books.filter(book => book.id !== id);
    return new Response(null, { status: 204 });
  };
  const ui = libraryScreen({ progress: {}, onRemove: id => removed.push(id) });
  t.after(() => ui.dispose());
  await ui.refresh();
  get('#select-books').click();
  get('#bulk-all').click();
  const press = selector => get(selector).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
  press('#search');
  assert.equal(get('#bulk-dialog').open, false);
  press('#bulk-all');
  assert.equal(get('#bulk-dialog').open, true);
  assert.equal(document.activeElement, get('#bulk-apply'));
  assert.equal(get('#bulk-titles').children.length, 2);
  assert.equal(get('#bulk-delete-warning').hidden, false);
  get('#bulk-dialog').close();
  assert.deepEqual(calls, []);
  press('#bulk-all');
  get('#bulk-apply').click();
  await until(() => !get('#bulk-failures').hidden);
  assert.deepEqual(removed, ['Alpha']);
  assert.equal(get('#bulk-titles').textContent, 'Beta');
  get('#bulk-apply').click();
  await until(() => get('#bulk-toolbar').hidden);
  assert.deepEqual(calls, ['Alpha', 'Beta', 'Beta']);
  assert.deepEqual(removed, ['Alpha', 'Beta']);
});

test('Mandarin sentence highlight keeps the full clause and punctuation when only interior words match', async t => {
  const { window } = await browser(t);
  const root = document.querySelector('#viewer');
  root.innerHTML = '<p>下午，<em>小林走出图书</em>馆。外面下雨了。</p>';
  const text = root.textContent, split = text.indexOf('外面');
  window.CSS = { highlights: new Map() };
  window.Highlight = class extends Set { constructor(range) { super([range]); } };
  const track = trackText(root, 'zh-Hans');
  track.visible = () => true;
  const match = track.match;
  track.match = source => new Map([...match(source)].filter(([, word]) => word.from >= 3 && word.to <= 9));
  const book = { id: 'demo-story-zh', language: 'zh-Hans', sentenceTranslation: { target: 'en' } };
  const reader = sentenceReader({
    book: () => book, renderer: () => ({ audioUnit: () => ({ key: 'epub:0', root, track: () => track }) }),
    closeSummary() {},
    request: async () => ({ text, job: { target: 'en', state: 'ready' }, pairs: [
      { from: 0, to: split, translation: 'That afternoon, Xiaolin walked out of the library.' },
      { from: split, to: text.length, translation: 'It was raining outside.' },
    ] }),
  });
  t.after(reader.close);
  reader.available(true);
  reader.sync({ key: 'epub:0', from: 7 });
  reader.open();
  const ranges = () => [...window.CSS.highlights.get('langy-sentence')].map(String);
  await until(() => window.CSS.highlights.has('langy-sentence'));
  assert.deepEqual(ranges(), ['下午，小林走出图书馆。']);
  reader.sync({ key: 'epub:0', from: split });
  assert.deepEqual(ranges(), ['外面下雨了。']);
  assert.equal(document.querySelector('#sentence-meaning').textContent, 'It was raining outside.');
});

test('EPUB highlights the whole Mandarin sentence across layout spaces and unmatched final words', async t => {
  const { window } = await browser(t);
  const root = document.querySelector('#viewer');
  const sentence = '小林去了食堂；今天，那里也没有饭。';
  const text = sentence + '他回家了。';
  root.innerHTML = '<p>小林去了食堂； 今天，那里<em>也没有</em>饭。他回家了。</p>';
  window.CSS = { highlights: new Map() };
  window.Highlight = class extends Set { constructor(range) { super([range]); } };
  const track = trackText(root, 'zh-Hans');
  const match = track.match;
  track.match = words => new Map([...match(words)].filter(([, word]) => word.to <= track.text.indexOf('饭。')));
  const reader = sentenceReader({
    book: () => ({ id: 'story', language: 'zh-Hans', sentenceTranslation: { target: 'en' } }),
    renderer: () => ({ audioUnit: () => ({ key: 'epub:0', root, track: () => track }) }),
    closeSummary() {},
    request: async () => ({ text, job: { target: 'en', state: 'ready' }, pairs: [
      { from: 0, to: sentence.length, translation: 'First sentence' },
    ] }),
  });
  t.after(reader.close);
  reader.available(true);
  reader.sync({ key: 'epub:0', from: 2 });
  reader.open();
  await until(() => window.CSS.highlights.has('langy-sentence'));
  const [range] = window.CSS.highlights.get('langy-sentence');
  assert.equal(String(range).replace(/\s/gu, ''), sentence);
});

test('Mandarin sentence boundaries and taps survive an invisible break inside the final word', async t => {
  const { window } = await browser(t);
  const root = document.querySelector('#viewer');
  const first = '小林今年十岁，她是一个小学生。', second = '她有一个新朋友。';
  const text = first + second;
  root.innerHTML = '<p><u>小林</u>今年十岁，她是一个小&#8203;<em>学生</em>。她有一个新朋友。</p>';
  window.CSS = { highlights: new Map() };
  window.Highlight = class extends Set { constructor(range) { super([range]); } };
  const track = trackText(root, 'zh-Hans');
  track.visible = () => true;
  const reader = sentenceReader({
    book: () => ({ id: 'story', language: 'zh-Hans', sentenceTranslation: { target: 'en' } }),
    renderer: () => ({ audioUnit: () => ({ key: 'epub:0', root, track: () => track }) }),
    closeSummary() {},
    request: async () => ({ text, job: { target: 'en', state: 'ready' }, pairs: [
      { from: 0, to: first.length, translation: 'First sentence' },
      { from: first.length, to: text.length, translation: 'Second sentence' },
    ] }),
  });
  t.after(reader.close);
  reader.available(true);
  reader.open();
  const marked = () => String([...window.CSS.highlights.get('langy-sentence')][0]).replaceAll('\u200b', '');
  await until(() => window.CSS.highlights.has('langy-sentence'));
  assert.equal(marked(), first);
  reader.sync({ key: 'epub:0', from: first.length });
  assert.equal(marked(), second);
  reader.point(root.querySelector('em').firstChild, 0);
  assert.equal(marked(), first);
});

test('EPUB sentence highlights keep punctuation and taps aligned across hidden glossary references', async t => {
  const { window } = await browser(t);
  const root = document.querySelector('#viewer');
  root.innerHTML = '<h2>第一课</h2><p>小林十岁，她是一个<a>小学生</a>。小林有一个<em>新朋友</em>。小林十岁，她是一个小学生。</p>';
  const sentences = ['小林十岁[1]，她是一个小学生[2]。', '小林有一个新[3]朋友。', '小林十岁[10]，她是一个小学生[11]。'];
  let text = '第一课 ';
  const pairs = sentences.map((value, i) => {
    const from = text.length;
    text += value;
    return { from, to: text.length, translation: String(i) };
  });
  window.CSS = { highlights: new Map() };
  window.Highlight = class extends Set { constructor(range) { super([range]); } };
  const track = trackText(root, 'zh-Hans');
  track.visible = () => true;
  const book = { id: 'story', language: 'zh-Hans', sentenceTranslation: { target: 'en' },
    epubPatterns: { patterns: ['[number]'], sectionKeys: ['epub:8'] } };
  const reader = sentenceReader({
    book: () => book, renderer: () => ({ audioUnit: () => ({ key: 'epub:8', root, track: () => track }) }),
    closeSummary() {},
    request: async () => ({ text, job: { target: 'en', state: 'ready' }, pairs }),
  });
  t.after(reader.close);
  reader.available(true);
  reader.sync({ key: 'epub:8', from: pairs[0].from });
  reader.open();
  const marked = () => [...window.CSS.highlights.get('langy-sentence')][0];
  await until(() => window.CSS.highlights.has('langy-sentence'));
  assert.equal(String(marked()), '小林十岁，她是一个小学生。');
  reader.sync({ key: 'epub:8', from: pairs[2].from });
  assert.equal(String(marked()), '小林十岁，她是一个小学生。');
  assert.equal(marked().startContainer, root.querySelector('p').lastChild);
  reader.point(root.querySelector('em').firstChild, 1);
  assert.equal(String(marked()), '小林有一个新朋友。');
  assert.equal(document.querySelector('#sentence-meaning').textContent, '1');
});

test('sentence highlights keep closing punctuation but skip trailing spaces without changing offsets', async t => {
  const { window } = await browser(t);
  const root = document.querySelector('#viewer');
  const first = 'He said “Yes.”', next = 'Then he left.';
  const text = first + ' \u00a0\u200b' + next;
  const split = text.indexOf(next);
  root.textContent = text;
  window.CSS = { highlights: new Map() };
  window.Highlight = class extends Set { constructor(range) { super([range]); } };
  const track = trackText(root, 'en');
  const reader = sentenceReader({
    book: () => ({ id: 'story', language: 'en', sentenceTranslation: { target: 'es' } }),
    renderer: () => ({ audioUnit: () => ({ key: 'epub:0', root, track: () => track }) }),
    closeSummary() {},
    request: async () => ({ text, job: { target: 'es', state: 'ready' }, pairs: [
      { from: 0, to: split, translation: 'Primera' },
      { from: split, to: text.length, translation: 'Segunda' },
    ] }),
  });
  t.after(reader.close);
  reader.available(true);
  reader.sync({ key: 'epub:0', from: 0 });
  reader.open();
  await until(() => window.CSS.highlights.has('langy-sentence'));
  const marked = () => String([...window.CSS.highlights.get('langy-sentence')][0]);
  assert.equal(marked(), first);
  reader.sync({ key: 'epub:0', from: split });
  assert.equal(marked(), next);
  assert.equal(root.textContent, text);
});

test('green highlights keep spaced closing quotes with dialogue across saved PDF boundaries', async t => {
  const { window } = await browser(t);
  const root = document.querySelector('#viewer');
  const first = '小林说：“下雨了。', second = '“真的吗？”', last = '她说：「是的！';
  const text = first + ' ”' + second + last + '\n」';
  root.textContent = text;
  window.CSS = { highlights: new Map() };
  window.Highlight = class extends Set { constructor(range) { super([range]); } };
  const track = trackText(root, 'zh-Hans');
  const pairs = [
    { from: 0, to: first.length, translation: 'One' },
    { from: first.length + 1, to: text.indexOf(last), translation: 'Two' },
    { from: text.indexOf(last), to: text.length - 2, translation: 'Three' },
  ];
  const reader = sentenceReader({
    book: () => ({ id: 'story', language: 'zh-Hans', sentenceTranslation: { target: 'en' } }),
    renderer: () => ({ audioUnit: () => ({ key: 'pdf:1', root, track: () => track }) }),
    closeSummary() {},
    request: async () => ({ text, job: { target: 'en', state: 'ready' }, pairs }),
  });
  t.after(reader.close);
  reader.available(true);
  const cue = from => reader.sync({ key: 'pdf:1', from });
  cue(0);
  reader.open();
  await until(() => window.CSS.highlights.has('langy-sentence'));
  const marked = () => String([...window.CSS.highlights.get('langy-sentence')][0]);
  assert.equal(marked(), first + ' ”');
  cue(text.indexOf(second));
  assert.equal(marked(), second);
  cue(text.indexOf(last));
  assert.equal(marked(), last + '\n」');
  assert.equal(pairs[0].to, first.length);
  assert.equal(root.textContent, text);
});
