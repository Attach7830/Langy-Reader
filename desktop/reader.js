import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/spectral/latin-400.css';
import '@fontsource/noto-sans-sc/400.css';
import '@fontsource/noto-sans-tc/400.css';
import '../src/styles.css';
import './desktop.css';
import { $, $$, api, drawIcons, element, icon, message } from '../src/ui.js';
import { getProgress, getSettings, languageName, saveProgress, saveSettings, updateAppearance } from '../src/settings.js';
import { bookContents } from '../src/book-contents.js';
import { readingBookmarks } from '../src/bookmarks.js';
import { phraseHelp } from '../src/phrase-help.js';
import { pinyinOverlay } from '../src/pinyin.js';
import { wordHelp } from '../src/words.js';
import { bookLanguages } from '../shared/language.js';

const libraryScreen = $('#desktop-library'), readerScreen = $('#desktop-reader'), viewer = $('#viewer');
const previous = $('#previous-page'), next = $('#next-page'), sections = $('#open-sections'), bookmark = $('#open-bookmarks');
const progress = getProgress();
let settings = getSettings();
settings.mode = settings.mode === 'off' ? 'off' : 'synonyms';
let active, renderer, position, load, busy = false;
let books = [], editing, editingBusy = false, uploadLimit = 0;

const book = () => active;
const preferences = () => settings;
const words = wordHelp({ preferences, request: api, dictionaryOnly: true, languages: () => bookLanguages(active),
  onlineDictionary(body, signal) {
    if (settings.onlineDictionary === false || navigator.onLine === false) return null;
    return api('/api/dictionary/online', { method: 'POST', body, signal, process: false });
  },
});
const pinyin = pinyinOverlay({ host: viewer, preferences, renderer: () => renderer, book, request: api });
const bookmarks = readingBookmarks({ book, position: () => position && { ...position, label: position.label.slice(0, 200) }, go: (target) => move(0, target), request: api });
const contents = bookContents({ renderer: () => renderer, book, bookmarks, go: (target) => move(0, target), focus: () => viewer.focus() });
const phrases = phraseHelp({ book, preferences, request: api, explanations: false, roots: () => renderer?.readingRoots() || [],
  onBookmark(range, passage) {
    const target = renderer?.bookmarkTarget(range);
    return target != null && bookmarks.openSelection(target, passage);
  },
  onSelection: words.clear,
});

function controls() {
  const ready = Boolean(renderer && !busy);
  previous.disabled = !ready || !position?.previous;
  next.disabled = !ready || !position?.next;
  sections.disabled = bookmark.disabled = !ready;
}

function relocated(info) {
  position = info;
  $('#reading-page').textContent = info.label;
  $('#reading-section').textContent = info.heading || info.detail;
  $('#reading-percent').textContent = Number.isFinite(info.percent) ? Math.round(info.percent * 100) + '%' : '';
  progress[active.id] = { target: info.target, percent: info.percent };
  saveProgress(progress);
  controls();
  pinyin.refresh();
}

async function move(direction, target) {
  if (!renderer || busy || target == null && !(direction < 0 ? position?.previous : position?.next)) return;
  const current = load;
  busy = true;
  controls();
  words.clear();
  phrases.clear();
  message('#reading-message');
  try {
    if (target == null) await renderer.move(direction);
    else await renderer.go(target);
  } catch (error) { if (load === current) message('#reading-message', error.message); }
  finally { if (load === current) { busy = false; controls(); } }
}

function keydown(event) {
  if (!active || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing
    || document.querySelector('dialog[open]') || event.target.closest?.('button, input, textarea, select, [contenteditable]')) return;
  if (phrases.keydown(event) || words.keydown(event)) return;
  const key = event.key.toLowerCase();
  const selected = event.target.ownerDocument?.getSelection()?.isCollapsed === false;
  if (key === 'k' && selected) { event.preventDefault(); phrases.bookmark(); }
  if (selected) return;
  if (key === 'arrowleft' || key === 'arrowright' || key === ' ') {
    event.preventDefault();
    void move(key === 'arrowleft' ? -1 : 1);
  } else if (key === 'm') { event.preventDefault(); void bookmarks.open(); }
  else if (key === 'f') { event.preventDefault(); void toggleFullscreen(); }
}

