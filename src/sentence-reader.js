import { $, api } from './ui.js';
import { translateUI } from './i18n.js';
import { alignReadingText, displayedSource, layoutChar } from './reading-alignment.js';
import { textWords } from '../shared/reading-text.js';

// The media clock, the dictionary and saved translations all refer to the
// indexed source. Never insert words or translations into the book DOM.
function sentenceAt(pairs, from) {
  let lo = 0, hi = pairs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pairs[mid].to <= from) lo = mid + 1;
    else hi = mid;
  }
  // Gaps are intentional when the audio selection omits a passage. Tapping
  // that passage must not display the next sentence's translation.
  if (pairs[lo]?.from <= from) return pairs[lo];
}

function mapPage(page, data, language, patterns) {
  const track = page.track?.(), offsets = new Map();
  let entries = [], alignment;
  if (track && data.text) {
    const text = displayedSource(data.text, track, page.key, patterns);
    if (text !== data.text) data = { ...data, text };
    alignment = alignReadingText(track, text);
    if (alignment) {
      entries = track.words.map(local => ({ local, from: alignment.sourceAt(local.from) }));
    } else {
      const words = textWords(data.text, language);
      entries = Array.from(track.match(words), ([index, local]) => ({ local, from: words[index].from }));
    }
    for (const { local, from } of entries) offsets.set(local, from);
  }
  return { key:page.key, root:page.root, data, pairs:data.pairs || [], track, entries, offsets, alignment };
}

// A space or OCR line break before a closing quote can make Intl.Segmenter
// give it to the next sentence, or drop it at the end of a paragraph.
// Adjust only the painted span. Keep saved translation and cue offsets intact.
function displaySpan(text, { from, to }) {
  if (!text) return { from, to };
  while (to > from && layoutChar.test(text[to - 1])) to--;
  const closing = /[”’」』]/u;
  if (closing.test(text[from])) {
    let before = from;
    while (before && (layoutChar.test(text[before - 1]) || closing.test(text[before - 1]))) before--;
    if (/[。！？.!?…]/u.test(text[before - 1])) {
      while (from < to && (closing.test(text[from]) || layoutChar.test(text[from]))) from++;
    }
  }
  let end = to;
  while (end > from && closing.test(text[end - 1])) end--;
  if (/[。！？.!?…]/u.test(text[end - 1])) {
    for (let i = to; i < text.length; i++) {
      if (closing.test(text[i])) to = i + 1;
      else if (!layoutChar.test(text[i])) break;
    }
  }
  return { from, to };
}

// Native highlights fill the entire advance of a full-width stop, including
// its blank right side. Paint just that last glyph's background outside the
// EPUB body so the text nodes, pagination and narration offsets stay intact.
function highlightStop(win, range) {
  const node = range.endContainer, index = range.endOffset - 1;
  if (!win.frameElement || node.nodeType !== 3 || index < 0 || !/[。．！？]/u.test(node.data[index])) return;
  const style = win.getComputedStyle(node.parentElement);
  if (style.writingMode !== 'horizontal-tb' || style.direction !== 'ltr') return;
  const tail = range.cloneRange();
  tail.setStart(node, index);
  const box = tail.getBoundingClientRect();
  const context = win.document.createElement('canvas').getContext('2d');
  if (!context || !box.width) return;
  context.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
  const metrics = context.measureText(node.data[index]);
  const width = metrics.actualBoundingBoxRight + parseFloat(style.fontSize) * 0.06;
  if (!(metrics.actualBoundingBoxRight > 0 && width < box.width)) return;
  const stop = win.document.createElement('div');
  stop.className = 'langy-sentence-stop';
  stop.setAttribute('aria-hidden', 'true');
  Object.assign(stop.style, {
    left: (box.left + win.scrollX) + 'px', top: (box.top + win.scrollY) + 'px',
    width: width + 'px', height: box.height + 'px',
  });
  win.document.documentElement.append(stop);
  // Fixed-layout or transformed pages may use a different coordinate space.
  const painted = stop.getBoundingClientRect();
  if (!painted.width || Math.abs(painted.left - box.left) > 1 || Math.abs(painted.top - box.top) > 1) {
    stop.remove();
    return;
  }
  range.setEnd(node, index);
  return stop;
}

