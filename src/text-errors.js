import { $, api, element, message, toast } from './ui.js';
import { translateUI } from './i18n.js';

// PDF.js and EPUB layout can change line breaks. Map normalized spaces back
// to the original string and never guess between multiple occurrences.
export function passageSpan(source, excerpt) {
  const target = excerpt.trim().replace(/\s+/gu, ' ');
  if (!target) return null;
  const text = source.replace(/\s+/gu, ' ');
  const start = text.indexOf(target);
  if (start < 0 || text.indexOf(target, start + 1) >= 0) return null;
  let from = start, to = start + target.length, extra = 0;
  for (const match of source.matchAll(/\s+/gu)) {
    const index = match.index - extra;
    if (index >= start + target.length) break;
    extra += match[0].length - 1;
    if (index < start) from += match[0].length - 1;
    to += match[0].length - 1;
  }
  return { from, to };
}

export function textReports({ book, available, locate, go, saved, request = api, notify = toast }) {
  const dialog = $('#text-error-dialog'), form = $('#text-error-form');
  const quote = $('#text-error-quote'), input = $('#text-error-replacement'), remove = $('#text-error-remove');
  const save = $('#text-error-save'), apply = $('#text-error-apply');
  const bookmarks = $('#bookmarks-dialog'), fold = $('#text-reports'), rows = $('#text-report-list');
  let current, loading;
  const path = id => '/api/books/' + encodeURIComponent(id);
  const errorPath = id => path(id) + '/text-errors';
  const pageLabel = target => translateUI('Page') + ' ' + target;
  function controls() {
    if (!current) return;
    const { busy, review, report } = current;
    apply.hidden = !review;
    apply.disabled = busy || !review || !remove.checked && (!input.value.trim() || input.value.trim() === report.excerpt);
    remove.disabled = busy;
    input.disabled = busy || remove.checked;
    save.disabled = busy;
    $('button[data-close]', dialog).disabled = busy;
  }
  function showQuote(source, span) {
    const { from, to } = span;
    const before = source.slice(Math.max(0, from - 50), from), after = source.slice(to, to + 50);
    quote.replaceChildren((from > 50 ? '…' : '') + before, element('mark', '', source.slice(from, to)), after + (to + 50 < source.length ? '…' : ''));
  }
  async function loadPage(session) {
    const { active, report } = session;
    message('#text-error-status', 'Loading extracted PDF text…');
    try {
      const review = await request(path(active.id) + '/pdf-review?fromReader=1&page=' + report.target, { signal: session.controller.signal });
      if (current !== session) return;
      const span = review.state === 'ready' && review.sourceRevision === (active.contentRevision || '')
        && review.page.number === report.target && !review.excluded.includes(report.target) && passageSpan(review.page.text, report.excerpt);
      if (!span) return message('#text-error-status', 'No unique match on this page. Select a longer passage or save the report.');
      session.review = review;
      session.span = span;
      showQuote(review.page.text, span);
      message('#text-error-status', 'Corrections update the simplified EPUB and future narration. The original PDF stays unchanged.');
      controls();
    } catch (error) {
      if (current === session) message('#text-error-status', error.message);
    }
  }
  function show(report) {
    const active = book();
    if (!available() || !active || dialog.open) return false;
    const session = current = { active, report, controller: new AbortController(), busy: false };
    const own = active.canEdit !== false;
    message('#text-error-page', active.format === 'pdf' ? pageLabel(report.target) : '');
    message('#text-error-status'); message('#text-error-problem');
    quote.textContent = report.excerpt;
    input.value = report.suggestion || (!report.id && own && active.format === 'pdf' ? report.excerpt : '');
    remove.checked = report.suggestion === null;
    save.textContent = own ? 'Save for later' : 'Send to book owner';
    save.hidden = Boolean(report.id);
    $('#text-error-info').textContent = !own ? 'The book owner will see the selection and your suggestion.'
      : report.id ? 'Review the proposed change before applying it.' : 'You can review saved reports under Bookmarks.';
    controls();
    dialog.showModal();
    if (!remove.checked) { input.focus(); if (!report.id) input.select(); }
    if (own && active.format === 'pdf' && !report.stale) void loadPage(session);
    return true;
  }

  function open(range, excerpt) {
    if (!available() || !book()) return false;
    if (excerpt.length > 2000) { notify('Select up to 2,000 characters.'); return false; }
    const target = locate(range);
    if (target == null) { notify('Select text on one page at a time.'); return false; }
    return show({ target, excerpt });
  }

  function clear() {
    current?.controller.abort(); current = undefined;
  }
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });
  dialog.addEventListener('cancel', event => { if (current?.busy) event.preventDefault(); });
  input.addEventListener('input', controls);
  remove.addEventListener('change', controls);

  async function resolve(id, report) {
    try { await request(errorPath(id) + '/' + encodeURIComponent(report.id), { method: 'DELETE' }); }
    catch (error) { if (error.status !== 404) throw error; }
  }
  async function submit(correct) {
    const session = current;
    if (!session || session.busy || !dialog.open || (correct ? apply.disabled : save.hidden)) return;
    const { active, review, report, span } = session;
    const suggestion = remove.checked ? null : input.value.trim();
    session.busy = true; controls(); message('#text-error-problem');
    try {
      if (correct) {
        const { number, text } = review.page;
        const updated = text.slice(0, span.from) + (suggestion || '') + text.slice(span.to);
        await request(path(active.id) + '/pdf-review', { method: 'PUT', body: {
          fromReader: true, revision: review.revision, excluded: review.excluded, edits: [{ page: number, text: updated }],
        } });
        // Once the page is saved, a network error clearing the report must
        // not invite another attempt to apply the edit.
        let resolved = true;
        if (report.id) try { await resolve(active.id, report); } catch { resolved = false; }
        if (current !== session) return;
        dialog.close();
        if (bookmarks.open) bookmarks.close();
        notify(resolved ? 'Correction saved.' : 'Correction saved. The report is still open.');
        saved(active, number);
      } else {
        await request(errorPath(active.id), { method: 'POST', body: {
          target: report.target, excerpt: report.excerpt, revision: active.contentRevision || '',
          suggestion: suggestion === report.excerpt ? '' : suggestion,
        } });
        if (current !== session) return;
        dialog.close(); notify('Text error reported.');
      }
    } catch (error) {
      if (current === session) {
        const code = error.details?.code;
        message('#text-error-problem', code === 'BOOK_AUDIO_BUSY' ? 'Wait for this book’s audio work to finish or cancel it before applying text changes.'
          : code === 'PDF_CLEANUP_PENDING' ? 'Finish reviewing the PDF cleanup before correcting this passage.' : error.message);
      }
    } finally {
      if (current === session) { session.busy = false; controls(); }
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); void submit(true); });
  save.addEventListener('click', () => void submit(false));

  function row(active, report) {
    const item = element('div', 'text-report');
    const link = element('button', 'button quiet bookmark-open', report.excerpt);
    link.type = 'button'; link.dir = 'auto'; link.setAttribute('data-user-content', '');
    link.disabled = report.stale;
    link.addEventListener('click', () => { bookmarks.close(); void go(report.target); });
    if (active.format === 'pdf') item.append(element('small','field-note',pageLabel(report.target)));
    item.append(link);
    if (report.suggestion === null) item.append(element('p', 'field-note', 'Remove selected text'));
    else if (report.suggestion) {
      const suggestion = element('p', 'field-note', '→ ' + report.suggestion);
      suggestion.dir = 'auto'; suggestion.setAttribute('data-user-content', ''); item.append(suggestion);
    }
    if (report.stale) item.append(element('p', 'field-note', 'The source file has changed.'));
    else if (active.format === 'pdf' && active.canEdit !== false) {
      const review = element('button', 'button secondary small', 'Review correction'); review.type = 'button';
      review.addEventListener('click', () => show(report)); item.append(review);
    }
    const done = element('button', 'button quiet small', active.canEdit === false ? 'Remove' : 'Mark resolved');
    done.type = 'button';
    done.addEventListener('click', async () => {
      done.disabled = true;
      try {
        await resolve(active.id, report);
        if (book()?.id === active.id && item.isConnected) { item.remove(); updateCount(); }
      } catch (error) { if (item.isConnected) message('#bookmark-error', error.message); }
      finally { done.disabled = false; }
    });
    item.append(done);
    return item;
  }
  function updateCount() {
    fold.hidden = !rows.childElementCount;
    $('#text-report-count').textContent = String(rows.childElementCount);
  }
  async function list(visible) {
    loading?.abort(); fold.hidden = true; fold.open = false; rows.replaceChildren();
    const active = book();
    if (!active || !visible || !available()) return;
    const controller = loading = new AbortController();
    try {
      const result = await request(errorPath(active.id), { signal: controller.signal });
      if (controller.signal.aborted) return;
      rows.replaceChildren(...result.reports.map(report => row(active, report)));
      updateCount();
    } catch (error) {
      if (!controller.signal.aborted && !error.offline) message('#bookmark-error', error.message);
    }
  }
  return { available, open, list, reset() {
    clear(); void list(false);
    if (dialog.open) dialog.close();
  } };
}