function closeBook() {
  load?.abort();
  load = undefined;
  renderer?.destroy();
  renderer = active = position = undefined;
  busy = false;
  bookmarks.reset();
  words.reset();
  phrases.clear();
  pinyin.clear();
  viewer.replaceChildren();
  readerScreen.hidden = true;
  libraryScreen.hidden = false;
}

async function openBook(entry) {
  closeBook();
  active = entry;
  const request = load = new AbortController();
  const signal = request.signal;
  libraryScreen.hidden = true;
  readerScreen.hidden = false;
  $('#reading-title').textContent = entry.title;
  $('#reading-page').textContent = $('#reading-percent').textContent = $('#reading-section').textContent = '';
  $('#appearance-form').elements.zoom.value = '1';
  const pdf = entry.format === 'pdf';
  viewer.classList.toggle('pdf-viewer', pdf);
  controls();
  message('#reading-message', 'Opening book…');
  const hooks = {
    position(info) { if (load === request) relocated(info); },
    error(error) { if (load === request) message('#reading-message', error.message); },
    followLink: (target) => move(0, target),
    layout: pinyin.refresh,
    keydown,
    bindWords(root, language, context) {
      const unbindWord = words.bind(root, language, context), unbindPhrase = phrases.bind(root);
      return () => { unbindWord(); unbindPhrase(); };
    },
  };
  const url = `/api/books/${encodeURIComponent(entry.id)}/file`;
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('This book file could not be opened.');
    const archive = await response.arrayBuffer();
    const config = { host: viewer, url, position: progress[entry.id]?.target, language: entry.language, settings, hooks, signal };
    const opened = pdf ? await (await import('../src/pdf.js')).openPdf({ ...config, data: new Uint8Array(archive) })
      : await (await import('../src/epub.js')).openEpub({ ...config, archive });
    if (signal.aborted) { opened.destroy(); return; }
    renderer = opened;
    message('#reading-message');
    controls();
    pinyin.refresh();
    viewer.focus({ preventScroll: true });
  } catch (error) { if (!signal.aborted) message('#reading-message', error.message); }
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await readerScreen.requestFullscreen();
  } catch { message('#reading-message', 'Full screen is unavailable.'); }
}

function renderLibrary() {
  const filter = $('#book-filter').value.trim().toLocaleLowerCase();
  const visible = books.filter(({ title, author }) => `${title} ${author}`.toLocaleLowerCase().includes(filter));
  const cards = visible.map((entry) => {
    const card = element('article', 'desktop-book'), open = element('button', 'desktop-book-open');
    open.type = 'button';
    const cover = element('span', 'desktop-cover');
    if (entry.thumbnailType) {
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      image.src = `/api/books/${encodeURIComponent(entry.id)}/cover`;
      cover.append(image);
    } else cover.append(icon('book-open'));
    open.append(cover, element('strong', '', entry.title));
    open.addEventListener('click', () => void openBook(entry));
    const percent = progress[entry.id]?.percent;
    const metadata = [entry.author, languageName(entry.language), entry.format.toUpperCase(),
      Number.isFinite(percent) ? `${Math.round(percent * 100)}% read` : ''].filter(Boolean);
    const edit = element('button', 'button quiet small', 'Book details');
    edit.type = 'button';
    edit.setAttribute('aria-label', 'Edit ' + entry.title);
    edit.addEventListener('click', () => showDetails(entry));
    card.append(open, element('p', 'field-note', metadata.join(' · ')), edit);
    return card;
  });
  $('#local-books').replaceChildren(...cards);
  message('#empty-shelf', cards.length ? '' : filter ? 'No matching books.' : 'Add an EPUB or PDF to begin.');
  drawIcons();
}

async function refreshLibrary() {
  try {
    ({ books, maxUpload: uploadLimit } = await api('/api/library'));
    renderLibrary();
    $('#add-books').disabled = false;
  } catch (error) { message('#library-error', error.message); }
}

