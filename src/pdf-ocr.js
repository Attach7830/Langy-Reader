import { $, api, element, message, toast } from './ui.js';
import { ocrLanguage, selectedOCRLanguages, preferredOCRLanguages } from '../shared/ocr-languages.js';
import { defaults } from './settings.js';
import { androidApp } from './platform.js';
import { dialogTabs } from './dialog-tabs.js';
import { ocrLayout } from './ocr-layout.js';
import { interfaceLanguage } from './i18n.js';

export function ocrLanguageName(code) {
  if (code === 'chi_sim') return 'Mandarin · simplified';
  if (code === 'chi_tra') return 'Mandarin · traditional';
  if (code === 'chi_sim_vert') return 'Mandarin · simplified, vertical text';
  if (code === 'chi_tra_vert') return 'Mandarin · traditional, vertical text';
  try { return new Intl.DisplayNames(interfaceLanguage(), { type: 'language' }).of(ocrLanguage(code) || code.replace('_', '-')); } catch { return code; }
}
// Put the current book and the reader’s usual languages first. A one-off
// scan can use any other model actually installed on this OCR service.
export function ocrLanguageOptions(available, reading, bookLanguages = []) {
  const priority = selectedOCRLanguages(available, [...bookLanguages, ...(reading || defaults.readingLanguages)]);
  const names = new Map(available.map(code => [code, ocrLanguageName(code)]));
  const alphabetical = [...names.keys()].sort((a, b) => names.get(a).localeCompare(names.get(b), interfaceLanguage()));
  return [...new Set([...priority, ...alphabetical])].map(code => new Option(`${names.get(code)} (${code})`, code));
}

