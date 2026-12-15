import { $, api } from './ui.js';
import { translateUI } from './i18n.js';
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

// A discretionary break can turn one indexed word into several rendered
// words. Ignore layout characters only, keeping the original UTF-16 offsets.
const layoutChar = /[\s\u00ad\u200b\u2060]/u;
function alignedEntries(track, source) {
  if (!track.words || typeof track.text !== 'string') return null;
  if (track.text === source) return track.words.map(local => ({ local, from: local.from }));
  const entries = [];
  let from = 0, word = 0;
  for (let i = 0; i < track.text.length; i++) {
    if (layoutChar.test(track.text[i])) continue;
    while (layoutChar.test(source[from])) from++;
    if (source[from] !== track.text[i]) return null;
    const local = track.words[word];
    if (local?.from === i) {
      entries.push({ local, from });
      word++;
    }
    from++;
  }
  while (layoutChar.test(source[from])) from++;
  return from === source.length ? entries : null;
}

function mapPage(page, data, language) {
  const track = page.track?.(), offsets = new Map();
  let entries = [];
  if (track && data.text) {
    entries = alignedEntries(track, data.text);
    if (!entries) {
      const words = textWords(data.text, language);
      entries = Array.from(track.match(words), ([index, local]) => ({ local, from: words[index].from }));
    }
    for (const { local, from } of entries) offsets.set(local, from);
  }
  return { key:page.key, root:page.root, data, pairs:data.pairs || [], track, entries, offsets };
}

export function sentenceReader({ book, renderer, closeSummary, clearWord = () => {}, request = api }) {
  const panel = $('#sentence-panel'), toggle = $('#sentence-toggle'), all = $('#sentence-visibility');
  const display = $('#sentence-display'), meaning = $('#sentence-meaning'), stage = $('#stage');
  const status = $('#sentence-progress'), estimated = $('#sentence-estimated'), audio = $('#narration-audio');
  const language = $('#sentence-language'), target = $('#sentence-target');
  const cache = new Map();
  let pages = [], timer, controller, cue, choice, selected, highlightWindow, manualTarget, active;
  function clearHighlight() {
    highlightWindow?.CSS?.highlights?.delete('langy-sentence');
    highlightWindow = null;
  }
  function mark(page, pair) {
    clearHighlight();
    const win = page?.root?.ownerDocument?.defaultView;
    if (!pair || !win?.CSS?.highlights || !win.Highlight) return;
    const range = sentenceRange(page, pair);
    if (!range) return;
    const highlight = new win.Highlight(range);
    highlight.priority = -1;
    win.CSS.highlights.set('langy-sentence', highlight);
    highlightWindow = win;
  }
  function sentenceRange(page, pair) {
    // A saved sentence includes punctuation and may start or end inside a
    // browser-specific word segment. Use the original UTF-16 span directly.
    const { track, data } = page;
    if (track?.rangeForOffsets && track.text === data.text) {
      return track.rangeForOffsets(pair.from, pair.to);
    }
    const first = page.entries.find(entry => entry.from >= pair.from);
    const last = page.entries.findLast(entry => entry.from < pair.to);
    if (!first || !last || first.from > last.from) return;
    // A rendered excerpt can have a different prefix. Anchor the full
    // sentence to a matching word so repeated sentences stay distinct.
    if (track?.rangeForOffsets) {
      // EPUB layout can insert spaces inside the sentence. Walk outward
      // from this occurrence, requiring every non-space character to match.
      const boundary = direction => {
        let local = first.local.from;
        const shift = direction < 0 ? -1 : 0;
        const limit = direction < 0 ? pair.from : pair.to;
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
        next.push(mapPage(unit, data, current.language));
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
