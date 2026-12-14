import { $, message } from './ui.js';
import { translateUI } from './i18n.js';
import { parsePageRanges, formatPageRanges } from './page-ranges.js';

const full = [0, 0, 1, 1];
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const round = x => Math.round(x * 10000) / 10000;
const percent = x => Math.round(x * 10000) / 100;
const same = (a, b) => (a || full).every((x, i) => x === (b || full)[i]);

// The selection belongs to the page object, independent of display order.
// Coordinates are measured on the image itself, excluding the preview gutters.
export function imageWindows(render) {
  const field = name => $('#image-window-' + name);
  const mode = $('#image-windows'), edit = field('edit'), tools = field('tools');
  const frame = field('frame'), box = field('box'), size = field('size');
  const reset = field('reset'), all = field('all'), pick = field('pick'), targets = field('targets');
  const list = field('pages'), ranges = field('ranges'), apply = field('apply');
  const precise = field('precise'), inputs = [...precise.querySelectorAll('input')];
  const selected = new Set();
  let page, pages = [], busy, drag, defaultWindow = null;

  function paint(bounds) {
    const [left, top, right, bottom] = bounds || full;
    box.hidden = same(bounds, full);
    box.style.inset = [top, 1 - right, 1 - bottom, left].map(x => percent(x) + '%').join(' ');
    size.textContent = box.hidden ? translateUI('Full page') :
      percent(right - left) + '% × ' + percent(bottom - top) + '%';
    inputs.forEach((input, i) => { input.value = percent((bounds || full)[i]); });
    reset.style.visibility = box.hidden ? 'hidden' : '';
    reset.disabled = busy || box.hidden;
  }
  function setWindow(item, bounds) {
    if (same(item.ocrWindow, bounds)) return;
    item.ocrWindow = same(bounds, full) ? null : [...bounds];
    item.pending = item.scannedWindow === undefined || !same(item.ocrWindow, item.scannedWindow);
  }
  function change(bounds) {
    message('#image-window-notice');
    setWindow(page, bounds);
    render();
  }
  function showTargets(open) {
    targets.hidden = !open;
    pick.setAttribute('aria-expanded', String(open));
    if (!open) { selected.clear(); list.replaceChildren(); ranges.value = ''; return; }
    const choices = pages.map((item, i) => {
      const label = document.createElement('label'), input = document.createElement('input');
      label.title = item.name;
      label.dataset.userContent = '';
      input.type = 'checkbox';
      input.checked = selected.has(item);
      label.append(input, String(i + 1));
      return label;
    });
    list.replaceChildren(...choices);
    syncSelection();
  }
  function syncSelection() {
    ranges.value = formatPageRanges(pages.flatMap((item, i) => selected.has(item) ? [i + 1] : []));
    ranges.removeAttribute('aria-invalid');
    apply.disabled = busy || !selected.size;
  }
  list.addEventListener('change', event => {
    const item = pages[[...list.children].indexOf(event.target.parentElement)];
    if (event.target.checked) selected.add(item);
    else selected.delete(item);
    message('#image-window-notice');
    syncSelection();
  });
  ranges.addEventListener('input', () => {
    selected.clear();
    try {
      for (const n of parsePageRanges(ranges.value, pages.length)) selected.add(pages[n - 1]);
      ranges.removeAttribute('aria-invalid');
      message('#image-window-notice');
    } catch {
      ranges.setAttribute('aria-invalid', 'true');
      message('#image-window-notice', translateUI('Check the page numbers.') + ' (1–' + pages.length + ')');
    }
    for (const [i, label] of [...list.children].entries()) label.firstChild.checked = selected.has(pages[i]);
    apply.disabled = busy || !selected.size;
  });
  function copy(toAll) {
    if (!page || busy || (!toAll && !selected.size)) return;
    const bounds = page.ocrWindow || null;
    if (toAll) defaultWindow = bounds;
    const recipients = toAll ? pages : [...selected];
    for (const item of recipients) setWindow(item, bounds);
    showTargets(false);
    render();
    message('#image-window-notice', translateUI('Pages updated') + ' · ' + recipients.length);
  }
  edit.addEventListener('click', () => { mode.checked = !mode.checked; render(); });
  reset.addEventListener('click', () => change(null));
  all.addEventListener('click', () => copy(true));
  pick.addEventListener('click', () => { message('#image-window-notice'); showTargets(targets.hidden); });
  apply.addEventListener('click', () => copy(false));
  ranges.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); if (!apply.disabled) copy(false); }
  });
  for (const [i, input] of inputs.entries()) {
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
    });
    input.addEventListener('change', () => {
      const bounds = [...(page.ocrWindow || full)];
      bounds[i] = round(input.valueAsNumber / 100);
      if (!Number.isFinite(bounds[i]) || bounds[i] < 0 || bounds[i] > 1 ||
          bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) {
        paint(page.ocrWindow);
        message('#image-window-notice', 'Check the window edges.');
      } else change(bounds);
    });
  }

  function point(event, rect) {
    return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)];
  }
  frame.addEventListener('pointerdown', event => {
    if (!mode.checked || !page || busy || drag || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const corner = event.target.dataset.corner;
    const [left, top, right, bottom] = page.ocrWindow || full;
    const rect = frame.getBoundingClientRect();
    const anchor = corner ? [corner.endsWith('w') ? right : left, corner.startsWith('n') ? bottom : top] : point(event, rect);
    drag = { id: event.pointerId, rect, anchor, move: event.target === box, bounds: page.ocrWindow,
      startX: event.clientX, startY: event.clientY };
    frame.setPointerCapture(event.pointerId);
  });
  function dragTo(event) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 3) return drag.bounds;
    const [x, y] = point(event, drag.rect), [ax, ay] = drag.anchor;
    if (drag.move) {
      const [l, t, r, b] = drag.bounds;
      const dx = clamp(x - ax, -l, 1 - r), dy = clamp(y - ay, -t, 1 - b);
      return [l + dx, t + dy, r + dx, b + dy].map(round);
    }
    if (Math.abs(x - ax) < .01 || Math.abs(y - ay) < .01) return drag.bounds;
    return [Math.min(x, ax), Math.min(y, ay), Math.max(x, ax), Math.max(y, ay)].map(round);
  }
  frame.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) paint(dragTo(event));
  });
  frame.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const next = dragTo(event);
    drag = null;
    change(next);
  });
  frame.addEventListener('lostpointercapture', () => {
    if (drag) { drag = null; paint(page?.ocrWindow); }
  });

  function update(current, items, locked) {
    if (page !== current || locked || pages.length !== items.length || pages.some((p, i) => p !== items[i])) {
      drag = null;
      showTargets(false);
      message('#image-window-notice');
    }
    page = current; pages = items; busy = locked;
    field('choice').hidden = Boolean(page);
    mode.disabled = edit.disabled = busy;
    edit.setAttribute('aria-expanded', String(mode.checked));
    frame.classList.toggle('editing', mode.checked && !busy);
    tools.hidden = !mode.checked || !page;
    if (tools.hidden && !targets.hidden) showTargets(false);
    all.disabled = pick.disabled = busy || pages.length < 2;
    for (const input of inputs) input.disabled = busy || tools.hidden;
    paint(page?.ocrWindow);
  }
  return {
    update, get configuring() { return mode.checked; },
    add(items) { for (const item of items) item.ocrWindow = defaultWindow?.slice() || null; },
    dispose() {
      selected.clear();
      page = drag = defaultWindow = null;
      pages = [];
    },
    reset() {
      mode.checked = precise.open = false;
      defaultWindow = null;
      showTargets(false);
      message('#image-window-notice');
      update(null, [], false);
    },
  };
}
