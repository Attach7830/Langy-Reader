import { $, api, message } from './ui.js';
import { translateUI } from './i18n.js';

export function pdfAICleanup({ current, controls, parsePageRanges, draft, history }) {
  const panel = $('#pdf-ai'), review = $('#pdf-ai-review'), scope = $('#pdf-ai-scope'), range = $('#pdf-ai-range');
  const start = $('#pdf-ai-start'), join = $('#pdf-ai-join'), stop = $('#pdf-ai-cancel'), page = $('#pdf-ai-page');
  const before = $('#pdf-ai-before'), after = $('#pdf-ai-after'), apply = $('#pdf-ai-apply'), all = $('#pdf-ai-all');
  const suggestions = new Map();
  let pending, running, timer, accepted;
  const endpoint = session => '/api/books/' + encodeURIComponent(session.book.id) + '/pdf-review/cleanup';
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
    if (!session || pending || running || !suggestions.size) return;
    const numbers = multiple ? [...suggestions.keys()] : [Number(page.value)];
    for (const n of numbers) {
      const { original, text } = suggestions.get(n);
      if (accept && text !== original) {
        accepted = true;
        if (session.page.number === n) history.replace(text);
        else {
          history.stage(n, original, text);
          session.edits.set(n, text);
        }
      }
      suggestions.delete(n);
    }
    if (!suggestions.size && !accepted) return void dismiss();
    status(suggestions.size ? '' : translateUI('Review your edits, then save the reviewed text.'));
    render();
  }
  panel.addEventListener('toggle', () => { if (pending || running || suggestions.size) panel.open = true; });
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
  async function dismiss() {
    const session = current();
    if (!session?.cleanupId || pending || running) return;
    pending = true; controls();
    try {
      await api(endpoint(session) + '/' + session.cleanupId, { method: 'DELETE' });
      if (session !== current()) return;
      session.cleanupId = undefined;
      status(); error();
    } catch (problem) { if (session === current()) error(problem.message); }
    finally { if (session === current()) { pending = false; render(); } }
  }

  function restore(job) {
    const session = current();
    if (!job || job.revision !== session.revision || session.cleanupId && job.id !== session.cleanupId) {
      session.stale = true; running = false; status();
      error(translateUI('The PDF text changed. Copy any unsaved edits, then reopen the editor.'));
      return;
    }
    session.cleanupId = job.id;
    running = job.state === 'queued' || job.state === 'running';
    error(job.error || '');
    panel.open = true;
    if (running) {
      status(translateUI(job.state === 'queued' ? 'Queued' : job.wordsOnly ? 'Fix split words' : 'AI cleanup') + ' · ' + job.complete + ' / ' + job.total);
      timer = setTimeout(() => poll(session), 1500);
    } else {
      for (const item of job.suggestions) suggestions.set(item.page, item);
      const summary = suggestions.size ? translateUI('Pages with changes') + ' · ' + suggestions.size
        : job.state === 'ready' ? translateUI('No changes suggested.') : '';
      status([job.state === 'stopped' && translateUI('Cleanup stopped.'), summary].filter(Boolean).join(' '));
      render();
    }
  }
  async function poll(session, cancel = false) {
    clearTimeout(timer);
    const id = session.cleanupId;
    if (cancel) { pending = true; controls(); }
    try {
      const { job } = await api(endpoint(session) + (cancel ? '/' + id + '/stop' : ''),
        cancel ? { method: 'POST' } : { signal: session.controller.signal, process: false });
      if (session === current() && running && (cancel || !pending)) restore(job);
    } catch (problem) {
      if (session !== current() || !running || pending && !cancel) return;
      error(problem.message);
      timer = setTimeout(() => poll(session), 5000);
    } finally {
      if (session === current()) { if (cancel) pending = false; controls(); }
    }
  }

  $('#pdf-ai-dismiss').addEventListener('click', dismiss);
  $('#pdf-ai-background').addEventListener('click', () => $('#pdf-review-dialog').close());
  stop.addEventListener('click', () => { if (running && !pending) void poll(current(), true); });
  start.addEventListener('click', () => run(false));
  join.addEventListener('click', () => run(true));
  async function run(wordsOnly) {
    const session = current();
    if (!session || start.disabled) return;
    pending = true;
    error(); status(); controls();
    try {
      const input = draft(), skipped = new Set(input.excluded);
      const pages = scope.value === 'current' ? [session.page.number] : scope.value === 'all'
        ? Array.from({ length: session.total }, (_, i) => i + 1) : [...parsePageRanges(range.value, session.total)];
      const included = pages.filter(value => !skipped.has(value));
      if (!included.length) throw new Error(translateUI('Choose at least one included page.'));
      const { job } = await api(endpoint(session) + '/jobs', { method: 'POST',
        body: { ...input, pages: included, wordsOnly, removeHeaders: !wordsOnly && $('#pdf-ai-headers').checked, replace: session.cleanupId } });
      if (current() !== session) return;
      session.cleanupId = undefined; accepted = false;
      restore(job);
    } catch (problem) {
      if (current() !== session) return;
      if (problem.status === 409) session.stale = true;
      error(problem.message);
    } finally { if (current() === session) { pending = false; controls(); } }
  }
  return {
    restore,
    get locked() { return Boolean(pending || running || suggestions.size); },
    update(available) {
      panel.hidden = !current()?.page;
      start.disabled = join.disabled = !available || this.locked;
      $('#pdf-ai-options').hidden = this.locked;
      $('#pdf-ai-running').hidden = !running;
      $('#pdf-ai-dismiss').hidden = !current()?.cleanupId || this.locked || accepted;
      stop.disabled = pending;
      review.hidden = !suggestions.size;
      if (this.locked) panel.open = true;
    },
    reset() {
      clearTimeout(timer);
      pending = running = accepted = false;
      suggestions.clear(); panel.open = false; range.hidden = true;
      before.value = after.value = ''; page.replaceChildren(); status(); error();
    },
  };
}
