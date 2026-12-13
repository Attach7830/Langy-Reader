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
  let book, renderer, controller, total, current = 1, touchStart;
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
    options.hidden = !split.checked;
    field('percent').textContent = divider.value + '%';
    preview.style.setProperty('--divider', divider.value + '%');
    previous.disabled = !renderer || current <= 1;
    next.disabled = !renderer || current >= total;
    page.disabled = !renderer;
    page.value = current;
    page.max = total || 2000;
    field('total').textContent = total ? '/ ' + total : '';
    field('current').hidden = !current || pdf && !renderer;
    let skipped = false;
    try {
      skipped = exceptions().has(current);
      note.hidden = true;
      except.disabled = false;
    } catch (error) {
      note.textContent = error.message; note.hidden = false; except.disabled = true;
    }
    except.checked = skipped;
    preview.classList.toggle('single-scan', skipped);
  }

  async function showPdf() {
    if (!pdf || !book || controller || !split.checked) return;
    const { signal } = controller = new AbortController();
    const loading = field('loading');
    loading.hidden = false;
    loading.textContent = translateUI('Loading the original page…');
    try {
      const { openPdf } = await import('./pdf.js');
      if (signal.aborted) return;
      const reader = await openPdf({
        host, url: '/api/books/' + encodeURIComponent(book.id) + '/file', position: 1, language: book.language, signal,
        hooks: {
          bindWords() {},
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
    if (except.checked || root.disabled) return;
    const surface = pdf ? $('.pdf-sheet', host) : sample;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    if (rect.width) divider.value = Math.round(100 * (event.clientX - rect.left) / rect.width);
    update();
  }
  // A vertical swipe should only scroll the dialog. Tap or drag horizontally to set the fold.
  preview.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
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
    book = undefined; total = undefined;
    image.removeAttribute('src'); sample.replaceChildren();
  }
  function reset(layout, source) {
    close();
    book = source; current = pdf ? 1 : 0;
    split.checked = Boolean(layout?.divider);
    divider.value = layout?.divider || 50;
    rtl.checked = Boolean(layout?.rtl);
    numbers.checked = Boolean(layout?.removePageNumbers);
    single.value = formatPageRanges(layout?.single || []);
    update(); void showPdf();
  }
  reset();
  function showImage(number, url) {
    current = number;
    if (url && url !== image.getAttribute('src')) { image.src = url; sample.replaceChildren(image); }
    if (!url && image.parentNode) { image.removeAttribute('src'); sample.replaceChildren(); }
    update();
  }
  return { value, reset, close, showImage };
}
