import { importExtensions, fileExtension, convertsToEPUB, conversionLimit, importQueueLimit, pendingImportStates } from '../shared/import-formats.js';
import { detectFileMetadata } from './book-metadata-fields.js';
import { $, api, element, message } from './ui.js';

export function bookFileBatch(form, detect = detectFileMetadata) {
  const panel = $('#book-batch'), list = $('#book-batch-list'), submit = $('#book-submit');
  const progress = $('#book-batch-progress'), meter = $('progress', progress), stop = $('button', progress);
  const fields = form.querySelectorAll('.book-single-fields');
  let rows = [], stopped = false, disposed = false;

  function count() {
    const selected = rows.filter(row => row.check.checked).length;
    $('#book-batch-count').textContent = `Selected: ${selected} / ${rows.length}`;
    submit.disabled = !selected;
  }
  list.addEventListener('change', count);
  stop.addEventListener('click', () => { stopped = stop.disabled = true; });

  function reset() {
    stopped = true;
    rows = [];
    list.replaceChildren();
    if (panel.hidden) return;
    message('#book-batch-result');
    panel.hidden = true;
    for (const group of fields) group.hidden = group.disabled = false;
    $('#book-language-note').hidden = false;
    submit.disabled = false;
    submit.textContent = 'Import book';
  }

  function stage(files, maxUpload) {
    panel.hidden = false;
    for (const group of fields) group.hidden = group.disabled = true;
    $('#book-language-note').hidden = true;
    submit.textContent = 'Import selected';
    let unsupported = 0, tooLarge = 0, empty = 0;
    const fragment = document.createDocumentFragment();
    for (const file of files) {
      const path = file.webkitRelativePath || file.name;
      if (path.split('/').some(part => part.startsWith('.') || part === '__MACOSX') ||
          !file.name.includes('.') || !importExtensions.includes(fileExtension(file.name))) { unsupported++; continue; }
      if (!file.size) { empty++; continue; }
      if (file.size > Math.min(maxUpload, convertsToEPUB(file.name) ? conversionLimit : Infinity)) { tooLarge++; continue; }
      const label = element('label'), check = element('input'), name = element('span', '', path);
      check.type = 'checkbox';
      check.checked = true;
      name.dir = 'auto';
      name.dataset.userContent = '';
      label.append(check, name);
      fragment.append(label);
      rows.push({ file, check, label, name });
    }
    list.append(fragment);
    message('#book-batch-skipped', [unsupported && `Unsupported or hidden: ${unsupported}`, tooLarge && `Too large: ${tooLarge}`,
      empty && `Empty files: ${empty}`].filter(Boolean).join(' · '));
    count();
  }

  function busy(value) {
    $('.modal-body', form).hidden = $('.modal-footer', form).hidden = $('[data-close]', form).disabled = value;
    progress.hidden = !value;
    if (value) stop.focus();
  }

  async function upload(details, jobs = []) {
    const pendingCount = items => items.filter(job => pendingImportStates.has(job.state)).length;
    let pending = pendingCount(jobs);
    const selected = rows.filter(row => row.check.checked);
    if (!selected.length) throw new Error('Select at least one book.');
    let imported = 0, queued = 0, failed = 0;
    stopped = stop.disabled = false;
    meter.max = selected.length;
    meter.value = 0;
    busy(true);
    try {
      for (const row of selected) {
        if (stopped) break;
        const { file, name } = row;
        const convert = convertsToEPUB(file.name);
        // Count accepted conversions locally and poll only when the account
        // might be full. Direct EPUB/PDF uploads do not use this queue.
        while (convert && pending >= importQueueLimit && !stopped) {
          $('#book-batch-position').textContent = 'Waiting for space in the conversion queue…';
          $('span', progress).textContent = file.name;
          pending = pendingCount((await api('/api/imports/web', { process: false })).jobs);
          if (pending >= importQueueLimit) await new Promise(resolve => setTimeout(resolve, 1500));
        }
        if (stopped) break;
        $('#book-batch-position').textContent = `Uploading: ${meter.value + 1} / ${selected.length}`;
        $('span', progress).textContent = file.name;
        const body = new FormData();
        for (const [key, value] of details) body.set(key, value);
        // The server reads EPUB metadata itself. PDFs and source documents
        // need the same local detection as a single upload.
        if (fileExtension(file.name) !== 'epub') {
          let metadata = {};
          try { metadata = await detect(file, { signal: AbortSignal.timeout(20000) }); }
          catch { /* A failed preview still allows the server to import the file. */ }
          if (disposed || !form.closest('dialog').open) break;
          for (const key of ['title', 'author', 'language']) {
            if (metadata[key] && !body.has(key) && !(key === 'title' && metadata.titleSource === 'filename')) body.set(key, metadata[key]);
          }
        }
        // Never send the local directory structure as the multipart filename.
        body.set('file', file, file.name);
        try {
          await api(convert ? '/api/imports/convert' : '/api/books', { method: 'POST', body });
          if (convert) { queued++; pending++; }
          else imported++;
          row.label.remove();
        } catch (error) {
          failed++;
          name.querySelector('small')?.remove();
          name.append(element('small', '', error.message));
          if (error.offline || [401, 503, 507].includes(error.status) || error.name === 'AbortError') break;
        }
        meter.value++;
      }
      rows = rows.filter(row => list.contains(row.label));
      const summary = [`Imported: ${imported}`, queued && `Conversions queued: ${queued}`, failed && `Failed: ${failed}`,
        selected.length > imported + queued + failed && 'Upload stopped'].filter(Boolean).join(' · ');
      count();
      message('#book-batch-result', summary);
      return { summary, complete: imported + queued === selected.length };
    } finally {
      busy(false);
    }
  }
  return { reset, stage, upload, dispose() { disposed = stopped = true; rows = []; }, active: () => !panel.hidden };
}