export function sentenceReader({ book, renderer, closeSummary, clearWord = () => {}, request = api }) {
  const panel = $('#sentence-panel'), toggle = $('#sentence-toggle'), all = $('#sentence-visibility');
  const display = $('#sentence-display'), meaning = $('#sentence-meaning'), stage = $('#stage');
  const status = $('#sentence-progress'), estimated = $('#sentence-estimated'), audio = $('#narration-audio');
  const language = $('#sentence-language'), target = $('#sentence-target');
  const cache = new Map();
  let pages = [], timer, controller, cue, choice, selected, highlightWindow, stop, manualTarget, active;
  function clearHighlight() {
    highlightWindow?.CSS?.highlights?.delete('langy-sentence');
    stop?.remove();
    stop = null;
    highlightWindow = null;
  }
  function mark(page, pair) {
    clearHighlight();
    const win = page?.root?.ownerDocument?.defaultView;
    if (!pair || !win?.CSS?.highlights || !win.Highlight) return;
    const range = sentenceRange(page, pair);
    if (!range) return;
    stop = highlightStop(win, range);
    const highlight = new win.Highlight(range);
    highlight.priority = -1;
    win.CSS.highlights.set('langy-sentence', highlight);
    highlightWindow = win;
  }
  function sentenceRange(page, pair) {
    // A saved sentence includes punctuation and may start or end inside a
    // browser-specific word segment. Use the original UTF-16 span directly.
    const { track, data } = page;
    const { from, to } = displaySpan(data.text, pair);
    if (to <= from) return;
    if (track?.rangeForOffsets && page.alignment) {
      const span = page.alignment.span(from, to);
      return span && track.rangeForOffsets(span.from, span.to);
    }
    const first = page.entries.find(entry => entry.from >= from);
    const last = page.entries.findLast(entry => entry.from < to);
    if (!first || !last || first.from > last.from) return;
    // A rendered excerpt can have a different prefix. Anchor the full
    // sentence to a matching word so repeated sentences stay distinct.
    if (track?.rangeForOffsets) {
      // EPUB layout can insert spaces inside the sentence. Walk outward
      // from this occurrence, requiring every non-space character to match.
      const boundary = direction => {
        let local = first.local.from;
        const shift = direction < 0 ? -1 : 0;
        const limit = direction < 0 ? from : to;
        for (let source = first.from; source !== limit; source += direction) {
          const char = data.text[source + shift];
          if (layoutChar.test(char)) continue;
          while (layoutChar.test(track.text[local + shift])) local += direction;
          if (track.text[local + shift] !== char) return null;
          local += direction;
        }
        return local;
      };
      const start = boundary(-1), stop = boundary(1);
      if (start !== null && stop !== null) return track.rangeForOffsets(start, stop);
    }
    const range = track.rangeFor(first.local), end = track.rangeFor(last.local);
    if (!range || !end) return;
    range.setEnd(end.endContainer, end.endOffset);
    return range;
  }
  function visibility(value) {
    display.hidden = !value;
    all.setAttribute('aria-expanded', String(value));
    all.textContent = translateUI(value ? 'Hide' : 'Show');
  }
  function close() {
    if (panel.hidden) return;
    clearTimeout(timer);
    controller?.abort();
    clearHighlight();
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    stage.classList.remove('sentence-open');
    clearWord();
    cache.clear();
    pages = [];
    selected = choice = null;
    status.textContent = meaning.textContent = '';
    estimated.hidden = true;
  }
  function refresh() {
    if (panel.hidden) return;
    clearTimeout(timer);
    controller?.abort();
    timer = setTimeout(load, 80);
  }
  function languages() {
    const current = book();
    const jobs = current?.sentenceTranslations || [current?.sentenceTranslation].filter(Boolean);
    if (!jobs.some(job => job.target === manualTarget)) manualTarget = null;
    const next = jobs.find(job => job.target === manualTarget) || current?.sentenceTranslation || jobs[0];
    if (!next) { close(); active = null; return; }
    language.hidden = jobs.length < 2;
    if (jobs.length !== target.options.length || jobs.some((job, i) => job.target !== target.options[i].value)) {
      const names = new Intl.DisplayNames(document.documentElement.lang || 'en', { type: 'language' });
      target.replaceChildren(...jobs.map(job => {
        const option = new Option(names.of(job.target), job.target);
        option.dataset.userContent = '';
        return option;
      }));
    }
    target.value = next.target;
    language.firstElementChild.textContent = next.target.toUpperCase();
    language.title = target.selectedOptions[0]?.text || '';
    const changed = active?.target !== next.target || active?.id !== next.id || active?.state !== next.state
      || active?.selectionRevision !== next.selectionRevision;
    active = next;
    if (!changed) return;
    // Keep the audio cue or tapped source offset. Only the translation changes.
    cache.clear();
    pages = [];
    selected = null;
    clearHighlight();
    meaning.textContent = '';
    estimated.hidden = true;
    status.hidden = false;
    status.textContent = translateUI('Loading…');
    refresh();
  }
  target.addEventListener('change', () => { manualTarget = target.value; languages(); });
  function show(page, pair, approximate = false) {
    const job = page?.data.job;
    estimated.hidden = !approximate || !pair;
    if (selected && selected.page === page && selected.pair === pair) return;
    selected = { page, pair };
    mark(page, pair);
    meaning.textContent = pair?.translation || '';
    meaning.lang = job?.target || '';
    display.scrollTop = 0;
    const pending = ['queued','running'].includes(job?.state);
    status.hidden = Boolean(pair);
    status.textContent = pair ? '' : job?.error || (pending ? [translateUI('In progress'), job.complete + ' / ' + job.total].join(' · ')
      : translateUI('No saved translations on this page.'));
  }
  function choose() {
    if (!pages.length) return;
    const position = choice || cue;
    const page = position && pages.find(p => p.key === position.key);
    if (page) return show(page, sentenceAt(page.pairs, position.from), position.approximate);
    for (const p of pages) {
      const first = p.entries.find(entry => sentenceAt(p.pairs, entry.from) && p.track.visible(entry.local));
      if (first) return show(p, sentenceAt(p.pairs, first.from));
    }
    // Scanned pages can have a saved transcript but no selectable text layer.
    const current = pages.find(p => p.key === renderer()?.audioUnit?.()?.key) || pages[0];
    show(current, current.entries.length ? null : current.pairs[0]);
  }
  function sync(position) {
    cue = position;
    if (panel.hidden) return;
    choice = null;
    choose();
  }
  function point(node, offset) {
    if (panel.hidden || (cue && !audio.paused)) return;
    for (const page of pages) {
      if (!page.root?.contains(node)) continue;
      const local = page.track?.at(node,offset)?.word;
      const from = page.offsets.get(local);
      if (from == null) return;
      choice = { key:page.key, from };
      choose();
      return;
    }
  }
  async function load() {
    const current = book(), view = renderer();
    if (!current || !view || panel.hidden || !active) return;
    const units = view.vocabularyPages?.() || [view.audioUnit?.() || (view.pageNumber && {key:'pdf:' + view.pageNumber})].filter(Boolean);
    if (!units.length) { timer = setTimeout(load, 300); return; }
    controller = new AbortController();
    const { signal } = controller;
    const next = [];
    try {
      for (const unit of units) {
        const data = cache.get(unit.key) || await request('/api/books/' + encodeURIComponent(current.id)
          + '/sentence-translations?key=' + encodeURIComponent(unit.key) + '&target=' + encodeURIComponent(active.target), { signal });
        if (signal.aborted) return;
        if (!data.job || data.job.target !== active.target) {
          pages = []; show(null, null); return;
        }
        if (data.job.state === 'ready' && data.text) {
          cache.set(unit.key, data);
          if (cache.size > 4) cache.delete(cache.keys().next().value);
        }
        next.push(mapPage(unit, data, current.language, current.epubPatterns));
      }
      pages = next;
      if (choice && !pages.some(p => p.key === choice.key && p.entries.some(e => e.from === choice.from && p.track.visible(e.local)))) choice = null;
      choose();
      if (pages.some(p => ['queued','running'].includes(p.data.job.state))) timer = setTimeout(load, 3000);
    } catch (error) {
      if (signal.aborted) return;
      pages = []; selected = null;
      clearHighlight(); meaning.textContent = '';
      status.hidden = false; status.textContent = error.message;
    }
  }
  function open(requested) {
    if (toggle.hidden) return;
    if (requested) manualTarget = requested;
    languages();
    if (!panel.hidden || !active) return;
    closeSummary();
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    stage.classList.add('sentence-open');
    clearWord();
    status.hidden = false;
    status.textContent = translateUI('Loading…');
    visibility(true);
    refresh();
  }
  function toggleTranslations() {
    if (toggle.hidden) return;
    if (panel.hidden) open();
    else if (display.hidden) visibility(true);
    else close();
  }
  toggle.addEventListener('click', toggleTranslations);
  all.addEventListener('click', () => visibility(display.hidden));
  $('#sentence-close').addEventListener('click', () => { close(); toggle.focus(); });
  return { open, close, toggle: toggleTranslations, isOpen: () => !panel.hidden, refresh, point, sync,
    available(value) {
      toggle.hidden = !value;
      if (value) languages();
      else { close(); active = manualTarget = cue = null; }
    },
  };
}
