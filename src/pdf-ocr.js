import { $, api, element, message, toast } from './ui.js';
import { ocrLanguage, selectedOCRLanguages, preferredOCRLanguages } from '../shared/ocr-languages.js';
import { defaults } from './settings.js';
import { androidApp } from './platform.js';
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

export function pdfOCR({ changed, readingLanguages = () => defaults.readingLanguages }) {
  const dialog = $('#ocr-dialog'), form = $('#ocr-form'), languages = $('#ocr-languages'), submit = $('#ocr-submit');
  const layout = ocrLayout($('#ocr-layout'), { pdf: true });
  let book, epoch = 0, poll, loaded = false, current;
  const active = (job) => ['queued', 'running', 'importing'].includes(job?.state);
  function render(job) {
    current = job;
    $('#ocr-layout').disabled = !book || active(job);
    submit.disabled = !loaded || active(job);
    $('#ocr-result').hidden = job?.state !== 'ready';
    if (job?.state === 'ready') $('#ocr-result').href = `#read/${encodeURIComponent(job.book.id)}`;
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
      if (initial) {
        book = { ...book, contentRevision: result.revision ?? book.contentRevision ?? '' };
        layout.reset(result.job?.layout, book, result.job);
        const bookLanguages = [book.language, ...(book.languages || [])];
        const preferred = new Set(preferredOCRLanguages(result.languages, bookLanguages));
        const choices = ocrLanguageOptions(result.languages, readingLanguages(), bookLanguages);
        for (const option of choices) option.selected = preferred.has(option.value);
        languages.replaceChildren(...choices);
        if (!languages.selectedOptions.length && choices.length) choices[0].selected = true;
        loaded = result.available && choices.length > 0;
      }
      message('#ocr-error', result.error || (!loaded ? 'No OCR languages installed.' : '')); const before = current?.state; render(result.job);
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
    if (active(current) || $('#ocr-layout').disabled || (!rotationOnly && (!loaded || !form.reportValidity()))) return;
    const version = epoch, turns = layout.turns();
    if (rotationOnly && !turns) return;
    submit.disabled = true; message('#ocr-error');
    try {
      const body = { turns, sourceRevision: book.contentRevision, mode: rotationOnly ? 'rotate' : form.elements.mode.value };
      if (!rotationOnly) Object.assign(body, { languages: [...languages.selectedOptions].map(option => option.value),
        rotate: !turns && form.elements.rotate.checked, layout: layout.value(), detectHeaders: layout.detectHeaders() });
      $('#ocr-layout').disabled = true;
      const job = await api(`/api/books/${encodeURIComponent(book.id)}/ocr`, { method: 'POST', body });
      if (version !== epoch) return;
      render(job);
      if (active(job) || job.state === 'ready') {
        dialog.close(); toast(job.state === 'ready' ? 'PDF updated' : rotationOnly ? 'PDF rotation queued.' : 'PDF queued for OCR. Follow its progress in Process queue.');
      } else void load(version);
    } catch (error) { if (version === epoch) { message('#ocr-error', error.message); render(current); } }
  }
  const stop = () => { epoch++; clearTimeout(poll); layout.close(); };
  dialog.addEventListener('close', stop);
  $('#ocr-result').addEventListener('click', () => dialog.close());
  return { dispose() { stop(); dialog.removeEventListener('close', stop); }, show(value) { layout.reset(); book = value; epoch++; clearTimeout(poll); current = null; loaded = false;
    $('#ocr-book-title').textContent = `Scan ${book.title}`; languages.replaceChildren(); form.elements.rotate.checked = true; form.elements.mode.value = 'redo';
    message('#ocr-error'); render(null); $('#ocr-layout').disabled = true; dialog.showModal(); void load(epoch, true); } };
}