export function pdfOCR({ changed, review, editEpub, readingLanguages = () => defaults.readingLanguages }) {
  const dialog = $('#ocr-dialog'), form = $('#ocr-form'), languages = $('#ocr-languages'), submit = $('#ocr-submit');
  const layout = ocrLayout($('#ocr-layout'), { pdf: true });
  let book, epoch = 0, poll, loaded = false, current, available = false, languageError;
  $('#ocr-tab-cleanup').hidden = !review;
  const tabs = dialogTabs(dialog, tab => {
    submit.hidden = tab === 'cleanup';
    if (tab === 'layout') void layout.showPdf();
  });
  const reviewController = new dialog.ownerDocument.defaultView.AbortController();
  const epubTools = $('#ocr-epub-tools');
  epubTools.addEventListener('click', () => {
    if (epubTools.hidden || !editEpub || active(current)) return;
    dialog.close();
    editEpub(book);
  }, { signal: reviewController.signal });
  for (const [selector, ai] of [['#ocr-review', false], ['#ocr-cleanup', true]]) {
    $(selector).addEventListener('click', () => {
      dialog.close();
      review?.(book, ai);
    }, { signal: reviewController.signal });
  }
  const reflow = $('#ocr-reflow');
  reflow.addEventListener('click', () => {
    form.elements.mode.value = 'reflow';
    updateMode();
    message('#ocr-error');
    form.elements.mode.focus();
  }, { signal: reviewController.signal });
  const reuse = () => form.elements.mode.value === 'reflow';
  function updateMode() {
    const existing = reuse();
    for (const field of form.querySelectorAll('[data-new-ocr]')) field.hidden = existing;
    reflow.hidden = existing;
    reflow.disabled = form.elements.mode.disabled;
    languages.disabled = existing;
    $('#ocr-reuse-note').hidden = !existing;
    submit.textContent = existing ? 'Rebuild EPUB' : 'Update PDF';
    submit.disabled = !available || (!existing && !loaded) || active(current);
    layout.update();
  }
  form.elements.mode.addEventListener('change', () => {
    updateMode();
    message('#ocr-error', reuse() ? '' : languageError);
  });
  const active = (job) => ['queued', 'running', 'importing'].includes(job?.state);
  function render(job) {
    current = job;
    epubTools.hidden = !editEpub || !(book.ocrComplete || book.epubRevision) || active(job);
    form.elements.mode.disabled = $('#ocr-layout').disabled = !available || active(job);
    updateMode();
    $('#ocr-result').hidden = job?.state !== 'ready';
    if (job?.state === 'ready') $('#ocr-result').href = `#read/${encodeURIComponent(job.book.id)}`;
    if (job?.mode === 'reflow') {
      if (job.state === 'ready') $('#ocr-result').href += '/epub';
      message('#ocr-progress', job.error || (job.state === 'ready' ? 'EPUB rebuilt from existing PDF text.' : active(job) ? 'Rebuilding EPUB…' : ''));
      return;
    }
    if (job?.mode === 'rotate') {
      message('#ocr-progress', job.error || (job.state === 'ready' ? 'PDF rotation saved.' : active(job) ? 'Rotating PDF…' : ''));
      return;
    }
    const recognized = job?.recognizedCharacters == null ? '' : ` · ${job.recognizedCharacters.toLocaleString()} new characters recognized`;
    const scanned = job?.scannedPages == null ? '' : ` · ${job.scannedPages.toLocaleString()} pages scanned`;
    const skipped = job?.skippedPages > 0 ? ` · ${job.skippedPages.toLocaleString()} pages retained without scanning` : '';
    message('#ocr-progress', job?.state === 'ready' ? `${job.inPlace ? 'PDF updated in this book' : 'Previous searchable copy available'}${job.pages ? ` · ${job.textPages}/${job.pages} pages have text` : ''}${recognized}${scanned}${skipped}.${androidApp() ? ' Save the book offline again to update any downloaded copy.' : ''}`
      : ({ queued: job?.notice || 'PDF queued for local OCR…', running: 'Scanning PDF pages. You can close this dialog; processing continues on your server.', importing: 'Updating this book’s PDF…', error: job?.error })[job?.state]);
  }
  async function load(version, initial = false) {
    if (version !== epoch) return;
    clearTimeout(poll);
    try {
      const result = await api(`/api/books/${encodeURIComponent(book.id)}/ocr`);
      if (version !== epoch) return;
      if (result.epubRevision !== undefined) book = { ...book, epubRevision: result.epubRevision };
      // A scan may finish before the library card refreshes. Prefer the
      // completed in-place job when deciding whether to reuse its text.
      const completed = result.job?.state === 'ready' && result.job.inPlace && result.job.book?.ocrComplete;
      if (completed) {
        book = { ...book, ocrComplete: true };
        if (initial || active(current)) form.elements.mode.value = 'reflow';
      }
      if (initial) {
        book = { ...book, contentRevision: result.revision ?? book.contentRevision ?? '' };
        layout.reset(result.job?.layout, book, result.job);
        const bookLanguages = [book.language, ...(book.languages || [])];
        const preferred = new Set(preferredOCRLanguages(result.languages, bookLanguages));
        const choices = ocrLanguageOptions(result.languages, readingLanguages(), bookLanguages);
        for (const option of choices) option.selected = preferred.has(option.value);
        languages.replaceChildren(...choices);
        if (!languages.selectedOptions.length && choices.length) choices[0].selected = true;
        available = result.available;
        loaded = available && choices.length > 0;
        if (result.job?.mode === 'reflow' || !loaded || ((book.ocrComplete || book.epubRevision) && !active(result.job))) form.elements.mode.value = 'reflow';
        else if (!completed && result.job?.mode === 'skip') form.elements.mode.value = 'skip';
      }
      languageError = result.error || (!loaded ? 'No OCR languages installed.' : '');
      message('#ocr-error', reuse() ? '' : languageError);
      const before = current?.state; render(result.job);
      if (result.job?.state === 'ready' && before !== 'ready') {
        if (!initial) {
          book = { ...book, contentRevision: result.revision };
          layout.reset(result.job.layout, book, result.job);
        }
        await changed();
      }
      if (active(result.job)) poll = setTimeout(() => { void load(version); }, 2000);
    } catch (error) { if (version === epoch) { message('#ocr-error', error.message); if (active(current)) poll = setTimeout(() => { void load(version); }, 5000); } }
  }
  form.addEventListener('submit', event => { event.preventDefault(); void queue(false); });
  layout.save.addEventListener('click', () => void queue(true));
  async function queue(rotationOnly) {
    if (submit.hidden || active(current) || $('#ocr-layout').disabled || (!rotationOnly && ((!reuse() && !loaded) || !form.reportValidity()))) return;
    const version = epoch, turns = layout.turns();
    if (rotationOnly && !turns) return;
    submit.disabled = true; message('#ocr-error');
    try {
      const body = { turns, sourceRevision: book.contentRevision, mode: rotationOnly ? 'rotate' : form.elements.mode.value };
      if (!rotationOnly) {
        Object.assign(body, { layout: layout.value(), headerMode: layout.headerMode(), sectionHeadings: layout.sectionHeadings() });
        if (layout.chapterBreaks()) body.chapterBreaks = true;
        if (!reuse()) Object.assign(body, { languages: [...languages.selectedOptions].map(option => option.value),
          rotate: !turns && form.elements.rotate.checked });
      }
      reflow.disabled = form.elements.mode.disabled = $('#ocr-layout').disabled = true;
      const job = await api(`/api/books/${encodeURIComponent(book.id)}/ocr`, { method: 'POST', body });
      if (version !== epoch) return;
      render(job);
      if (active(job) || job.state === 'ready') {
        dialog.close();
        toast(body.mode === 'reflow' ? 'EPUB formatting queued.' : job.state === 'ready' ? 'PDF updated'
          : rotationOnly ? 'PDF rotation queued.' : 'PDF queued for OCR. Follow its progress in Process queue.');
      } else void load(version);
    } catch (error) { if (version === epoch) { message('#ocr-error', error.message); render(current); } }
  }
  const stop = () => { epoch++; clearTimeout(poll); layout.close(); };
  dialog.addEventListener('close', stop);
  $('#ocr-result').addEventListener('click', () => dialog.close());
  return { dispose() { stop(); reviewController.abort(); dialog.removeEventListener('close', stop); }, show(value) { layout.reset(); book = value; epoch++; clearTimeout(poll); current = null; available = loaded = false;
    $('#ocr-book-title').textContent = book.title;
    tabs.select('scan');
    languages.replaceChildren(); form.elements.rotate.checked = true; form.elements.mode.value = book.ocrComplete || book.epubRevision ? 'reflow' : 'redo';
    message('#ocr-error'); render(null); $('#ocr-layout').disabled = true; dialog.showModal(); void load(epoch, true); } };
}