const files = $('#book-files'), add = $('#add-books');
add.disabled = true;
add.addEventListener('click', () => files.click());
files.addEventListener('change', async () => {
  const chosen = Array.from(files.files), failures = [];
  files.value = '';
  add.disabled = true;
  message('#library-error');
  for (const file of chosen) {
    message('#import-status', `Adding ${file.name}…`);
    try {
      if (file.size > uploadLimit) throw new Error(`Books must be ${uploadLimit / 1024 ** 2} MB or smaller.`);
      const response = await fetch('/api/library?' + new URLSearchParams({ name: file.name }), { method: 'POST', body: file });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
    } catch (error) { failures.push(`${file.name} · ${error.message}`); }
  }
  message('#import-status');
  message('#library-error', failures.join('\n'));
  await refreshLibrary();
});

const details = $('#book-details'), detailsFields = $('#details-form').elements;
function showDetails(entry) {
  editing = entry;
  for (const name of ['title', 'author', 'language']) detailsFields[name].value = entry[name];
  message('#details-error');
  details.showModal();
}

async function changeBook(method, body) {
  if (editingBusy) return;
  const entry = editing;
  editingBusy = $('#remove-book').disabled = $('#save-details').disabled = true;
  try {
    await api('/api/books/' + encodeURIComponent(entry.id), { method, body });
    if (method === 'DELETE') { delete progress[entry.id]; saveProgress(progress); }
    if (editing === entry && details.open) details.close();
    await refreshLibrary();
  } catch (error) { if (editing === entry) message('#details-error', error.message); }
  finally { editingBusy = $('#remove-book').disabled = $('#save-details').disabled = false; }
}

$('#details-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void changeBook('PATCH', Object.fromEntries(new FormData(event.currentTarget)));
});
$('#remove-book').addEventListener('click', () => {
  if (window.confirm(`Remove “${editing.title}” and its bookmarks from this library?`)) void changeBook('DELETE');
});

const appearance = $('#appearance'), form = $('#appearance-form');
for (const button of $$('[data-appearance]')) button.addEventListener('click', () => {
  words.clear();
  phrases.clear();
  form.elements.theme.value = settings.theme;
  form.elements.size.value = settings.size;
  form.elements.size.closest('label').hidden = active?.format === 'pdf';
  form.elements.dictionary.checked = settings.mode !== 'off';
  form.elements.onlineDictionary.checked = settings.onlineDictionary !== false;
  form.elements.onlineDictionary.disabled = !form.elements.dictionary.checked;
  form.elements.pinyin.checked = settings.showPinyin;
  $('#pdf-zoom-field').hidden = active?.format !== 'pdf';
  appearance.showModal();
});
form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('change', async (event) => {
  const { theme, size, zoom, dictionary, onlineDictionary, pinyin: showPinyin } = form.elements;
  onlineDictionary.disabled = !dictionary.checked;
  settings = saveSettings({ theme: theme.value, size: size.valueAsNumber, mode: dictionary.checked ? 'synonyms' : 'off',
    onlineDictionary: onlineDictionary.checked, showPinyin: showPinyin.checked });
  updateAppearance(settings);
  words.clear();
  try {
    if (event.target === zoom) await renderer?.setZoom?.(zoom.valueAsNumber);
    else await renderer?.apply?.(settings);
    pinyin.refresh();
  } catch (error) { if (active) message('#reading-message', error.message); }
});

for (const button of $$('[data-close]')) button.addEventListener('click', () => button.closest('dialog')?.close());
$('#back-library').addEventListener('click', () => {
  if (document.fullscreenElement) void document.exitFullscreen();
  closeBook();
  renderLibrary();
  $('#book-filter').focus();
});
$('#book-filter').addEventListener('input', renderLibrary);
$('#desktop-fullscreen').addEventListener('click', () => void toggleFullscreen());
previous.addEventListener('click', () => { viewer.focus(); void move(-1); });
next.addEventListener('click', () => { viewer.focus(); void move(1); });
sections.addEventListener('click', () => contents.open());
bookmark.addEventListener('click', () => void bookmarks.open());
document.addEventListener('keydown', keydown);
updateAppearance(settings);
drawIcons();
void refreshLibrary();
