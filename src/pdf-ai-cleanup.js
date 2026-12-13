import { $, api, message } from './ui.js';
import { translateUI } from './i18n.js';

export function pdfAICleanup({ current, controls, parsePageRanges, excluded, history }) {
  const panel = $('#pdf-ai'), review = $('#pdf-ai-review'), scope = $('#pdf-ai-scope'), range = $('#pdf-ai-range');
  const start = $('#pdf-ai-start'), stop = $('#pdf-ai-cancel'), page = $('#pdf-ai-page');
  const before = $('#pdf-ai-before'), after = $('#pdf-ai-after'), apply = $('#pdf-ai-apply'), all = $('#pdf-ai-all');
  const suggestions = new Map();
  let request;
  const status = value => message('#pdf-ai-status', value);
  const error = value => message('#pdf-ai-error', value);

  function show() {
    const entry = suggestions.get(Number(page.value));
    before.value = entry?.original || '';
    after.value = entry?.text || '';
    all.hidden = $('#pdf-ai-discard').hidden = suggestions.size < 2;
    apply.disabled = !after.value.trim();
    all.disabled = [...suggestions.values()].some(item => !item.text.trim());
  }
  function render() {
    page.replaceChildren(...Array.from(suggestions.keys(), n => new Option(translateUI('Page') + ' ' + n, String(n))));
    show();
    controls();
  }
  function finish(accept, multiple) {
    const session = current();
    if (!session || request || !suggestions.size) return;
    const numbers = multiple ? [...suggestions.keys()] : [Number(page.value)];
    for (const n of numbers) {
      const { original, text } = suggestions.get(n);
      if (accept && text !== original) {
        if (session.page.number === n) history.replace(text);
        else {
          history.stage(n, original, text);
          session.edits.set(n, text);
        }
      }
      suggestions.delete(n);
    }
    status(suggestions.size ? '' : translateUI('Review your edits, then save the reviewed text.'));
    render();
  }
  panel.addEventListener('toggle', () => { if (request || suggestions.size) panel.open = true; });
  scope.addEventListener('change', () => { range.hidden = scope.value !== 'range'; });
  range.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); start.click(); } });
  after.addEventListener('input', () => {
    const entry = suggestions.get(Number(page.value));
    if (entry) entry.text = after.value;
    apply.disabled = !after.value.trim();
    all.disabled = [...suggestions.values()].some(item => !item.text.trim());
  });
  page.addEventListener('change', show);
  apply.addEventListener('click', () => finish(true, false));
  all.addEventListener('click', () => finish(true, true));
  $('#pdf-ai-reject').addEventListener('click', () => finish(false, false));
  $('#pdf-ai-discard').addEventListener('click', () => finish(false, true));
  stop.addEventListener('click', () => request?.abort());
  start.addEventListener('click', async () => {
    const session = current();
    if (!session || start.disabled || request || suggestions.size) return;
    const controller = request = new AbortController();
    const signal = AbortSignal.any([controller.signal, session.controller.signal]);
    const removeHeaders = $('#pdf-ai-headers').checked;
    let n;
    error(); status(); controls();
    try {
      const skipped = parsePageRanges(excluded.value, session.total);
      const pages = scope.value === 'current' ? [session.page.number] : scope.value === 'all'
        ? Array.from({ length: session.total }, (_, i) => i + 1) : [...parsePageRanges(range.value, session.total)];
      const included = pages.filter(value => !skipped.has(value));
      if (!included.length) throw new Error(translateUI('Choose at least one included page.'));
      for (const [i, number] of included.entries()) {
        n = number;
        status(translateUI('AI cleanup') + ' · ' + (i + 1) + ' / ' + included.length + ' · ' + translateUI('Page') + ' ' + n);
        const result = await api('/api/books/' + encodeURIComponent(session.book.id) + '/pdf-review/cleanup',
          { method: 'POST', signal, body: { revision: session.revision, page: n, text: session.edits.get(n), removeHeaders } });
        signal.throwIfAborted();
        if (result.original !== result.text) suggestions.set(n, result);
      }
      status(suggestions.size ? translateUI('Pages with changes') + ' · ' + suggestions.size : translateUI('No changes suggested.'));
    } catch (problem) {
      if (current() !== session) return;
      if (signal.aborted || problem.name === 'AbortError') status(translateUI('Cleanup stopped.'));
      else {
        if (problem.status === 409) { session.stale = true; suggestions.clear(); }
        status(); error((n ? translateUI('Page') + ' ' + n + ' · ' : '') + problem.message);
      }
    } finally {
      if (current() === session) { request = undefined; render(); }
    }
  });
  return {
    get locked() { return Boolean(request || suggestions.size); },
    update(available) {
      panel.hidden = !current()?.page;
      start.disabled = !available || this.locked;
      $('#pdf-ai-options').hidden = this.locked;
      stop.hidden = !request;
      review.hidden = Boolean(request) || !suggestions.size;
      if (this.locked) panel.open = true;
    },
    reset() {
      request?.abort(); request = undefined;
      suggestions.clear(); panel.open = false; range.hidden = true;
      before.value = after.value = ''; page.replaceChildren(); status(); error();
    },
  };
}
