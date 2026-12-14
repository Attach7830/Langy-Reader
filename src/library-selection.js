import { $, $$, api, element, message, toast } from './ui.js';
import { bulkCovers } from './bulk-covers.js';

const personal = [
  ['read', 'Mark as read'], ['unread', 'Mark as unread'],
  ['star', 'Mark as Currently reading'], ['unstar', 'Remove from Currently reading'],
  ['aside', 'Set aside'], ['return', 'Return to shelf'],
];
const ownerActions = [['share', 'Share books with users'], ['move', 'Move to category'], ['series', 'Set series'], ['covers', 'Fill book covers'], ['analyze', 'Analyze again']];

export function librarySelection({ render, refresh, safeMode }) {
  const start = $('#select-books'), toolbar = $('#bulk-toolbar'), all = $('#bulk-all'), actions = $('#bulk-actions');
  const dialog = $('#bulk-dialog'), action = $('#bulk-action'), folder = $('#bulk-folder'), apply = $('#bulk-apply');
  const seriesFields = $('#bulk-series-fields'), series = $('#bulk-series'), firstNumber = $('#bulk-start'), titles = $('#bulk-titles');
  const selected = new Set();
  let active = false, busy = false, snapshot, visible = [], anchor, batch, targets, request, disposed = false;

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
    $('#bulk-language').hidden = action.value !== 'move' || !folder.selectedOptions[0]?.dataset.language;
    if (action.value === 'series' && firstNumber.validity.valid) titles.start = firstNumber.valueAsNumber;
    else titles.removeAttribute('start');
    apply.disabled = busy || !targets.length || (action.value === 'share' && !$('#bulk-users input:checked'))
      || (action.value === 'move' && !folder.value)
      || (action.value === 'series' && (!series.value.trim() || !firstNumber.validity.valid));
  }
  function chooseAction() {
    const ownerOnly = ownerActions.some(([name]) => name === action.value);
    targets = ownerOnly ? batch.filter(book => book.canEdit !== false && !book.sharedWithMe) : batch;
    $('#bulk-excluded').hidden = targets.length === batch.length;
    $('#bulk-summary').textContent = 'Books included: ' + targets.length;
    seriesFields.hidden = seriesFields.disabled = action.value !== 'series';
    if (action.value === 'series') {
      firstNumber.max = String(1000000 - Math.max(0, targets.length - 1));
      $('#bulk-review').open = true;
    }
    titles.replaceChildren(...targets.map(book => element('li', '', [book.title, book.author].filter(Boolean).join(' · '))));
    $('#bulk-sharing').hidden = action.value !== 'share';
    $('#bulk-destination').hidden = action.value !== 'move';
    $('#bulk-analysis').hidden = action.value !== 'analyze';
    apply.textContent = action.value === 'share' ? 'Share' : action.value === 'covers' ? 'Fill book covers' : 'Apply';
    message('#bulk-error');
    if (action.value === 'share' && targets.length) void loadUsers();
    validate();
  }
  actions.addEventListener('click', () => {
    // A Set retains pick order across filters. Removing and reselecting a book moves it to the end.
    const byId = new Map(snapshot.books.map(book => [book.id, book]));
    batch = Array.from(selected, id => byId.get(id)).filter(Boolean);
    series.value = '';
    firstNumber.value = '1';
    const options = ownerActions.filter(([key]) => key !== 'share' || snapshot.sharingAvailable);
    if (!batch.some(book => book.canEdit !== false && !book.sharedWithMe)) options.length = 0;
    action.replaceChildren(...[...options, ...personal].map(([key, name]) => new Option(name, key)));
    folder.replaceChildren(new Option('Choose a category', ''), new Option('Uncategorized', 'none'),
      ...snapshot.categories.map(({ id, name, language }) => {
        const option = new Option(language ? name + ' · ' + language : name, id);
        option.dataset.userContent = '';
        if (language) option.dataset.language = language;
        return option;
      }));
    $('#bulk-review').open = batch.length <= 5;
    $('#bulk-users').replaceChildren();
    chooseAction();
    dialog.showModal();
  });
  $('#bulk-retry').addEventListener('click', loadUsers);
  $('#bulk-users').addEventListener('change', validate);
  action.addEventListener('change', chooseAction);
  folder.addEventListener('change', validate);
  seriesFields.addEventListener('input', validate);
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  function cancelUsers() { request?.abort(); request = null; }
  dialog.addEventListener('close', cancelUsers);
  $('#bulk-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || apply.disabled || !dialog.open) return;
    if (action.value === 'covers') {
      dialog.close();
      covers.open(targets);
      return;
    }
    const body = { action: action.value, bookIds: targets.map(book => book.id) };
    if (body.action === 'share') body.shareWith = $$('#bulk-users input:checked').map(input => input.value);
    if (body.action === 'series') {
      body.series = series.value.trim();
      body.seriesIndex = firstNumber.valueAsNumber;
    }
    if (body.action === 'move') body.categoryId = folder.value === 'none' ? '' : folder.value;
    busy = true;
    message('#bulk-error');
    const controls = $$('button, select, input', dialog);
    for (const control of controls) control.disabled = true;
    try {
      const { count, failed = [] } = await api('/api/library/bulk', { method: 'POST', body });
      if (disposed) return;
      dialog.close();
      selected.clear();
      for (const id of failed) selected.add(id);
      active = failed.length > 0;
      anchor = null;
      render();
      if (failed.length) toast('Could not start analysis: ' + failed.length);
      else toast(({ share: 'Books shared', analyze: 'Analysis requested' }[body.action] || 'Books updated') + ': ' + count);
      if (['analyze', 'move', 'read'].includes(body.action)) window.dispatchEvent(new CustomEvent('langy-processes-changed'));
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
      covers.dispose();
      shelf.removeEventListener('mousedown', startRange);
      shelf.removeEventListener('click', startRange);
      cancelUsers();
    },
  };
}
