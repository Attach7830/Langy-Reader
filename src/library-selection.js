import { $, $$, api, drawIcons, element, icon, message, toast } from './ui.js';
import { bulkCovers } from './bulk-covers.js';
import { bulkTools, bulkToolFields } from './bulk-tools.js';

const personal = [
  ['read', 'Mark as read'], ['unread', 'Mark as unread'],
  ['star', 'Mark as Currently reading'], ['unstar', 'Remove from Currently reading'],
  ['aside', 'Set aside'], ['return', 'Return to shelf'],
];
const ownerActions = [['share', 'Share books with users'], ['move', 'Move to category'], ['series', 'Set series'], ['covers', 'Fill book covers'], ...bulkTools, ['analyze', 'Analyze again'], ['delete', 'Delete selected books']];
const actionIcons = {
  share: 'users-round', move: 'folder', series: 'library-big', covers: 'image',
  translate: 'languages', epub: 'file-text', audio: 'headphones', resync: 'refresh-cw',
  analyze: 'file-scan', delete: 'trash-2', read: 'book-check', unread: 'book',
  star: 'star', unstar: 'star-off', aside: 'archive', return: 'archive-restore',
};
const owned = book => book.canEdit !== false && !book.sharedWithMe;
const processing = action => bulkTools.some(([name]) => name === action);
const bookItem = book => element('li', '', [book.title, book.author].filter(Boolean).join(' · '));

