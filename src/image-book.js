import { $, api, message } from './ui.js';
import { translateUI } from './i18n.js';
import { parseLanguage } from './languages.js';
import { ocrLanguageName } from './pdf-ocr.js';
import { ocrLanguage, preferredOCRLanguages } from '../shared/ocr-languages.js';
import { maxPdfBoxImageBytes, maxPdfBoxPixels, maxPdfBoxSide } from '../shared/pdf-regions.js';

const supportedImage = file => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  || (!file.type && /\.(?:jpe?g|png|webp)$/iu.test(file.name));

// Normalize orientation, remove camera metadata and keep the OCR upload within
// the same limits as an image selected in the PDF editor.
async function preparePage(file) {
  if (!supportedImage(file)) throw new Error('Choose a JPEG, PNG or WebP image.');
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

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const compare = (a, b) => natural.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
const stem = name => name.replace(/\.[^.]+$/u, '').trim() || name;

// Each selection gets its own chapter identities. Two chapters with the same
// edited title must remain independent, even when they have identical filenames.
function collectImages(files) {
  const folders = new Map(), chapters = [];
  let title;
  for (const file of files) {
    const path = (file.webkitRelativePath || file.name).split('/');
    if (path.some(name => name.startsWith('.') || name === '__MACOSX') || !supportedImage(file)) continue;
    title ??= path.length > 1 ? path[0] : stem(file.name);
    const folder = path.length > 2 ? path[1] : null;
    let chapter = folder && folders.get(folder);
    if (!chapter) {
      chapter = { title: (folder || stem(file.name)).slice(0, 250), key: folder || file.name, pages: [] };
      if (folder) folders.set(folder, chapter);
      chapters.push(chapter);
    }
    chapter.pages.push({ file, name: folder ? path.slice(2).join('/') : file.name, text: '', pending: true });
  }
  chapters.sort((a, b) => compare(a.key, b.key));
  for (const chapter of chapters) chapter.pages.sort((a, b) => compare(a.name, b.name));
  return { title, chapters };
}

export function imageBook(form, readingLanguages) {
  const language = $('#image-language'), picker = $('#image-file'), folder = $('#image-folder'), order = $('#image-pages');
  const preview = $('#image-preview'), editor = $('#image-text'), download = $('#image-download');
  const heading = $('#image-chapter-title'), pause = $('#image-pause'), progress = $('#image-progress');
  const chapters = [];
  const numbered = $('#image-numbered');
  const chapterTitle = (chapter, i) => numbered.checked ? String(i + 1) : chapter.title;
  let chapterIndex = 0, pageIndex = 0, controller, previewUrl, previewFile;
  const currentChapter = () => chapters[chapterIndex];
  const current = () => currentChapter()?.pages[pageIndex];
  const allPages = () => chapters.flatMap(chapter => chapter.pages);
  $('#image-folder-field').hidden = !('webkitdirectory' in folder);

  function selectPage(page) {
    chapterIndex = chapters.findIndex(chapter => chapter.pages.includes(page));
    pageIndex = currentChapter().pages.indexOf(page);
  }
  function pageLabel(page, title, i) {
    const warning = page.pending ? '… ' : !page.text.trim() || page.error ? '⚠ ' : '';
    const label = title === stem(page.name) ? page.name : title + ' / ' + page.name;
    return warning + (i + 1) + ' · ' + label;
  }
  function pageLabels() {
    const options = [];
    for (const [i, chapter] of chapters.entries()) {
      const title = chapterTitle(chapter, i);
      for (const page of chapter.pages) {
        options.push(new Option(pageLabel(page, title, options.length), String(options.length)));
      }
    }
    order.replaceChildren(...options);
    order.selectedIndex = allPages().indexOf(current());
  }

  function render() {
    const chapter = currentChapter(), page = current(), busy = Boolean(controller);
    const pages = allPages(), pending = pages.filter(item => item.pending).length;
    const grouped = chapters.some(item => item.pages.length > 1);
    picker.disabled = folder.disabled = busy || !language.value;
    language.disabled = busy;
    $('#image-review').hidden = !page;
    order.disabled = busy;
    $('#image-chapter-actions').hidden = !grouped || chapters.length < 2;
    $('#image-chapter-earlier').disabled = busy || !chapterIndex;
    $('#image-chapter-later').disabled = busy || chapterIndex >= chapters.length - 1;
    $('#image-earlier').disabled = busy || !(grouped ? pageIndex : chapterIndex);
    $('#image-later').disabled = busy || (grouped ? pageIndex >= chapter.pages.length - 1 : chapterIndex >= chapters.length - 1);
    $('#image-remove').disabled = busy;
    $('#image-rescan').disabled = busy || !language.value;
    download.disabled = busy || !page || Boolean(pending);
    editor.readOnly = busy;
    if (editor.value !== (page?.text || '')) editor.value = page?.text || '';
    heading.readOnly = busy;
    heading.disabled = numbered.checked;
    heading.value = chapter ? chapterTitle(chapter, chapterIndex) : '';
    pageLabels();
    if (previewFile !== page?.file) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewFile = page?.file;
      previewUrl = previewFile && URL.createObjectURL(previewFile);
      if (previewUrl) preview.src = previewUrl;
      else preview.removeAttribute('src');
    }
    message('#image-error', page?.error);
    $('#image-batch').hidden = !pending;
    pause.textContent = busy ? 'Pause' : 'Resume';
    progress.max = pages.length || 1;
    progress.value = pages.length - pending;
    const errors = pages.filter(item => !item.pending && (!item.text.trim() || item.error)).length;
    const summary = [translateUI('Chapters') + ' ' + chapters.length, translateUI('Pages') + ' ' + pages.length];
    if (pending) summary.unshift(translateUI('Paused') + ' ' + progress.value + ' / ' + progress.max);
    if (errors) summary.push(translateUI('Needs review') + ' ' + errors);
    message('#image-status', busy ? (language.options.length ? 'Scanning page…' : 'Loading OCR languages…') :
      page ? summary.join(' · ') : '');
  }

  async function show(active) {
    $('#image-book').hidden = download.hidden = !active;
    if (!active && current()) controller?.abort();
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

  async function scan(batch) {
    if (controller || !batch.length || !language.value) return;
    const job = controller = new AbortController(), code = language.value;
    const first = current();
    let failed;
    render();
    for (const page of batch) {
      if (job.signal.aborted) break;
      if (page.pending) message('#image-status', translateUI('Scanning page…') + ' ' +
        (progress.value + 1) + ' / ' + progress.max + ' · ' + page.name);
      try {
        // Keep the original File handles for review, only decoding and
        // uploading one normalized page at a time, even for a large book.
        const image = await preparePage(page.file);
        job.signal.throwIfAborted();
        const body = new FormData();
        body.set('language', code);
        body.set('image', image, 'page.jpg');
        const { text } = await api('/api/imports/image-ocr', { method: 'POST', body, signal: job.signal });
        job.signal.throwIfAborted();
        if (!text?.trim()) throw new Error('No text found. Try a clearer image or enter the text below.');
        page.text = text;
        page.error = '';
      } catch (error) {
        if (job.signal.aborted) break;
        page.error = error.message;
        failed ??= page;
        // A busy or unreachable service affects the entire batch. Keep this
        // page pending so that Resume retries it before sending any more.
        if (page.pending && (error.offline || [401, 403, 409, 429, 502, 503, 504].includes(error.status))) {
          failed = page;
          break;
        }
      }
      page.language = ocrLanguage(code);
      page.pending = false;
      progress.value++;
    }
    if (controller !== job) return;
    controller = null;
    selectPage(failed || first);
    render();
  }

  for (const input of [picker, folder]) input.addEventListener('change', () => {
    if (controller || !language.value || !input.files.length) return;
    const selection = collectImages(input.files);
    input.value = '';
    if (!selection.chapters.length) return message('#image-error', 'No supported images found. Choose JPEG, PNG or WebP files.');
    if (!form.elements.title.value.trim()) form.elements.title.value = selection.title.slice(0, 250);
    chapterIndex = chapters.length;
    pageIndex = 0;
    chapters.push(...selection.chapters);
    void scan(selection.chapters.flatMap(chapter => chapter.pages));
  });
  pause.addEventListener('click', () => {
    if (controller) controller.abort();
    else void scan(allPages().filter(page => page.pending));
  });
  editor.addEventListener('input', () => {
    const page = current();
    const changed = page.pending || page.error || Boolean(page.text.trim()) !== Boolean(editor.value.trim());
    page.text = editor.value;
    page.error = '';
    if (page.text.trim() && page.pending) {
      page.pending = false;
      page.language = ocrLanguage(language.value);
    }
    message('#image-error');
    if (changed) render();
  });
  order.addEventListener('change', () => { selectPage(allPages()[order.selectedIndex]); render(); });
  heading.addEventListener('input', () => {
    const chapter = currentChapter(), start = order.selectedIndex - pageIndex;
    chapter.title = heading.value;
    chapter.pages.forEach((page, i) => {
      order.options[start + i].text = pageLabel(page, chapter.title, start + i);
    });
  });
  numbered.addEventListener('change', render);
  $('#image-rescan').addEventListener('click', () => {
    if (!current().text.trim() || window.confirm('Replace this page’s text with a new scan?')) void scan([current()]);
  });
  $('#image-remove').addEventListener('click', () => {
    const { pages } = currentChapter();
    pages.splice(pageIndex, 1);
    if (!pages.length) {
      chapters.splice(chapterIndex, 1);
      chapterIndex = Math.max(0, Math.min(chapterIndex, chapters.length - 1));
    }
    pageIndex = Math.max(0, Math.min(pageIndex, pages.length - 1));
    render();
  });
  function moveChapter(offset) {
    const [chapter] = chapters.splice(chapterIndex, 1);
    chapterIndex += offset;
    chapters.splice(chapterIndex, 0, chapter);
    render();
  }
  function movePage(offset) {
    if (!chapters.some(item => item.pages.length > 1)) return moveChapter(offset);
    const { pages } = currentChapter();
    const [page] = pages.splice(pageIndex, 1);
    pageIndex += offset;
    pages.splice(pageIndex, 0, page);
    render();
  }
  $('#image-earlier').addEventListener('click', () => movePage(-1));
  $('#image-later').addEventListener('click', () => movePage(1));
  $('#image-chapter-earlier').addEventListener('click', () => moveChapter(-1));
  $('#image-chapter-later').addEventListener('click', () => moveChapter(1));

  async function epub() {
    if (controller) throw new Error('Wait for OCR to finish.');
    const pages = allPages();
    if (!pages.length) throw new Error('Add a page image first.');
    if (pages.some(page => page.pending)) throw new Error(translateUI('Resume scanning before exporting the book.'));
    const empty = pages.findIndex((page) => !page.text.trim());
    if (empty !== -1) {
      selectPage(pages[empty]); render(); editor.focus();
      throw new Error(`Page ${empty + 1} has no text. Scan it again, enter text or remove it.`);
    }
    const fields = form.elements, title = fields.title.value.trim(), author = fields.author.value.trim();
    if (!title) throw new Error('Enter a title for the EPUB.');
    const language = fields.language.value.trim() ? parseLanguage(fields.language.value) : pages[0].language;
    if (!language) throw new Error('Choose a language or enter a valid language code.');
    const book = { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), updatedAt: Date.now(), title, author, language };
    const ordered = chapters.map((chapter, i) => {
      const title = chapterTitle(chapter, i).trim();
      if (!title) {
        chapterIndex = i; pageIndex = 0; render(); heading.focus();
        throw new Error(translateUI('Enter a chapter title.'));
      }
      const text = chapter.pages.map(page => page.text.trim()).join('\n\n');
      return { number: i + 1, title, text };
    });
    const { pdfEpub } = await import('./pdf-epub.js');
    const buffer = await pdfEpub(book, { pages: ordered, chapterHeadings: true });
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
    controller?.abort(); controller = null; chapters.length = 0; chapterIndex = pageIndex = 0;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = previewFile = null;
    preview.removeAttribute('src');
  }
  function reset() {
    dispose();
    language.replaceChildren(); picker.value = folder.value = ''; numbered.checked = false; void show(false); render();
  }
  return { show, reset, dispose, epub };
}
