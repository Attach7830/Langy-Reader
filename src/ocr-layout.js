import { $ } from './ui.js';
import { translateUI } from './i18n.js';
import { parsePageRanges, formatPageRanges } from './page-ranges.js';

export function ocrLayout(root, { pdf = false } = {}) {
  root.replaceChildren(document.importNode($('#ocr-layout-template').content, true));
  const field = name => $('[data-layout-' + name + ']', root);
  const split = field('split'), options = field('options'), divider = field('divider'), single = field('single');
  const preview = field('preview'), page = field('page'), except = field('except'), note = field('note');
  const numbers = field('numbers'), rtl = field('rtl'), previous = field('prev'), next = field('next');
  const sample = field('sample'), host = field('pdf');
  let book, renderer, controller, total, current = 1, touchStart, imageWindow;
  const view = field('view'), headers = field('headers'), save = field('save');
  const offsets = new Map(), buttons = root.querySelectorAll('[data-turn]');
  let whole = 0, automatic;
  const turnAt = number => (whole + (offsets.get(number) || 0)) % 4;
  function turns() {
    if (!pdf || !total || (!whole && !offsets.size)) return;
    const value = Array.from({ length: total }, (_, i) => turnAt(i + 1)).join('');
    if (/[123]/u.test(value)) return value;
  }
  field('header-options').hidden = field('rotation').hidden = !pdf;
  const image = document.createElement('img');
  image.alt = '';
  host.hidden = field('nav').hidden = !pdf;
  sample.hidden = pdf;
  field('images-note').hidden = pdf;

  function exceptions(limit = total || 2000) {
    try { return parsePageRanges(single.value, limit); }
    catch {
      throw new Error(translateUI('Check the single-page scan numbers.') + ' (1–' + limit + ')');
    }
  }
  function value(limit) {
    if (split.checked) return { divider: Number(divider.value), single: [...exceptions(limit)], rtl: rtl.checked, removePageNumbers: numbers.checked };
    if (numbers.checked) return { removePageNumbers: true };
  }
  function update() {
    field('toggle').hidden = !pdf || split.checked;
    for (const control of root.querySelectorAll('[data-split-only]')) control.hidden = !split.checked;
    options.hidden = !split.checked && !(pdf && view.checked);
    if (pdf) {
      const manual = Boolean(turns());
      field('all-angle').textContent = whole * 90 + '°';
      field('angle').textContent = turnAt(current) * 90 + '°';
      for (const button of buttons) button.disabled = !renderer;
      save.disabled = !manual;
      field('reset').disabled = !whole && !offsets.size;
      field('manual').hidden = !manual || root.form.elements.mode.value === 'reflow';
      const rotate = root.form.elements.rotate;
      if (manual && !rotate.disabled) { automatic = rotate.checked; rotate.checked = false; }
      if (!manual && rotate.disabled) rotate.checked = automatic;
      rotate.disabled = manual;
    }
    field('percent').textContent = divider.value + '%';
    // The OCR service splits the cropped page, so position its fold inside
    // the current window, even when the original has asymmetric margins.
    const [left, , right] = imageWindow || [0, 0, 1];
    preview.style.setProperty('--divider', (left * 100 + Number(divider.value) * (right - left)) + '%');
    previous.disabled = !renderer || current <= 1;
    next.disabled = !renderer || current >= total;
    page.disabled = !renderer;
    page.value = current;
    page.max = total || 2000;
    field('total').textContent = total ? '/ ' + total : '';
    field('current').hidden = !split.checked || !current || pdf && !renderer;
    let skipped = false;
    try {
      skipped = exceptions().has(current);
      note.hidden = true;
      except.disabled = false;
    } catch (error) {
      note.textContent = error.message; note.hidden = !split.checked; except.disabled = true;
    }
    except.checked = skipped;
    preview.classList.toggle('single-scan', !split.checked || skipped);
  }

  async function showPdf() {
    if (!pdf || !book || controller || options.hidden || root.closest('[role="tabpanel"][hidden]')) return;
    const { signal } = controller = new AbortController();
    const loading = field('loading');
    loading.hidden = false;
    loading.textContent = translateUI('Loading the original page…');
    try {
      const { openPdf } = await import('./pdf.js');
      if (signal.aborted) return;
      const reader = await openPdf({
        host, url: '/api/books/' + encodeURIComponent(book.id) + '/file?revision=' + encodeURIComponent(book.contentRevision || ''), position: 1, language: book.language, signal,
        hooks: {
          bindWords() {},
          rotation: number => turnAt(number) * 90,
          position({ target }) { if (!signal.aborted) { current = target; update(); } },
          error(error) { if (!signal.aborted) { loading.textContent = error.message; loading.hidden = false; } },
        },
      });
      if (signal.aborted) { reader.destroy(); return; }
      renderer = reader; total = reader.pageCount;
      loading.hidden = true; update();
    } catch (error) {
      if (!signal.aborted) { loading.textContent = error.message; controller = undefined; }
    }
  }
  async function go(target) {
    if (!renderer || !Number.isInteger(target) || target < 1 || target > total) return update();
    const active = renderer;
    try { await active.go(target); }
    catch (error) { if (active === renderer) { field('loading').textContent = error.message; field('loading').hidden = false; } }
  }
  page.addEventListener('change', () => void go(page.valueAsNumber));
  page.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); page.blur(); } });
  previous.addEventListener('click', () => void go(current - 1));
  next.addEventListener('click', () => void go(current + 1));
  for (const button of buttons) button.addEventListener('click', () => {
    const step = Number(button.dataset.step);
    if (button.dataset.turn === 'all') whole = (whole + step) % 4;
    else offsets.set(current, ((offsets.get(current) || 0) + step) % 4);
    view.checked = true;
    update(); void go(current);
  });
  field('reset').addEventListener('click', () => {
    whole = 0; offsets.clear();
    update(); void go(current);
  });
  view.addEventListener('change', () => { update(); void showPdf(); });
  split.addEventListener('change', () => { update(); void showPdf(); });
  single.addEventListener('input', update);
  single.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); single.blur(); } });
  except.addEventListener('change', () => {
    const pages = exceptions();
    if (except.checked) pages.add(current); else pages.delete(current);
    single.value = formatPageRanges(pages);
    update();
  });
  divider.addEventListener('input', update);
  field('center').addEventListener('click', () => { divider.value = 50; update(); });
  function setFromPointer(event) {
    if (!split.checked || except.checked || root.disabled) return;
    const surface = pdf ? $('.pdf-sheet', host) : sample;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const [left, , right] = imageWindow || [0, 0, 1];
    if (rect.width) divider.value = Math.round(100 * ((event.clientX - rect.left) / rect.width - left) / (right - left));
    update();
  }
  // A vertical swipe should only scroll the dialog. Tap or drag horizontally to set the fold.
  preview.addEventListener('pointerdown', event => {
    if (!split.checked || except.checked || event.button !== 0 || !event.isPrimary) return;
    preview.setPointerCapture(event.pointerId);
    touchStart = event.pointerType === 'touch' ? event : null;
    if (!touchStart) setFromPointer(event);
  });
  preview.addEventListener('pointermove', event => {
    if (!preview.hasPointerCapture(event.pointerId)) return;
    if (touchStart) {
      const dx = Math.abs(event.clientX - touchStart.clientX), dy = Math.abs(event.clientY - touchStart.clientY);
      if (dy > 6 && dy > dx) { preview.releasePointerCapture(event.pointerId); return; }
      if (dx < 6) return;
      touchStart = null;
    }
    setFromPointer(event);
  });
  preview.addEventListener('pointerup', event => {
    if (touchStart && preview.hasPointerCapture(event.pointerId)) setFromPointer(event);
  });
  function close() {
    controller?.abort(); controller = undefined;
    renderer?.destroy(); renderer = undefined;
    host.replaceChildren(); field('loading').hidden = true;
    book = undefined; total = undefined; imageWindow = undefined;
    image.removeAttribute('src'); sample.replaceChildren();
  }
  function reset(layout, source, job) {
    close();
    whole = 0; offsets.clear();
    view.checked = Boolean(pdf && job?.turns);
    if (view.checked) {
      // A retry from Scan can be submitted before Layout opens the preview.
      total = job.turns.length;
      [...job.turns].forEach((n, i) => { if (n !== '0') offsets.set(i + 1, Number(n)); });
    }
    field('sections').checked = Boolean(job?.sectionHeadings ?? source?.sectionHeadings);
    field('chapters').checked = Boolean(job?.chapterBreaks ?? source?.chapterBreaks);
    headers.value = job?.headerMode ?? (source?.separateRunningHeaders ? 'separate'
      : (job?.detectHeaders ?? source?.removeRunningHeaders) ? 'remove' : 'off');
    book = source; current = pdf ? 1 : 0;
    split.checked = Boolean(layout?.divider);
    divider.value = layout?.divider || 50;
    rtl.checked = Boolean(layout?.rtl);
    numbers.checked = Boolean(layout?.removePageNumbers);
    single.value = formatPageRanges(layout?.single || []);
    update(); void showPdf();
  }
  reset();
  function showImage(number, url, bounds) {
    current = number;
    imageWindow = bounds;
    const [l, t, r, b] = bounds || [0, 0, 1, 1];
    image.style.clipPath = bounds ? 'inset(' + [t, 1-r, 1-b, l].map(x => (100 * x) + '%').join(' ') + ')' : '';
    if (url && url !== image.getAttribute('src')) { image.src = url; sample.replaceChildren(image); }
    if (!url && image.parentNode) { image.removeAttribute('src'); sample.replaceChildren(); }
    update();
  }
  return { value, reset, close, showImage, showPdf, turns, save, update,
    headerMode: () => headers.value, sectionHeadings: () => field('sections').checked, chapterBreaks: () => field('chapters').checked };
}