export function librarySelection({ render, refresh, onRemove, safeMode, editableEpub, nativeLanguage, revised }) {
  const start = $('#select-books'), toolbar = $('#bulk-toolbar'), all = $('#bulk-all'), actions = $('#bulk-actions');
  const dialog = $('#bulk-dialog'), picker = $('#bulk-picker'), folder = $('#bulk-folder'), apply = $('#bulk-apply');
  const seriesFields = $('#bulk-series-fields'), series = $('#bulk-series'), firstNumber = $('#bulk-start'), titles = $('#bulk-titles');
  const selected = new Set();
  let active = false, busy = false, snapshot, visible = [], anchor, batch, targets, request, disposed = false;
  const tools = bulkToolFields({ nativeLanguage, editableEpub, chooseAction, validate });
  const failures = $('#bulk-failures');
  const checking = $('#bulk-resync-check');
  let recordingCheck, recordings;

  const covers = bulkCovers({
    updated(book) {
      const current = snapshot.books.find(item => item.id === book.id);
      if (current) Object.assign(current, { thumbnailType:book.thumbnailType, coverStyle:book.coverStyle,
        updatedAt:book.updatedAt, coverRevision:book.coverRevision });
    },
    finished(complete) {
      if (disposed) return;
      if (complete) toggle(false);
      else render();
      void refresh().catch(error => message('#library-error', error.message));
    },
  });

  function updateToolbar() {
    const count = visible.filter(book => selected.has(book.id)).length;
    all.checked = count > 0 && count === visible.length;
    all.indeterminate = count > 0 && count < visible.length;
    all.disabled = !visible.length;
    actions.disabled = $('#bulk-clear').disabled = !selected.size;
    const output = $('#bulk-count');
    output.replaceChildren(element('span', '', 'Selected: ' + selected.size));
    if (selected.size > count) output.append(' · ', element('span', '', 'Hidden: ' + (selected.size - count)));
  }
  function syncChecks() {
    for (const input of $$('#books .book-check')) input.checked = selected.has(input.value);
    updateToolbar();
  }
  function toggle(enabled, firstId = null) {
    active = enabled;
    selected.clear();
    anchor = firstId;
    if (firstId) selected.add(firstId);
    render();
    const first = firstId && $('#books .book-check:checked');
    (first || (active ? all : $('.library-view-options summary'))).focus({ preventScroll: true });
  }
  const shelf = $('#books');
  function startRange(event) {
    if (!event.shiftKey || event.button !== 0 || event.defaultPrevented || start.hidden || start.disabled) return;
    const link = event.target.closest('.book-card > a');
    if (!link) return;
    // Stop both native text selection on mousedown and opening a new window on click.
    event.preventDefault();
    if (event.type === 'click') toggle(true, link.parentElement.dataset.book);
  }
  shelf.addEventListener('mousedown', startRange);
  shelf.addEventListener('click', startRange);
  start.addEventListener('click', () => toggle(true));
  $('#bulk-cancel').addEventListener('click', () => toggle(false));
  $('#bulk-clear').addEventListener('click', () => { selected.clear(); anchor = null; syncChecks(); });
  all.addEventListener('change', () => {
    for (const { id } of visible) all.checked ? selected.add(id) : selected.delete(id);
    anchor = null;
    syncChecks();
  });

  async function loadUsers() {
    if (request) return;
    const controller = request = new AbortController();
    $('#bulk-retry').hidden = true;
    message('#bulk-user-status', 'Loading users…');
    try {
      const { users } = await api('/api/sharing/recipients', { signal: controller.signal });
      if (controller.signal.aborted) return;
      $('#bulk-users').replaceChildren(...users.map(({ id, username }) => {
        const label = element('label', 'checkbox-row'), checkbox = element('input'), name = element('span', '', username);
        name.dataset.userContent = '';
        checkbox.type = 'checkbox';
        checkbox.value = id;
        label.append(checkbox, name);
        return label;
      }));
      message('#bulk-user-status', users.length ? '' : 'No other active users on this server.');
    } catch (error) {
      if (controller.signal.aborted) return;
      message('#bulk-user-status', error.message);
      $('#bulk-retry').hidden = false;
      request = null;
    }
  }

  function validate() {
    $('#bulk-language').hidden = action !== 'move' || !folder.selectedOptions[0]?.dataset.language;
    if (action === 'series' && firstNumber.validity.valid) titles.start = firstNumber.valueAsNumber;
    else titles.removeAttribute('start');
    apply.disabled = busy || !targets.length || !tools.valid(action) || (action === 'share' && !$('#bulk-users input:checked'))
      || (action === 'move' && !folder.value)
      || (action === 'series' && (!series.value.trim() || !firstNumber.validity.valid));
  }
  async function checkRecordings(books) {
    const controller = recordingCheck = new AbortController();
    checking.hidden = false;
    try {
      const preview = await api('/api/library/bulk', { method: 'POST', signal: controller.signal, process: false,
        body: { action: 'resync', preview: true, bookIds: books.map(book => book.id) } });
      if (controller.signal.aborted) return;
      recordings = preview.recordings;
      showTargets(books, books.filter(book => recordings[book.id]));
      if (!targets.length) $('#bulk-skipped').open = true;
      validate();
    } catch (error) {
      if (!controller.signal.aborted) message('#bulk-error', error.message);
    } finally {
      if (recordingCheck === controller) {
        recordingCheck = null;
        checking.hidden = true;
      }
    }
  }
  function showTargets(eligible, includedBooks) {
    targets = includedBooks;
    const included = new Set(targets), skipped = eligible.filter(book => !included.has(book));
    $('#bulk-skipped').hidden = !skipped.length;
    $('#bulk-skipped-count').textContent = String(skipped.length);
    $('#bulk-skip-reason').textContent = action === 'epub' ? 'Only EPUBs and saved OCR editions are included.'
      : action === 'resync' ? 'Books need completed analysis and a compatible recording. Recordings already being processed are skipped.'
      : 'Books in L1 folders and books already in this language are skipped.';
    $('#bulk-skipped-books').replaceChildren(...skipped.map(bookItem));
    $('#bulk-summary').textContent = 'Books included: ' + targets.length;
    titles.replaceChildren(...targets.map(bookItem));
  }
  function chooseAction() {
    recordingCheck?.abort();
    checking.hidden = true;
    if (action !== 'resync') recordings = null;
    const ownerOnly = ownerActions.some(([name]) => name === action);
    const eligible = ownerOnly ? batch.filter(owned) : batch;
    const selectedBooks = tools.select(action, eligible);
    $('#bulk-excluded').hidden = eligible.length === batch.length;
    if (action === 'resync' && !recordings) {
      showTargets([], []);
      void checkRecordings(eligible);
    } else showTargets(eligible, selectedBooks);
    failures.hidden = true;
    seriesFields.hidden = seriesFields.disabled = action !== 'series';
    if (action === 'series') {
      firstNumber.max = String(1000000 - Math.max(0, targets.length - 1));
      $('#bulk-review').open = true;
    }
    $('#bulk-sharing').hidden = action !== 'share';
    $('#bulk-destination').hidden = action !== 'move';
    $('#bulk-analysis').hidden = action !== 'analyze';
    const deleting = action === 'delete';
    $('#bulk-delete-warning').hidden = !deleting;
    if (deleting) $('#bulk-review').open = true;
    apply.classList.toggle('danger', deleting);
    apply.classList.toggle('primary', !deleting);
    apply.textContent = ({ delete: 'Delete selected books', share: 'Share', covers: 'Fill book covers', translate: 'Generate translation', audio: 'Generate audiobook', resync: 'Re-sync audiobooks' })[action] || 'Apply';
    message('#bulk-error');
    if (action === 'share' && targets.length) void loadUsers();
    validate();
  }
  const form = $('#bulk-form'), back = $('#bulk-back'), heading = $('#bulk-title');
  let action;
  function showPicker() {
    // Keep loaded recipients and their checkboxes while switching actions.
    recordingCheck?.abort();
    recordings = null;
    form.hidden = true;
    picker.hidden = false;
    heading.textContent = 'Book actions';
    picker.querySelector('button[value="' + action + '"]')?.focus();
  }
  back.addEventListener('click', showPicker);
  function selectAction(key, name) {
    action = key;
    heading.textContent = name;
    picker.hidden = true;
    form.hidden = false;
    chooseAction();
    back.focus();
  }
  function addGroup(label, items) {
    if (!items.length) return;
    const group = element('section', 'bulk-group');
    if (label) group.append(element('h3', '', label));
    for (const [key, name] of items) {
      const button = element('button', 'bulk-choice');
      button.type = 'button';
      button.value = key;
      const badge = element('span', 'bulk-icon');
      badge.append(icon(actionIcons[key]));
      button.append(badge, element('span', '', name));
      button.addEventListener('click', () => selectAction(key, name));
      group.append(button);
    }
    picker.append(group);
  }
  function openActions(deleting = false) {
    if (busy || !active || !selected.size || dialog.open) return;
    // A Set retains pick order across filters. Removing and reselecting a book moves it to the end.
    const byId = new Map(snapshot.books.map(book => [book.id, book]));
    batch = Array.from(selected, id => byId.get(id)).filter(Boolean);
    series.value = '';
    firstNumber.value = '1';
    const books = batch.filter(owned);
    if (deleting && !books.length) return toast('Only books you own are included in this action.');
    tools.reset(books);
    $('#bulk-skipped').open = false;
    const options = ownerActions.filter(([key]) => {
      if (!books.length || snapshot.demo && processing(key) && key !== 'epub') return false;
      if (key === 'share') return snapshot.sharingAvailable;
      if (key === 'translate') return snapshot.sentenceTranslationEnabled && books.some(book => !book.l1Folder);
      return true;
    });
    picker.replaceChildren();
    const toolsGroup = key => processing(key) || key === 'analyze';
    addGroup('Library', options.filter(([key]) => !toolsGroup(key) && key !== 'delete'));
    addGroup('Reading status', personal);
    addGroup('Analysis & audio', options.filter(([key]) => toolsGroup(key)));
    addGroup('', options.filter(([key]) => key === 'delete'));
    drawIcons(picker);
    folder.replaceChildren(new Option('Choose a category', ''), new Option('Uncategorized', 'none'),
      ...snapshot.categories.map(({ id, name, language }) => {
        const option = new Option(language ? name + ' · ' + language : name, id);
        option.dataset.userContent = '';
        if (language) option.dataset.language = language;
        return option;
      }));
    $('#bulk-review').open = batch.length <= 5;
    $('#bulk-users').replaceChildren();
    action = '';
    if (deleting) selectAction('delete', 'Delete selected books');
    else showPicker();
    dialog.showModal();
    picker.scrollTop = 0;
    if (deleting) apply.focus();
  }
  actions.addEventListener('click', () => openActions());
  function deleteShortcut(event) {
    if (event.key !== 'Delete' || event.defaultPrevented || event.repeat || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !active || !selected.size ||
        toolbar.closest('[hidden], [inert]') || $('dialog[open]') ||
        event.target.closest?.('input:not([type="checkbox"]), textarea, select, [contenteditable], [role="textbox"]')) return;
    event.preventDefault();
    openActions(true);
  }
  shelf.ownerDocument.addEventListener('keydown', deleteShortcut);

  async function deleteBooks(ids) {
    const failed = [], errors = [];
    for (const id of ids) {
      if (disposed) break;
      try {
        await api('/api/books/' + encodeURIComponent(id), { method: 'DELETE' });
      } catch (error) {
        failed.push(id);
        errors.push({ id, message: error.message });
        continue;
      }
      onRemove?.(id);
    }
    return { count: ids.length - failed.length, failed, errors };
  }
  $('#bulk-retry').addEventListener('click', loadUsers);
  $('#bulk-users').addEventListener('change', validate);
  folder.addEventListener('change', validate);
  seriesFields.addEventListener('input', validate);
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  function cancelRequests() {
    request?.abort(); request = null;
    recordingCheck?.abort(); recordingCheck = null;
    recordings = null;
  }
  dialog.addEventListener('close', cancelRequests);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.hidden || busy || apply.disabled || !dialog.open) return;
    if (action === 'covers') {
      dialog.close();
      covers.open(targets);
      return;
    }
    const body = { action, bookIds: targets.map(book => book.id), ...tools.payload(action) };
    if (body.action === 'resync') body.recordings = Object.fromEntries(body.bookIds.map(id => [id, recordings[id]]));
    if (body.action === 'share') body.shareWith = $$('#bulk-users input:checked').map(input => input.value);
    if (body.action === 'series') {
      body.series = series.value.trim();
      body.seriesIndex = firstNumber.valueAsNumber;
    }
    if (body.action === 'move') body.categoryId = folder.value === 'none' ? '' : folder.value;
    busy = true;
    message('#bulk-error');
    const controls = $$('button, select, input, textarea', dialog).filter(control => !control.disabled);
    for (const control of controls) control.disabled = true;
    try {
      const { count, failed = [], errors = [] } = body.action === 'delete'
        ? await deleteBooks(body.bookIds)
        : await api('/api/library/bulk', { method: 'POST', body });
      if (disposed) return;
      const retry = (processing(body.action) || body.action === 'delete') && failed.length;
      if (!retry) dialog.close();
      selected.clear();
      for (const id of failed) selected.add(id);
      if (body.action === 'epub') for (const book of targets) if (!selected.has(book.id)) revised(book);
      active = failed.length > 0;
      anchor = null;
      render();
      if (retry) {
        batch = targets.filter(book => selected.has(book.id));
        chooseAction();
        const reasons = new Map(errors.map(error => [error.id, error.message]));
        failures.replaceChildren(...batch.map(book => {
          const item = element('li'), name = element('strong', '', book.title);
          name.dataset.userContent = '';
          item.append(name, ' · ', element('span', '', reasons.get(book.id) || 'Failed'));
          return item;
        }));
        failures.hidden = false;
        message('#bulk-error', 'Failed: ' + failed.length);
        failures.scrollIntoView?.({ block: 'nearest' });
      } else if (failed.length) toast('Could not start analysis: ' + failed.length);
      if (count && (!failed.length || retry)) toast(({ delete: 'Books deleted', share: 'Books shared', analyze: 'Analysis requested',
        translate: 'Queued', audio: 'Queued', resync: 'Queued' }[body.action] || 'Books updated') + ': ' + count);
      if (processing(body.action) || ['analyze', 'move', 'read'].includes(body.action)) window.dispatchEvent(new CustomEvent('langy-processes-changed'));
      await refresh().catch(error => message('#library-error', error.message));
    } catch (error) {
      if (!disposed) message('#bulk-error', error.message);
    } finally {
      busy = false;
      for (const control of controls) control.disabled = false;
      validate();
    }
  });

  return {
    active: () => active,
    update(next, shown) {
      snapshot = next;
      visible = shown;
      const unavailable = safeMode || next.offline || !next.books.length;
      if (unavailable) { selected.clear(); active = false; }
      start.hidden = Boolean(unavailable || active);
      start.disabled = !visible.length;
      toolbar.hidden = !active;
      if (!active) return;
      const ids = new Set(next.books.map(book => book.id));
      for (const id of selected) if (!ids.has(id)) selected.delete(id);
      updateToolbar();
    },
    card(card, book, link) {
      const label = element('label', 'book-choice'), input = element('input', 'book-check');
      input.type = 'checkbox';
      input.value = book.id;
      input.checked = selected.has(book.id);
      input.setAttribute('aria-label', book.title);
      label.addEventListener('click', event => {
        // Read Shift on the original cover/title click. Label activation can
        // synthesize another click on the checkbox without the modifier.
        if (event.target !== input) {
          if (!event.shiftKey) return;
          event.preventDefault();
          input.focus({ preventScroll: true });
        }
        const check = event.target === input ? input.checked : !selected.has(book.id);
        const from = visible.findIndex(item => item.id === anchor), to = visible.indexOf(book);
        const range = event.shiftKey && from >= 0 ? visible.slice(Math.min(from, to), Math.max(from, to) + 1) : [book];
        if (event.shiftKey && from > to) range.reverse();
        for (const { id } of range) check ? selected.add(id) : selected.delete(id);
        anchor = book.id;
        syncChecks();
      });
      label.append(input, ...link.childNodes);
      card.append(label);
      return card;
    },
    dispose() {
      disposed = true;
      shelf.ownerDocument.removeEventListener('keydown', deleteShortcut);
      covers.dispose();
      shelf.removeEventListener('mousedown', startRange);
      shelf.removeEventListener('click', startRange);
      cancelRequests();
    },
  };
}
