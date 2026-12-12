import { $, api, message } from './ui.js';
import { parseLanguage } from './languages.js';
import { ocrLanguageName } from './pdf-ocr.js';
import { ocrLanguage, preferredOCRLanguages } from '../shared/ocr-languages.js';
import { maxPdfBoxImageBytes, maxPdfBoxPixels, maxPdfBoxSide } from '../shared/pdf-regions.js';

// Normalize orientation, remove camera metadata and keep the OCR upload within
// the same limits as an image selected in the PDF editor.
async function preparePage(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a JPEG, PNG or WebP image.');
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error('Could not open this image. Try another file.');
  const canvas = document.createElement('canvas');
  try {
    const { width, height } = bitmap;
    const scale = Math.min(1, maxPdfBoxSide / Math.max(width, height), Math.sqrt(maxPdfBoxPixels / (width * height)));
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.93, .82, .7, .55]) {
      const image = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (image && image.size < maxPdfBoxImageBytes) return image;
    }
    throw new Error('The page image is too large. Try a smaller image.');
  } finally { bitmap.close(); canvas.width = canvas.height = 0; }
}

export function imageBook(form, readingLanguages) {
  const language = $('#image-language'), picker = $('#image-file'), order = $('#image-pages');
  const preview = $('#image-preview'), editor = $('#image-text'), download = $('#image-download');
  const pages = [];
  let index = 0, controller, previewUrl;
  const current = () => pages[index];

  function render() {
    const page = current(), busy = Boolean(controller);
    picker.disabled = busy || !language.value;
    language.disabled = busy;
    $('#image-review').hidden = !page;
    order.disabled = busy;
    $('#image-earlier').disabled = busy || !index;
    $('#image-later').disabled = busy || index >= pages.length - 1;
    $('#image-remove').disabled = busy;
    $('#image-rescan').disabled = busy || !language.value;
    download.disabled = busy || !page;
    editor.readOnly = busy;
    editor.value = page?.text || '';
    order.replaceChildren(...pages.map(({ name }, i) => new Option(`${i + 1} / ${pages.length} · ${name}`, String(i))));
    order.selectedIndex = index;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = page && URL.createObjectURL(page.image);
    if (previewUrl) preview.src = previewUrl;
    else preview.removeAttribute('src');
    message('#image-error', page?.error);
    message('#image-status', busy ? (language.options.length ? 'Scanning page…' : 'Loading OCR languages…') : '');
  }

  async function show(active) {
    $('#image-book').hidden = download.hidden = !active;
    if (!active || language.options.length || controller) return;
    const job = controller = new AbortController();
    render();
    try {
      const { languages } = await api('/api/imports/image-ocr', { signal: job.signal });
      job.signal.throwIfAborted();
      if (!languages.length) throw new Error('No OCR languages installed.');
      const preferred = preferredOCRLanguages(languages, [parseLanguage(form.elements.language.value), ...(readingLanguages() || [])].filter(Boolean));
      language.replaceChildren(...languages.map((code) => new Option(`${ocrLanguageName(code)} (${code})`, code)));
      if (preferred.length) language.value = preferred[0];
    } catch (error) {
      if (!job.signal.aborted) { controller = null; render(); message('#image-error', error.message); }
      return;
    }
    controller = null; render();
  }

  async function scan(file) {
    if (controller || !language.value) return;
    const job = controller = new AbortController();
    const code = language.value;
    let page;
    render();
    try {
      if (file) {
        const image = await preparePage(file);
        job.signal.throwIfAborted();
        page = { image, name: file.name, text: '', language: ocrLanguage(code) };
        index = pages.push(page) - 1;
        if (!form.elements.title.value.trim()) form.elements.title.value = file.name.replace(/\.[^.]+$/u, '').slice(0, 250);
        render();
      } else page = current();
      const body = new FormData();
      body.set('language', code);
      body.set('image', page.image, 'page.jpg');
      const { text } = await api('/api/imports/image-ocr', { method: 'POST', body, signal: job.signal });
      job.signal.throwIfAborted();
      if (!text?.trim()) throw new Error('No text found. Try a clearer image or enter the text below.');
      page.text = text; page.language = ocrLanguage(code); page.error = '';
    } catch (error) {
      if (job.signal.aborted) return;
      if (page) page.error = error.message;
      else { controller = null; render(); message('#image-error', error.message); return; }
    }
    controller = null; render();
  }

  picker.addEventListener('change', () => {
    const file = picker.files[0]; picker.value = '';
    if (file) void scan(file);
  });
  editor.addEventListener('input', () => { current().text = editor.value; current().error = ''; message('#image-error'); });
  order.addEventListener('change', () => { index = order.selectedIndex; render(); });
  $('#image-rescan').addEventListener('click', () => {
    if (!current().text.trim() || window.confirm('Replace this page’s text with a new scan?')) void scan();
  });
  $('#image-remove').addEventListener('click', () => {
    pages.splice(index, 1); index = Math.max(0, Math.min(index, pages.length - 1)); render();
  });
  function move(offset) {
    const [page] = pages.splice(index, 1);
    index += offset; pages.splice(index, 0, page); render();
  }
  $('#image-earlier').addEventListener('click', () => move(-1));
  $('#image-later').addEventListener('click', () => move(1));

  async function epub() {
    if (controller) throw new Error('Wait for OCR to finish.');
    if (!pages.length) throw new Error('Add a page image first.');
    const empty = pages.findIndex((page) => !page.text.trim());
    if (empty !== -1) {
      index = empty; render(); editor.focus();
      throw new Error(`Page ${index + 1} has no text. Scan it again, enter text or remove it.`);
    }
    const fields = form.elements, title = fields.title.value.trim(), author = fields.author.value.trim();
    if (!title) throw new Error('Enter a title for the EPUB.');
    const language = fields.language.value.trim() ? parseLanguage(fields.language.value) : pages[0].language;
    if (!language) throw new Error('Choose a language or enter a valid language code.');
    const book = { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), updatedAt: Date.now(), title, author, language };
    const ordered = pages.map(({ text }, i) => ({ number: i + 1, text }));
    const { pdfEpub } = await import('./pdf-epub.js');
    const buffer = await pdfEpub(book, { pages: ordered });
    return new File([buffer], title.replace(/[\\/:*?"<>|]/gu, '_') + '.epub', { type: 'application/epub+zip' });
  }
  download.addEventListener('click', async () => {
    try {
      const file = await epub(), link = document.createElement('a');
      link.href = URL.createObjectURL(file); link.download = file.name; link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (error) { message('#image-error', error.message); }
  });
  function dispose() {
    controller?.abort(); controller = null; pages.length = 0; index = 0;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
  function reset() {
    dispose();
    language.replaceChildren(); picker.value = ''; void show(false); render();
  }
  return { show, reset, dispose, epub };
}
