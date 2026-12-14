import { $, api, message, toast } from './ui.js';
import { accountHeaders } from './auth.js';
import { translateUI } from './i18n.js';
import { parseLanguage } from './languages.js';
import { ocrLayout } from './ocr-layout.js';
import { imageWindows } from './image-windows.js';
import { imageLayout, windowPixels } from '../shared/ocr-layout.js';
import { ocrLanguageName, ocrLanguageOptions } from './pdf-ocr.js';
import { ocrLanguage, preferredOCRLanguages } from '../shared/ocr-languages.js';
import { maxPdfBoxImageBytes, maxPdfBoxPixels, maxPdfBoxSide } from '../shared/pdf-regions.js';

const supportedImage = file => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  || (!file.type && /\.(?:jpe?g|png|webp)$/iu.test(file.name));

// Normalize orientation, remove camera metadata and keep the OCR upload within
// the same limits as an image selected in the PDF editor.
async function preparePage(file, bounds) {
  if (!supportedImage(file)) throw new Error('Choose a JPEG, PNG or WebP image.');
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error('Could not open this image. Try another file.');
  const canvas = document.createElement('canvas');
  try {
    const [x, y, width, height] = windowPixels(bounds, bitmap.width, bitmap.height);
    const scale = Math.min(1, maxPdfBoxSide / Math.max(width, height), Math.sqrt(maxPdfBoxPixels / (width * height)));
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, x, y, width, height, 0, 0, canvas.width, canvas.height);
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

export function imageBook(form, readingLanguages, metadata = {}) {
  const language = $('#image-language'), picker = $('#image-file'), folder = $('#image-folder'), order = $('#image-pages');
  const preview = $('#image-preview'), editor = $('#image-text'), download = $('#image-download');
  const heading = $('#image-chapter-title'), pause = $('#image-pause'), progress = $('#image-progress');
  const layout = ocrLayout($('#image-layout'));
  const windows = imageWindows(render);
  const prev = $('#image-prev'), next = $('#image-next');
  const chapters = [];
  const numbered = $('#image-numbered'), background = $('#image-background');
  const drafts = '/api/imports/image-drafts';
  const saved = $('#image-saved-list'), importAll = $('#image-import-all'), reviewFirst = $('#image-review-first');
  let draftId, uploading = false, savedIds = [], savedRequest, savedTimer, started = false;
  background.addEventListener('change', () => { $('#image-background-help').hidden = !background.checked; });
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
    $('#image-layout').disabled = language.disabled = busy;
    $('#image-background-options').hidden = Boolean(started || draftId);
    $('#image-saved').hidden = Boolean(page || draftId || uploading || !savedIds.length);
    background.disabled = reviewFirst.disabled = busy;
    importAll.disabled = busy;
    for (const button of saved.querySelectorAll('button')) button.disabled = busy;
    numbered.disabled = uploading;
    $('#image-review').hidden = !page;
    order.disabled = busy;
    prev.disabled = busy || pages.indexOf(page) <= 0;
    next.disabled = busy || pages.indexOf(page) >= pages.length - 1;
    windows.update(page, pages, busy);
    $('#image-chapter-actions').hidden = !grouped || chapters.length < 2;
    $('#image-chapter-earlier').disabled = busy || !chapterIndex;
    $('#image-chapter-later').disabled = busy || chapterIndex >= chapters.length - 1;
    $('#image-earlier').disabled = busy || !(grouped ? pageIndex : chapterIndex);
    $('#image-later').disabled = busy || (grouped ? pageIndex >= chapter.pages.length - 1 : chapterIndex >= chapters.length - 1);
    $('#image-remove').disabled = busy;
    $('#image-rescan').disabled = busy || !language.value;
    $('#image-rescan').hidden = !started && !draftId;
    editor.closest('label').hidden = !started && !draftId;
    download.disabled = busy || !page || Boolean(pending);
    editor.readOnly = busy;
    if (editor.value !== (page?.text || '')) editor.value = page?.text || '';
    heading.readOnly = busy;
    heading.disabled = numbered.checked;
    heading.value = chapter ? chapterTitle(chapter, chapterIndex) : '';
    pageLabels();
    if (previewFile !== (page?.file || page?.url)) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewFile = page?.file || page?.url;
      previewUrl = page?.file && URL.createObjectURL(page.file);
      if (previewUrl || page?.url) preview.src = previewUrl || page.url;
      else preview.removeAttribute('src');
    }
    layout.showImage(pages.indexOf(page) + 1, preview.getAttribute('src'), page?.ocrWindow);
    message('#image-error', page?.error);
    $('#image-batch').hidden = !pending && !uploading;
    pause.hidden = uploading;
    const configuring = pending && !started && !draftId;
    pause.textContent = busy ? 'Pause' : configuring ? 'Start OCR' :
      pages.some(item => item.pending && item.scannedWindow !== undefined) ? 'Scan changed pages' : 'Resume';
    progress.max = pages.length || 1;
    progress.value = pages.length - pending;
    const errors = pages.filter(item => !item.pending && (!item.text.trim() || item.error)).length;
    const summary = [translateUI('Chapters') + ' ' + chapters.length, translateUI('Pages') + ' ' + pages.length];
    if (pending && !configuring) summary.unshift(translateUI('Paused') + ' ' + progress.value + ' / ' + progress.max);
    if (errors) summary.push(translateUI('Needs review') + ' ' + errors);
    message('#image-status', busy ? (language.options.length ? 'Scanning page…' : 'Loading OCR languages…') :
      page ? summary.join(' · ') : '');
  }

  function stopListing() {
    clearTimeout(savedTimer);
    savedRequest?.abort();
    savedRequest = null;
  }
  async function refreshSaved() {
    stopListing();
    const request = savedRequest = new AbortController();
    try {
      const { scans, pending } = await api(drafts, { signal: request.signal, process: false });
      if (request.signal.aborted || current() || uploading || draftId) return;
      listSaved(scans);
      $('#image-saved').hidden = !scans.length;
      if (pending) savedTimer = setTimeout(refreshSaved, 2000);
    } catch (error) {
      if (!request.signal.aborted) message('#image-error', error.message);
    }
  }
  function listSaved(scans) {
    savedIds = scans.map(scan => scan.id);
    saved.replaceChildren(...scans.map(scan => {
      const row = document.createElement('div'), title = document.createElement('span'), button = document.createElement('button');
      row.className = 'button-row';
      title.dataset.userContent = '';
      title.textContent = scan.title + ' · ' + scan.total + ' ' + translateUI('Pages');
      button.type = 'button'; button.className = 'button quiet small'; button.textContent = translateUI('Review scan');
      button.addEventListener('click', () => void show(true, scan.id));
      row.append(title, button);
      if (scan.error) {
        const note = document.createElement('p');
        note.className = 'form-error'; note.textContent = scan.error;
        row.append(note);
      }
      return row;
    }));
  }
  importAll.addEventListener('click', async () => {
    if (controller || !savedIds.length || current()) return;
    stopListing();
    const job = controller = new AbortController();
    render();
    message('#image-status', 'Importing EPUB…');
    try {
      await api(drafts + '/import', { method: 'POST', body: { ids: savedIds }, signal: job.signal, process: false });
      if (controller !== job) return;
      controller = null;
      $('#book-dialog').close();
      toast(translateUI('EPUB import queued. Follow progress in Process queue.'));
    } catch (error) {
      if (controller !== job) return;
      controller = null; render(); message('#image-error', error.message);
    }
  });

  async function show(active, reviewId) {
    $('#image-book').hidden = download.hidden = !active;
    stopListing();
    if (!active) {
      controller?.abort();
      if (!current()) { controller = null; uploading = false; }
      return;
    }
    if (controller || current()) return;
    if (!reviewId) {
      void refreshSaved();
      if (language.options.length) return;
    }
    const job = controller = new AbortController();
    render();
    try {
      if (reviewId) {
        const path = drafts + '/' + encodeURIComponent(reviewId);
        message('#image-status', 'Loading scan…');
        const data = await api(path, { signal: job.signal, process: false });
        job.signal.throwIfAborted();
        draftId = reviewId;
        form.elements.title.value = data.title;
        for (const [key, value] of Object.entries(data.fields)) form.elements[key].value = value;
        metadata.restore?.(data.importFields || {});
        form.elements.seriesIndex.disabled = !form.elements.series.value.trim();
        form.elements.categoryId.dispatchEvent(new Event('change'));
        numbered.checked = data.numbered;
        layout.reset(data.layout, data);
        let index = 0;
        for (const chapter of data.chapters) {
          chapters.push({ title: chapter.title, pages: chapter.names.map(name => ({
            name, language: ocrLanguage(data.language), url: path + '/pages/' + index,
            ocrWindow: data.windows?.[index] || null, scannedWindow: data.windows?.[index] || null, text: data.texts[index++],
          })) });
        }
        // Reviewing a saved result should also work when the provider is down.
        language.replaceChildren(new Option(ocrLanguageName(data.language), data.language));
        controller = null; render();
        void api('/api/imports/image-ocr', { process: false }).then(({ languages }) => {
          if (draftId === reviewId) for (const option of ocrLanguageOptions(languages, readingLanguages()))
            if (option.value !== data.language) language.add(option);
        }).catch(() => {});
        return;
      }
      const { languages } = await api('/api/imports/image-ocr', { signal: job.signal, process: false });
      job.signal.throwIfAborted();
      if (!languages.length) throw new Error('No OCR languages installed.');
      const bookLanguage = [parseLanguage(form.elements.language.value)].filter(Boolean);
      const reading = readingLanguages();
      const preferred = preferredOCRLanguages(languages, [...bookLanguage, ...(reading || [])]);
      language.replaceChildren(...ocrLanguageOptions(languages, reading, bookLanguage));
      if (preferred.length) language.value = preferred[0];
    } catch (error) {
      if (!job.signal.aborted) { controller = null; render(); message('#image-error', error.message); }
      return;
    }
    controller = null; render();
  }

  async function queue(selection) {
    const job = controller = new AbortController();
    const options = { method: 'POST', signal: job.signal, process: false };
    const pages = selection.chapters.flatMap(chapter => chapter.pages);
    const fields = {};
    for (const key of ['author', 'series', 'seriesIndex', 'categoryId', 'language']) fields[key] = form.elements[key].value;
    const body = {
      title: form.elements.title.value.trim(), language: language.value, numbered: numbered.checked, fields,
      chapters: selection.chapters.map(chapter => ({ title: chapter.title, names: chapter.pages.map(page => page.name) })),
    };
    let path;
    uploading = true; render();
    progress.max = pages.length;
    message('#image-status', 'Uploading pages…');
    try {
      body.layout = layout.value(pages.length);
      if (pages.some(page => page.ocrWindow)) body.windows = pages.map(page => page.ocrWindow || null);
      if (layout.chapterBreaks()) body.chapterBreaks = true;
      body.autoImport = !reviewFirst.checked;
      if (body.autoImport) {
        const code = parseLanguage(fields.language);
        if (fields.language.trim() && !code) throw new Error('Choose a language or enter a valid language code.');
        fields.language = code || '';
        body.importFields = metadata.options?.() || {};
      }
      const { id } = await api(drafts, { ...options, body });
      path = drafts + '/' + encodeURIComponent(id);
      for (const [i, page] of pages.entries()) {
        job.signal.throwIfAborted();
        message('#image-status', translateUI('Uploading pages…') + ' ' + (i + 1) + ' / ' + pages.length);
        const data = new FormData();
        data.set('image', await preparePage(page.file), 'page.jpg');
        await api(path + '/pages/' + i, { ...options, body: data });
        progress.value = i + 1;
      }
      await api(path + '/start', options);
      if (controller !== job) return;
      controller = null; uploading = false;
      $('#book-dialog').close();
      toast(translateUI(body.autoImport ? 'Upload complete. The EPUB will appear in your library after OCR.' :
        'Upload complete. Review the scan in Process queue when OCR finishes.'));
    } catch (error) {
      // A lost response after /start must never delete accepted work.
      if (path) void api(path + '?incomplete=1', { method: 'DELETE', process: false, keepalive: true }).catch(() => {});
      if (controller !== job) return;
      controller = null; uploading = false; render();
      if (!job.signal.aborted) message('#image-error', error.message);
    }
  }

  async function scan(batch) {
    if (controller || !batch.length || !language.value) return;
    if (batch.some(page => page.text.trim()) &&
        !window.confirm(translateUI(batch.length > 1 ? 'Replace text on the pages being rescanned?' : 'Replace this page’s text with a new scan?'))) return;
    let settings;
    try { settings = layout.value(); }
    catch (error) { render(); message('#image-error', error.message); return; }
    const pages = allPages();
    const job = controller = new AbortController(), code = language.value;
    const first = current();
    let failed;
    started = true;
    render();
    for (const page of batch) {
      if (job.signal.aborted) break;
      if (page.pending) message('#image-status', translateUI('Scanning page…') + ' ' +
        (progress.value + 1) + ' / ' + progress.max + ' · ' + page.name);
      try {
        // Keep the original File handles for review, only decoding and
        // uploading one normalized page at a time, even for a large book.
        let image;
        if (page.url) {
          const response = await fetch(page.url, { headers: accountHeaders(), signal: job.signal });
          if (!response.ok) throw new Error('Could not load the scanned page.');
          image = await response.blob();
          if (page.ocrWindow) image = await preparePage(image, page.ocrWindow);
        } else image = await preparePage(page.file, page.ocrWindow);
        job.signal.throwIfAborted();
        const body = new FormData();
        body.set('language', code);
        if (layout.chapterBreaks()) body.set('chapterBreaks', '1');
        const options = imageLayout(settings, pages.indexOf(page) + 1);
        if (options) body.set('layout', JSON.stringify(options));
        body.set('image', image, 'page.jpg');
        const { text } = await api('/api/imports/image-ocr', { method: 'POST', body, signal: job.signal });
        job.signal.throwIfAborted();
        if (!text?.trim()) throw new Error('No text found. Try a clearer image or enter the text below.');
        page.text = text;
        page.error = '';
        page.scannedWindow = page.ocrWindow || null;
      } catch (error) {
        if (job.signal.aborted) break;
        page.error = error.message;
        failed ??= page;
        // An unsuccessful crop must not silently export the old page text.
        if (page.pending && page.text.trim()) break;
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
    const configure = windows.configuring || (!started && !draftId && chapters.length > 0);
    if (!configure && background.checked && !chapters.length && !draftId) return void queue(selection);
    const added = selection.chapters.flatMap(chapter => chapter.pages);
    windows.add(added);
    chapterIndex = chapters.length;
    pageIndex = 0;
    chapters.push(...selection.chapters);
    if (configure) render();
    else void scan(added);
  });
  pause.addEventListener('click', () => {
    if (controller) controller.abort();
    else if (background.checked && !draftId && !started) void queue({ chapters });
    else void scan(allPages().filter(page => page.pending));
  });
  editor.addEventListener('input', () => {
    const page = current();
    const changed = page.pending || page.error || Boolean(page.text.trim()) !== Boolean(editor.value.trim());
    page.text = editor.value;
    page.error = '';
    if (page.text.trim() && page.pending) {
      page.pending = false;
      page.scannedWindow = page.ocrWindow || null;
      page.language = ocrLanguage(language.value);
    }
    message('#image-error');
    if (changed) render();
  });
  order.addEventListener('change', () => { selectPage(allPages()[order.selectedIndex]); render(); });
  prev.addEventListener('click', () => { selectPage(allPages()[order.selectedIndex - 1]); render(); });
  next.addEventListener('click', () => { selectPage(allPages()[order.selectedIndex + 1]); render(); });
  heading.addEventListener('input', () => {
    const chapter = currentChapter(), start = order.selectedIndex - pageIndex;
    chapter.title = heading.value;
    chapter.pages.forEach((page, i) => {
      order.options[start + i].text = pageLabel(page, chapter.title, start + i);
    });
  });
  numbered.addEventListener('change', render);
  $('#image-rescan').addEventListener('click', () => void scan([current()]));
  $('#image-remove').addEventListener('click', () => {
    const { pages } = currentChapter();
    pages.splice(pageIndex, 1);
    if (!pages.length) {
      chapters.splice(chapterIndex, 1);
      chapterIndex = Math.max(0, Math.min(chapterIndex, chapters.length - 1));
    }
    pageIndex = Math.max(0, Math.min(pageIndex, pages.length - 1));
    if (!chapters.length) { windows.reset(); started = false; }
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
    const book = { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), updatedAt: Date.now(), title, author, language,
      chapterBreaks: layout.chapterBreaks() };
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
    stopListing();
    windows.dispose(); started = false;
    draftId = null; uploading = false;
    controller?.abort(); controller = null; chapters.length = 0; chapterIndex = pageIndex = 0;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = previewFile = null; layout.close();
    preview.removeAttribute('src');
  }
  function reset() {
    dispose();
    listSaved([]); layout.reset(); windows.reset();
    background.checked = reviewFirst.checked = false; $('#image-background-help').hidden = true;
    language.replaceChildren(); picker.value = folder.value = ''; numbered.checked = false; void show(false); render();
  }
  return { show, reset, dispose, epub, get draftId() { return draftId; } };
}
