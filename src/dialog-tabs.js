// Keep form controls mounted when switching tabs so drafts, previews and
// background updates belong to the same book throughout a visit.
export function dialogTabs(dialog, changed) {
  const list = dialog.querySelector('[role="tablist"]');
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const panels = new Map(tabs.map(tab => [tab, dialog.querySelector('#' + tab.getAttribute('aria-controls'))]));
  const body = dialog.querySelector('.modal-body');

  function select(name, focus = false) {
    const selected = tabs.find(tab => !tab.hidden && tab.dataset.tab === name) || tabs.find(tab => !tab.hidden);
    for (const [tab, panel] of panels) {
      tab.setAttribute('aria-selected', String(tab === selected));
      tab.tabIndex = tab === selected ? 0 : -1;
      panel.hidden = tab !== selected;
    }
    body.scrollTop = 0;
    if (focus) selected.focus({ preventScroll: true });
    changed?.(selected.dataset.tab);
  }

  list.addEventListener('click', event => {
    const tab = event.target.closest('[role="tab"]');
    if (tab) select(tab.dataset.tab);
  });
  list.addEventListener('keydown', event => {
    const visible = tabs.filter(tab => !tab.hidden);
    const index = visible.indexOf(event.target);
    if (index === -1) return;
    const next = { ArrowRight: (index + 1) % visible.length, ArrowLeft: (index + visible.length - 1) % visible.length,
      Home: 0, End: visible.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(visible[next].dataset.tab, true);
  });
  // Native form validation must be able to focus fields on a different tab.
  dialog.addEventListener('invalid', event => {
    const fields = event.target.form?.elements || [];
    const first = [...fields].find(field => field.willValidate && !field.validity.valid);
    if (first && first !== event.target) return;
    for (const [tab, panel] of panels) {
      if (panel.hidden && panel.contains(event.target)) select(tab.dataset.tab);
    }
  }, true);
  return { select };
}
