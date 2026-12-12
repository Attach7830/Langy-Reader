const bound = new WeakMap();

export function cancelDialog(dialog) {
  const { Event } = dialog.ownerDocument.defaultView;
  if (!dialog.open || !dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) return false;
  if (dialog.open) dialog.close();
  return true;
}

// Register once, including when a reader tool supplies its own focus restoration.
export function dismissOnBackdrop(dialog, focus) {
  if (bound.has(dialog)) {
    if (focus) bound.set(dialog, focus);
    return;
  }
  bound.set(dialog, focus);
  let startedOutside = false;
  function outside(event) {
    const rect = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom);
  }
  dialog.addEventListener('pointerdown', (event) => {
    startedOutside = event.button === 0 && event.isPrimary !== false && outside(event);
  }, true);
  const reset = () => { startedOutside = false; };
  dialog.addEventListener('pointercancel', reset);
  dialog.addEventListener('close', reset);
  dialog.addEventListener('click', (event) => {
    const dismiss = startedOutside && outside(event);
    reset();
    if (dismiss && cancelDialog(dialog)) bound.get(dialog)?.();
  });
}

export function dismissPopups(doc) {
  for (const dialog of doc.querySelectorAll('dialog')) dismissOnBackdrop(dialog);
  // Leave ordinary disclosures (outlines, previews and data tables) alone.
  const menus = 'details[open]:is(.account-menu, .mobile-library-menu, .library-view-options, .reader-more, .book-learning)';
  const filters = doc.querySelector('#mobile-filters-toggle');
  const filterPanel = doc.querySelector('#library-filters');
  function closeFilters() {
    filters.setAttribute('aria-expanded', 'false');
    filters.closest('.library-toolbar').dataset.filtersOpen = 'false';
  }
  doc.addEventListener('click', (event) => {
    const path = event.composedPath();
    for (const menu of doc.querySelectorAll(menus)) {
      if (!path.includes(menu) || event.target.closest('.library-menu-panel button, .library-menu-panel a')) menu.open = false;
    }
    if (filters?.getAttribute('aria-expanded') === 'true' && !path.includes(filterPanel) && !path.includes(filters)) closeFilters();
  }, true);
  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || doc.querySelector('dialog[open]')) return;
    const menu = doc.querySelector(menus);
    if (menu) {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    } else if (filters?.getAttribute('aria-expanded') === 'true') {
      closeFilters(); filters.focus();
    } else return;
    event.preventDefault();
  });
}
