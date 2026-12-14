import { $, api, element } from './ui.js';
import { translateUI } from './i18n.js';
import { displayedRanges } from './reading-vocabulary.js';

// Read the same section keys and offsets as vocabulary tracking. Keep translated
// text out of the book DOM so page anchors, narration and word counts stay intact.
export function sentenceReader({ book, renderer, closeSummary, request = api }) {
  const panel = $('#sentence-panel'), toggle = $('#sentence-toggle'), all = $('#sentence-visibility');
  const list = $('#sentence-pairs'), status = $('#sentence-progress'), stage = $('#stage');
  const cache = new Map();
  let visible = true, timer, controller, signature;
  function visibility(value) {
    visible = value;
    all.textContent = translateUI(visible ? 'Hide translations' : 'Show translations');
    for (const item of list.children) item.open = visible;
  }
  function close() {
    if (panel.hidden) return;
    clearTimeout(timer);
    controller?.abort();
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    stage.classList.remove('summary-open');
    cache.clear();
    signature = undefined;
    list.replaceChildren();
    status.textContent = '';
  }
  function refresh() {
    if (panel.hidden) return;
    clearTimeout(timer);
    controller?.abort();
    timer = setTimeout(load, 100);
  }
  async function load() {
    const current = book(), view = renderer();
    if (!current || !view || panel.hidden) return;
    controller = new AbortController();
    const { signal } = controller;
    const pdf = !view.vocabularyPages && current.format === 'pdf';
    const pages = pdf ? [{key:'pdf:' + view.pageNumber}] : view.vocabularyPages?.() || [view.audioUnit?.()].filter(Boolean);
    if (!pages.length) { timer = setTimeout(load, 500); return; }
    const items = [];
    let job;
    try {
      for (const page of pages) {
        const data = cache.get(page.key) || await request('/api/books/' + encodeURIComponent(current.id)
          + '/sentence-translations?key=' + encodeURIComponent(page.key), { signal });
        if (signal.aborted) return;
        job = data.job;
        if (!job || job.target !== current.sentenceTranslation.target) { close(); toggle.hidden = true; return; }
        if (job.state === 'ready' && data.text) {
          cache.set(page.key, data);
          if (cache.size > 4) cache.delete(cache.keys().next().value);
        }
        if (!data.pairs?.length) continue;
        const ranges = pdf ? null : displayedRanges(page.track(), data.text, current.language);
        for (const pair of data.pairs) {
          if (ranges && !ranges.some(r => r.from < pair.to && r.to > pair.from)) continue;
          items.push({ id: page.key + '/' + pair.from, text: data.text.slice(pair.from, pair.to), translation: pair.translation });
        }
      }
      const pending = ['queued','running'].includes(job.state);
      status.textContent = job.error || (pending ? [translateUI(job.state === 'queued' ? 'Queued' : 'In progress'),
        job.complete + ' / ' + job.total].join(' · ') : items.length ? '' : translateUI('No saved translations on this page.'));
      status.hidden = !status.textContent;
      all.disabled = !items.length;
      const next = JSON.stringify(items);
      if (signature !== next) {
        signature = next;
        const previous = new Map(Array.from(list.children, el => [el.dataset.id, el.open]));
        if (!items.some(item => previous.has(item.id))) panel.scrollTop = 0;
        list.replaceChildren(...items.map(({ id, text, translation }) => {
          const item = element('details'), source = element('summary', '', text), target = element('p', '', translation);
          item.dataset.id = id;
          item.open = previous.get(id) ?? visible;
          source.dir = target.dir = 'auto';
          source.lang = current.language;
          target.lang = job.target;
          item.append(source, target);
          return item;
        }));
      }
      if (pending) timer = setTimeout(load, 3000);
    } catch (error) {
      if (!signal.aborted) {
        list.replaceChildren(); signature = undefined;
        status.hidden = false; status.textContent = error.message;
      }
    }
  }
  function open() {
    if (!panel.hidden || toggle.hidden) return;
    closeSummary();
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    stage.classList.add('summary-open');
    status.hidden = false;
    status.textContent = translateUI('Loading…');
    all.disabled = true;
    visibility(true);
    refresh();
  }
  toggle.addEventListener('click', () => panel.hidden ? open() : close());
  all.addEventListener('click', () => visibility(!visible));
  $('#sentence-close').addEventListener('click', () => { close(); toggle.focus(); });
  return { open, close, refresh, available(value) { toggle.hidden = !value; if (!value) close(); } };
}
