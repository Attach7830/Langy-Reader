import { $, api, element, message } from './ui.js';
import { processTasks } from './process-tasks.js';
import { processHistory } from './process-history.js';
import { getSettings, saveSettings, subscribeSettings } from './settings.js';
import { androidApp } from './platform.js';
import { processElapsed, processProgress } from './process-progress.js';
import { interfaceLanguage, translateUI } from './i18n.js';
import { archiveTitleActions } from './archive-title-controls.js';
import { processDrag } from './process-drag.js';

const active = (job) => ['queued', 'running', 'waiting', 'downloading'].includes(job.state);
const audioJobs = new Set(['narration', 'audio-section', 'recording', 'repair']);
const recentWindow = 30 * 60000;
function recentRow(job, format) {
  const row = element('li'), body = element('div'), time = element('time', '', format.format(job.finished));
  time.dateTime = new Date(job.finished).toISOString();
  body.append(element('strong', '', translateUI(job.label)));
  const detail = [job.title, job.language?.toUpperCase(), job.requester].filter(Boolean).join(' · ');
  if (detail) {
    const text = element('p', '', detail);
    text.dataset.userContent = ''; text.dir = 'auto'; body.append(text);
  }
  row.append(body, time);
  return row;
}
export function processQueue({ now = Date.now, changePreferences = saveSettings } = {}) {
  const dialog = $('#downloads-dialog'), list = $('#process-list'), empty = $('#process-empty'), button = $('#open-process-queue');
  let disposed = false, account, libraryRevision, jobs = [], local = processTasks.snapshot(), timer, pending, redraw, expiry, signature = '', dismissed = new Set(), history = processHistory({ now });
  let moving = false, audioBook, audioStatusReady = false;
  let recent = [], clockOffset = 0, recentSignature;
  function showRecent(show) {
    $('#process-current').hidden = show;
    $('#process-recent').hidden = !show;
    for (const button of dialog.querySelectorAll('#process-views button'))
      button.setAttribute('aria-pressed', String(show === (button.getAttribute('aria-controls') === 'process-recent')));
    dialog.scrollTop = 0;
  }
  for (const button of dialog.querySelectorAll('#process-views button'))
    button.addEventListener('click', () => showRecent(button.getAttribute('aria-controls') === 'process-recent'));
  function renderRecent() {
    const checked = now() + clockOffset;
    const items = recent.concat((local.recent || []).map(item => ({ ...item, finished: item.finished + clockOffset })))
      .filter(item => item.finished > checked - recentWindow && item.finished <= checked)
      .sort((a,b) => b.finished - a.finished);
    const next = JSON.stringify([interfaceLanguage(), items]);
    if (next !== recentSignature) {
      recentSignature = next;
      const format = new Intl.DateTimeFormat(interfaceLanguage(), { hour:'numeric', minute:'2-digit' });
      const count = $('#process-recent-count');
      count.hidden = !items.length; count.textContent = String(items.length);
      $('#process-recent-empty').hidden = Boolean(items.length);
      $('#process-recent-list').replaceChildren(...items.map(item => recentRow(item, format)));
    }
    return items.length ? items.at(-1).finished + recentWindow - checked : Infinity;
  }
  const drag = processDrag(list, dialog, { move: moveTask, refresh: render });
  const version = (job) => JSON.stringify([job.id, job.state, job.created || 0, job.detail, job.phase]);
  function render() {
    if (drag.active || disposed) return;
    const minutes = getSettings().processDismissMinutes;
    // Polling must not replace a number while the reader is editing it.
    if (document.activeElement !== $('#process-dismiss-minutes')) $('#process-dismiss-minutes').value = minutes;
    history.update([...jobs, ...local.tasks]);
    const all = history.visible(minutes).filter((job) => !dismissed.has(version(job)));
    clearTimeout(expiry);
    const remaining = Math.min(history.expiresIn(minutes) ?? Infinity, renderRecent());
    if (Number.isFinite(remaining)) { expiry = setTimeout(render, remaining); expiry?.unref?.(); }
    const count = all.filter(active).length + local.downloads.filter(active).length;
    const failed = all.some((job) => job.state === 'failed' || job.retryAnalysis) || local.downloads.some((job) => job.state === 'failed');
    for (const selector of ['#process-queue-count', '#mobile-process-count']) {
      const badge = $(selector); if (badge) { badge.textContent = String(count || (failed ? '!' : '')); badge.hidden = !count && !failed; }
    }
    button.dataset.active = String(count > 0); button.dataset.failed = String(failed);
    // A blocked PDF save opens a second dialog above the live draft. Only
    // offer jobs that can block this book, leaving global badges untouched.
    const entries = audioBook ? all.filter(job => job.bookId === audioBook && audioJobs.has(job.kind) && active(job)) : all;
    $('#clear-finished-processes').hidden = Boolean(audioBook) || !entries.some((job) => !active(job)) && !local.downloads.some((job) => !active(job));
    const next = JSON.stringify([audioBook, entries]);
    if (next !== signature) {
      signature = next; entries.sort((a, b) => Number(!active(a)) - Number(!active(b))
        || (a.queuePosition ?? Infinity) - (b.queuePosition ?? Infinity) || Number(b.state === 'running') - Number(a.state === 'running') || b.created - a.created);
      const draggable = (job) => !audioBook && active(job) && job.canPrioritize;
      const eligible = entries.filter(draggable).length, canDrag = eligible > 1;
      const help = $('#process-reorder-help');
      const guidance = canDrag ? 'Drag a task to change its priority. On touchscreens, drag the grip.'
        : eligible ? 'Reordering needs two eligible tasks'
        : entries.some(job => active(job) && job.queuePosition && !job.decision) ? 'Only administrators can change the order of this queue.'
        : '';
      help.hidden = Boolean(audioBook) || !guidance;
      help.textContent = guidance ? translateUI(guidance) : '';
      list.replaceChildren(...entries.map((job) => {
        const card = element('article', 'download-card process-card'); card.dataset.process = job.id;
        const heading = element('div', 'process-card-heading');
        if (draggable(job)) {
          const handle = element('span', 'process-drag-handle');
          if (canDrag) {
            handle.dataset.processDragHandle = ''; card.dataset.processDraggable = '';
          }
          handle.title = translateUI(canDrag ? 'Drag to change priority' : 'Reordering needs two eligible tasks');
          handle.setAttribute('aria-hidden', 'true');
          heading.append(handle);
        }
        heading.append(element('h3', '', job.label)); card.append(heading);
        if (job.requester) {
          const user = element('strong','process-requester',translateUI('Requested by') + ' ' + job.requester);
          user.setAttribute('data-user-content',''); card.append(user);
        }
        const actions = element('div', 'download-actions');
        if (active(job) && job.cancellable) {
          const cancel = audioBook ? element('button', 'button secondary small', 'Cancel process')
            : element('button', 'icon-button small process-cancel', '×');
          cancel.type = 'button';
          cancel.setAttribute('aria-label', translateUI('Cancel') + ' ' + translateUI(job.label));
          cancel.title = 'Cancel process';
          cancel.addEventListener('click',async () => {
            if (job.kind === 'image-ocr' && !window.confirm(translateUI('Delete the scanned pages and text?'))) return;
            cancel.disabled=true;
            try {
              if (job.id.startsWith('request:')) processTasks.cancel(job.id);
              else await api('/api/processes/'+encodeURIComponent(job.id),{method:'DELETE'});
              await pending;
              await refresh();
            }
            catch(error){message('#process-error',error.message);cancel.disabled=false;}
          });
          (audioBook ? actions : card).append(cancel);
        }
        if (job.title || job.kind === 'archive') {
          const title = element('p', 'process-book-title', job.title || (job.titlePending ? 'Retrieving book title…' : 'Book download'));
          if (job.title) title.setAttribute('data-user-content', ''); card.append(title);
          if (!job.foreign && !job.title && job.kind === 'archive') card.append(archiveTitleActions(job, { refresh }));
        }
        const state = job.reviewScan || job.reviewCleanup ? 'Ready for review' : job.retryScan || job.retryAnalysis ? 'Needs attention' : ({ queued: 'Queued', running: 'In progress', waiting: 'Waiting', failed: 'Needs attention', completed: 'Finished', cancelled: 'Cancelled' })[job.state] || job.state;
        const detail = (job.reviewScan || job.reviewCleanup) && job.detail === 'Ready for review' ? '' : job.detail || (job.nextAttempt ? `Retry at ${new Date(job.nextAttempt).toLocaleTimeString()}` : '');
        const status = element('p', 'field-note');
        status.append(element('span', '', state));
        if (detail) status.append(' · ', element('span', '', detail));
        card.append(status);
        if (job.pauseRequested) card.append(element('p', 'field-note', 'Switching after the current step'));
        else if (job.paused && job.state === 'queued') card.append(element('p', 'field-note', 'Paused for higher-priority work'));
        if (active(job) && job.queuePosition) card.append(element('p', 'field-note', `${translateUI('Queue position')}: ${job.queuePosition}`));
        const priorityBadges = element('div', 'button-row');
        if (active(job) && job.topPriority) priorityBadges.append(element('span', 'book-read-badge', translateUI('Anna’s Archive priority')));
        if (active(job) && job.priority > 0) priorityBadges.append(element('span', 'book-read-badge', translateUI('Priority raised')));
        if (active(job) && job.priority < 0) priorityBadges.append(element('span', 'book-read-badge', translateUI('Priority lowered')));
        if (priorityBadges.childElementCount) card.append(priorityBadges);
        if (active(job) && job.kind !== 'scheduled-narration') {
          const progress = processProgress(job), bar = document.createElement('progress'); bar.max = 100;
          if (progress.percent != null) bar.value = progress.percent;
          bar.setAttribute('aria-label', job.label); if (progress.text) bar.setAttribute('aria-valuetext', progress.text);
          card.append(bar);
          if (progress.phase) card.append(element('p', 'process-phase', progress.phase));
          if (progress.text) { const count = element('p', 'process-progress-text', progress.text); count.setAttribute('data-user-content', ''); card.append(count); }
          if (progress.detail || progress.unknown) card.append(element('p', 'field-note', progress.detail || progress.unknown));
          if (job.startedAt) { const clock = element('p', 'field-note process-elapsed', processElapsed(job, now())); clock.dataset.started = job.startedAt; card.append(clock); }
        }
        if (audioBook) { card.append(actions); return card; }
        if (job.approval && active(job)) for (const approve of [true,false]) {
          const choice = element('button','button small ' + (approve ? 'primary' : 'quiet'),approve ? 'Approve' : 'Deny');
          choice.type='button';
          choice.addEventListener('click',async()=>{
            choice.disabled=true;
            try {
              await api('/api/admin/requests/'+encodeURIComponent(job.id),{method:'POST',body:{approve}});
              await refresh();
            } catch (error) { message('#process-error',error.message); choice.disabled=false; }
          });
          actions.append(choice);
        }
        if (active(job) && job.canPrioritize) {
          const controls = [];
          for (const [action, label, title] of [
            ['raise', 'Raise priority', 'Run ahead of the current task'],
            ['top', 'Top priority', 'Move ahead of all other tasks'],
            ['lowest', 'Lowest priority', 'Move behind all other tasks'],
          ]) {
            const control = element('button', 'button secondary small', label); control.type = 'button'; control.title = title;
            control.addEventListener('click', async () => {
              for (const button of controls) button.disabled = true;
              try { await api(`/api/processes/${encodeURIComponent(job.id)}/priority`, { method: 'POST', body: { action } }); await refresh(); }
              catch (error) { message('#process-error', error.message); }
              finally { for (const button of controls) button.disabled = false; }
            }); controls.push(control); actions.append(control);
          }
        }
        for (const [label, path] of [
          ...(job.retryAnalysis ? [['Analyze again', `/api/books/${encodeURIComponent(job.bookId)}/learning`]] : []),
          ...(job.retryScan ? [['Retry OCR', `/api/imports/image-drafts/${encodeURIComponent(job.retryScan)}/start`]] : []),
          ...(job.retryOcr ? [['Retry OCR', `/api/books/${encodeURIComponent(job.bookId)}/ocr/jobs/${encodeURIComponent(job.retryOcr)}/retry`]] : []),
          ...(job.checkUpload ? [['Check ABS upload', `/api/books/${encodeURIComponent(job.bookId)}/audiobookshelf/jobs/${encodeURIComponent(job.checkUpload)}/check`]] : []),
        ]) {
          const retry = element('button', 'button secondary small', label); retry.type = 'button';
          retry.addEventListener('click', async () => { retry.disabled = true;
            try { await api(path, { method: 'POST' }); await refresh(); }
            catch (error) { message('#process-error', error.message); retry.disabled = false; }
          }); actions.append(retry);
        }
        if (job.retry) { const retry=element('button','button secondary small','Retry');retry.type='button';retry.addEventListener('click',async()=>{retry.disabled=true;try{await api('/api/imports/web/'+encodeURIComponent(job.retry)+'/retry',{method:'POST'});await refresh();}catch(error){message('#process-error',error.message);retry.disabled=false;}});actions.append(retry);}
        if (job.decision) for (const [label, replace] of [['Import and replace Langy audio', true], ['Keep current audio', false]]) {
          const decide = element('button', `button ${replace ? '' : 'quiet'} small`, label); decide.type = 'button';
          decide.addEventListener('click', async () => {
            for (const control of actions.querySelectorAll('button')) control.disabled = true;
            try { await api(`/api/books/${encodeURIComponent(job.bookId)}/audiobookshelf/jobs/${encodeURIComponent(job.decision)}/decision`, { method: 'POST', body: { replace } }); await refresh(); window.dispatchEvent(new CustomEvent('langy-processes-changed')); }
            catch (error) { message('#process-error', error.message); for (const control of actions.querySelectorAll('button')) control.disabled = false; }
          }); actions.append(decide);
        }
        if (job.reviewScan || job.retryScan) {
          const discard = element('button', 'button quiet small', 'Discard scan');
          discard.type = 'button';
          discard.addEventListener('click', async () => {
            if (!window.confirm(translateUI('Delete the scanned pages and text?'))) return;
            try { await api('/api/imports/image-drafts/' + encodeURIComponent(job.reviewScan || job.retryScan), { method: 'DELETE' }); await refresh(); }
            catch (error) { message('#process-error', error.message); }
          });
          actions.append(discard);
        }
        if (job.reviewScan || job.bookId || job.kind === 'archive' || job.kind === 'discovery') {
          const view = element('button', 'button quiet small', job.reviewScan ? 'Review scan' : job.reviewCleanup ? 'Review changes' : 'Details'); view.type = 'button'; view.addEventListener('click', () => {
            dialog.close(); if (job.kind === 'discovery') location.hash = '#discover';
            else window.dispatchEvent(new CustomEvent('langy-open-process', { detail: job }));
          }); actions.append(view);
        }
        if (!active(job)) { const dismiss = element('button', 'button quiet small', 'Dismiss'); dismiss.type = 'button'; dismiss.addEventListener('click', () => { dismissed.add(version(job)); history.dismiss(job); render(); }); actions.append(dismiss); }
        card.append(actions); return card;
      }));
    }
    empty.hidden = Boolean(entries.length || (audioBook ? !audioStatusReady : local.downloads.length));
    $('#process-downloads').hidden = Boolean(audioBook) || !androidApp() || !local.downloads.length;
    for (const clock of list.querySelectorAll('.process-elapsed')) clock.textContent = processElapsed({ startedAt: Number(clock.dataset.started) }, now());
  }
  function scheduleRender() { if (redraw) return; redraw = requestAnimationFrame(() => { redraw = null; render(); }); }
  const unsubscribe = processTasks.subscribe((value) => { local = value; scheduleRender(); });
  async function refresh() {
    if (disposed || !account || pending) return pending;
    clearTimeout(timer);
    pending = (async () => {
      try { const result = await api('/api/processes');
        if (disposed || result.accountId !== account) return;
        recent = result.recent || [];
        clockOffset = Number.isFinite(result.checkedAt) ? result.checkedAt - now() : 0;
        if (libraryRevision && result.libraryRevision && libraryRevision !== result.libraryRevision) window.dispatchEvent(new CustomEvent('langy-library-changed'));
        libraryRevision = result.libraryRevision || libraryRevision;
        if (result.jobs.some((job) => job.kind === 'ocr' && job.state === 'completed' && !jobs.some((previous) => previous.id === job.id && previous.state === 'completed'))) window.dispatchEvent(new CustomEvent('langy-library-changed'));
        if (!result.unavailable && jobs.some((job) => ['ocr','image-ocr','conversion','web-import','kavita-import'].includes(job.kind) && active(job) && !result.jobs.some((next) => next.id === job.id))) window.dispatchEvent(new CustomEvent('langy-library-changed'));
        if (!result.unavailable) for (const job of jobs) if ((['narration', 'recording'].includes(job.kind) && active(job) || job.kind === 'audiobookshelf' && job.phase === 'syncing') && !result.jobs.some((next) => next.id === job.id)) window.dispatchEvent(new CustomEvent('langy-audio-updated', { detail: { book: job.bookId } }));
        if (result.unavailable) jobs = [...result.jobs, ...jobs.filter((job) => !result.jobs.some((next) => next.id === job.id))];
        else jobs = result.jobs;
        audioStatusReady = !result.unavailable;
        message('#process-error', result.unavailable ? 'Some process statuses are temporarily unavailable.' : '');
        const checked = $('#process-checked-at'); if (checked) { checked.hidden = false; checked.textContent = `${translateUI('Server status checked')} · ${new Date(now()).toLocaleTimeString()}`; }
        render();
      } catch (error) { if (dialog.open) message('#process-error', 'Server status unavailable. Progress shown may be out of date. Device downloads are shown below.'); }
      finally { pending = undefined; if (!disposed) timer = setTimeout(() => void refresh(), document.hidden ? 30000 : dialog.open || jobs.some(active) ? 2000 : 5000); timer?.unref?.(); }
    })(); return pending;
  }
  async function moveTask(id, target, position) {
    if (moving || disposed) return;
    moving = true;
    try {
      await api(`/api/processes/${encodeURIComponent(id)}/priority`, { method: 'POST', body: { action: 'move', target, position } });
      await pending;
      await refresh();
    } catch (error) { message('#process-error', error.message); }
    finally { moving = false; render(); }
  }
  function open(event) {
    audioBook = event.currentTarget.dataset.audioBook;
    audioStatusReady = false;
    showRecent(false);
    for (const item of dialog.querySelectorAll('[data-queue-general]')) item.hidden = Boolean(audioBook);
    $('#process-back').hidden = !audioBook;
    $('#downloads-title').textContent = audioBook ? 'Audio for this book' : 'Process queue';
    empty.textContent = audioBook ? 'No active audio jobs for this book. Return to the PDF editor and try saving again.' : 'No processes in the queue.';
    render();
    if (!dialog.open) { dialog.showModal(); dialog.scrollTop = 0; }
    void refresh();
  }
  button.addEventListener('click', open);
  $('#process-back button').addEventListener('click', () => dialog.close());
  for (const control of document.querySelectorAll('[data-open-processes]')) control.addEventListener('click', open);
  $('#process-dismiss-minutes').addEventListener('change', (event) => {
    if (!event.target.reportValidity()) return;
    changePreferences({ processDismissMinutes: Number(event.target.value) }); render();
  });
  const unsubscribeSettings = subscribeSettings(() => render());
  $('#clear-finished-processes').addEventListener('click', () => { for (const job of history.visible(getSettings().processDismissMinutes)) if (!active(job)) { dismissed.add(version(job)); history.dismiss(job); } processTasks.clearFinished(); window.dispatchEvent(new CustomEvent('langy-clear-finished-downloads')); render(); });
  window.addEventListener('langy-processes-changed', () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), 100); });
  window.addEventListener('online', () => void refresh());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
  return { dispose() { disposed = true; drag.cancel(); clearTimeout(timer); clearTimeout(expiry); cancelAnimationFrame(redraw); unsubscribe(); unsubscribeSettings(); }, setAccount(id) {
    if (account !== id) {
      jobs = []; recent = []; clockOffset = 0; libraryRevision = undefined; dismissed.clear(); signature = '';
      let storage; try { storage = localStorage; } catch {}
      history = processHistory({ now, storage, key: `langy-process-finished-${id || ''}` });
      processTasks.setAccount(id);
      render();
    }
    account = id; void refresh();
  } };
}
