import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { maxUpload, RequestError } from './books.js';
import { ocrBookLanguages, preferredOCRLanguages } from '../shared/ocr-languages.js';
import { maxPdfBoxUpload } from '../shared/pdf-regions.js';
import { reflowPDF } from './pdf-reflow.js';
import { scanLayout } from './ocr-layout.js';
import { ocrSettings } from './ocr-settings.js';
import { ocrHTTP, ocrRequestTimeout } from './ocr-http.js';
import { consumeProcesses } from './process-scheduler.js';
import { pdfBoxImages } from './pdf-box-images.js';

export async function openPDFOCR(dir, { library, demo = false, onImport = () => {}, request,
  workerURL = process.env.READER_LANGUAGE_URL || 'http://127.0.0.1:8091', now = Date.now, progressInterval = 2000, scheduler }) {
  const transport = request ? null : ocrHTTP();
  request ||= transport.request;
  const db = new DatabaseSync(join(dir, 'pdf-ocr.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,json TEXT NOT NULL) STRICT`);
  const jobs = new Map(db.prepare('SELECT * FROM jobs ORDER BY rowid').all().map((row) => [row.id, JSON.parse(row.json)]));
  let running = false, closed = false, retryTimer, boxScan; const controllers = new Map();
  const connection = await ocrSettings(dir, { demo, request, workerURL, busy: () => running || Boolean(boxScan) });
  const persist = (job) => db.prepare('INSERT INTO jobs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json').run(job.id, JSON.stringify(job));
  for (const job of jobs.values()) {
    // Older releases imported OCR output as a separate book without a revision.
    if (job.mode !== 'rotate' && job.state === 'ready' && job.result?.id) library.markOCRComplete(job.result.id);
    if (['running', 'importing'].includes(job.state)) { job.state = 'queued'; persist(job); }
  }
  // Older queued jobs only recorded whether to remove running headers.
  const headerMode = job => job.headerMode ?? (job.detectHeaders ? 'remove' : 'off');
  const publicJob = (job) => { if (!job) return null; const { owner, expires, bytes, ...book } = job.result || {};
    return { id: job.id, state: job.state, mode: job.mode, sectionHeadings: job.sectionHeadings, chapterBreaks: job.chapterBreaks,
      headerMode: headerMode(job), detectHeaders: headerMode(job) === 'remove',
      turns: job.state === 'ready' ? undefined : job.turns, languages: job.languages, layout: job.layout, error: job.error, errorCode: job.errorCode, notice: job.notice, retryAt: job.retryAt, startedAt: job.startedAt, updatedAt: job.updatedAt, scanProgress: job.scanProgress, book: job.result ? book : undefined, inPlace: job.result?.id === job.source, pages: job.pages, textPages: job.textPages, recognizedCharacters: job.recognizedCharacters, scannedPages: job.scannedPages, skippedPages: job.skippedPages }; };
  const status = (book) => publicJob([...jobs.values()].filter((job) => job.source === book.id).at(-1));
  const languages = () => connection.languages();
  async function requestScan(selected, { pdf, languages, rotate, mode, id, signal, layout }) {
    const url = new URL(selected.baseUrl.replace(/\/+$/u, '') + '/ocr');
    url.search = new URLSearchParams({ languages: languages.join('+'), rotate: rotate ? '1' : '0', mode });
    const response = await request(url, { method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/pdf', ...(layout ? { 'X-Langy-OCR-Layout': JSON.stringify(layout) } : {}), ...(id ? { 'X-Langy-OCR-Job': id } : {}), ...(selected.apiKey ? { Authorization: `Bearer ${selected.apiKey}` } : {}) },
      body: pdf, duplex: 'half', signal });
    if (layout && response.ok && response.headers.get('X-Langy-OCR-Layout') !== '1') {
      await response.body?.cancel?.();
      throw new RequestError(503, 'Update the OCR service to use scan layout options.');
    }
    return response;
  }

  async function extractBoxes(book, images, signal) {
    if (demo || book.format !== 'pdf') throw new RequestError(403, 'Box OCR is available for PDFs on self-hosted installations.');
    return extractImages(images, signal, { book });
  }

  async function extractPage(image, language, signal, { scheduled = false, layout, chapterBreaks = false } = {}) {
    if (demo) throw new RequestError(403, 'Image OCR is available on self-hosted installations.');
    if (!Buffer.isBuffer(image) || typeof language !== 'string' || !language) throw new RequestError(422, 'Choose a page image and OCR language.');
    const [text] = await extractImages([image], signal, { language, scheduled, layout: scanLayout(layout, 1), chapterBreaks });
    return text;
  }

  async function extractImages(images, signal, { book, language, scheduled, layout, chapterBreaks }) {
    // A PDF pump may be waiting behind this job in the same scheduler.
    // Only an actual PDF request or interactive scan occupies the worker.
    if ((scheduled ? controllers.size : running) || boxScan) throw new RequestError(409, 'An OCR scan is already running. Try again after it finishes.');
    const pdf = pdfBoxImages(images), controller = new AbortController();
    boxScan = controller;
    const timeout = AbortSignal.timeout(300_000);
    const scanSignal = AbortSignal.any([controller.signal, timeout, ...(signal ? [signal] : [])]);
    try {
      const selected = connection.connection();
      const available = await connection.languages(selected, scanSignal, Boolean(layout));
      if (!book && !available.includes(language)) throw new RequestError(422, 'Choose an installed OCR language.');
      const previous = book ? (jobs.get(book.pdfTextSource ?? book.contentRevision)?.languages || []).filter((code) => available.includes(code)) : [language];
      const codes = previous.length ? previous : preferredOCRLanguages(available, [book.language, ...(book.languages || [])]);
      if (!codes.length) throw new RequestError(422, 'No installed OCR model matches this book’s languages. Check its language in Book details.');
      const result = await requestScan(selected, { pdf, languages: codes, mode: 'skip', rotate: !book, layout, signal: scanSignal });
      if (!result.ok) {
        const { detail } = await result.json().catch(() => ({}));
        if (result.status === 409) throw new RequestError(409, 'The OCR service is busy. Try again after its current scan.');
        if (result.status === 422 && /^OCR found no (?:selectable|readable) text/u.test(detail || '')) return images.map(() => '');
        throw new RequestError(502, [401, 403].includes(result.status) ? 'The OCR service rejected its API key.'
          : typeof detail === 'string' ? detail.slice(0, 300) : 'The OCR service could not read the image.');
      }
      let size = 0;
      const parts = [];
      for await (const chunk of result.body) {
        size += chunk.length;
        if (size > 2 * maxPdfBoxUpload) throw new RequestError(413, 'The scan is too large. Try a smaller image.');
        parts.push(chunk);
      }
      const bytes = Buffer.concat(parts, size);
      if (chapterBreaks) {
        // The language service flattens newlines. Read line geometry from
        // the existing OCR result before that information is lost.
        const pages = await reflowPDF(bytes, { layout, chapterBreaks }, scanSignal);
        if (pages.length !== images.length) throw new RequestError(502, 'The scanned page count changed.');
        return pages.map(({ text }) => text.trim());
      }
      const extracted = await request(new URL('/pdf', workerURL), { method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/pdf' }, body: bytes, signal: scanSignal });
      const body = extracted.ok ? await extracted.json() : null;
      if (!Array.isArray(body?.chapters) || body.chapters.length !== images.length || body.chapters.some((chapter) => typeof chapter?.text !== 'string')) {
        await extracted.body?.cancel?.().catch(() => {});
        throw new RequestError(502, 'The scanned text could not be read. Check your language service and try again.');
      }
      return body.chapters.map(({ text }) => text.trim());
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof RequestError) throw error;
      if (timeout.aborted) throw new RequestError(504, 'OCR took more than five minutes. Try a smaller image.');
      throw new RequestError(503, 'Could not reach the OCR or language service. Check its connection and try again.');
    } finally {
      boxScan = null;
      void pump();
    }
  }
  function watchProgress(job, selected, signal) {
    const controller = new AbortController(); let timer, missing = 0;
    async function poll() {
      if (closed || controller.signal.aborted || job.state !== 'running') return;
      try {
        const url = new URL(selected.baseUrl.replace(/\/+$/u, '') + '/ocr/progress/' + encodeURIComponent(job.id));
        const response = await request(url, { redirect: 'error', headers: selected.apiKey ? { Authorization: `Bearer ${selected.apiKey}` } : {},
          signal: AbortSignal.any([signal, controller.signal, AbortSignal.timeout(8000)]) });
        const value = response.ok ? await response.json() : null;
        if (!response.ok) await response.body?.cancel?.();
        if ([404, 405, 501].includes(response.status) && ++missing >= 3) return; // Older services remain usable.
        if (!closed && !controller.signal.aborted && job.state === 'running' && value?.job === job.id
          && Number.isSafeInteger(value.complete) && Number.isSafeInteger(value.total) && value.total > 0 && value.total <= 2000
          && value.complete >= 0 && value.complete <= value.total && ['preparing', 'scanning', 'saving'].includes(value.phase)) {
          const next = { phase: value.phase, complete: value.complete, total: value.total };
          if (JSON.stringify(next) !== JSON.stringify(job.scanProgress)) { job.scanProgress = next; job.updatedAt = now(); persist(job); }
        }
      } catch { /* An unavailable progress endpoint must never interrupt OCR. */ }
      if (!closed && !controller.signal.aborted && job.state === 'running') { timer = setTimeout(poll, progressInterval); timer.unref?.(); }
    }
    timer = setTimeout(poll, progressInterval); timer.unref?.();
    return () => { clearTimeout(timer); controller.abort(); };
  }
  async function saveResponse(response, path, signal) {
    let size = 0;
    const meter = new Transform({ transform(chunk, _encoding, callback) {
      size += chunk.length;
      callback(size > maxUpload ? new RequestError(413, 'The updated PDF exceeds 120 MiB.') : null, chunk);
    } });
    await rm(path, { force: true });
    await pipeline(response.body, meter, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
    return size;
  }
  async function pump() {
    if (running || boxScan || closed || demo) return;
    if (![...jobs.values()].some((job) => job.state === 'queued')) return;
    clearTimeout(retryTimer);
    running = true;
    try {
      await consumeProcesses(scheduler, () => closed || [...jobs.values()].some((job) => job.state === 'queued' && job.retryAt > now()) ? [] : [...jobs.values()].filter((job) => job.state === 'queued')
        .map((job) => ({ id: `ocr:${job.id}`, created: job.created, data: job })), async (job) => {
        const temporary = join(library.uploads, `ocr-${job.id}.pdf`);
        const rotated = temporary + '.rotated', rotationOnly = job.mode === 'rotate';
        const reuse = job.mode === 'reflow';
        const controller = new AbortController(); controllers.set(job.id, controller);
        let stopProgress = () => {};
        try {
          job.state = 'running'; job.startedAt = job.updatedAt = now(); job.scanProgress = null; job.error = null; job.errorCode = null; job.notice = null; job.retryAt = null; persist(job);
          const book = library.getBook(job.source);
          if (book.contentRevision === job.id || book.pdfLayoutRevision === job.id) { job.result = book; job.state = 'ready'; persist(job); try { onImport(book); } catch {} return; }
          let size;
          if (reuse && (job.sourceRevision !== book.contentRevision || job.sourceLayout !== book.pdfLayoutRevision)) {
            throw new RequestError(409, 'The PDF changed. Reopen the layout preview.');
          }
          if (job.turns && !reuse) {
            if ((book.contentRevision || '') !== job.sourceRevision) throw new RequestError(409, 'The PDF changed. Reopen the rotation preview.');
            const response = await request(new URL('/pdf/rotate', workerURL), {
              method: 'POST', redirect: 'error', duplex: 'half', body: createReadStream(library.filePath(book)),
              headers: { 'Content-Type': 'application/pdf', 'X-Langy-Page-Turns': job.turns },
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]),
            });
            if (!response.ok || Number(response.headers.get('X-Langy-Rotated-Pages')) !== job.turns.length) {
              const detail = response.status === 422 ? (await response.json().catch(() => ({})))?.detail : null;
              await response.body?.cancel?.().catch(() => {});
              throw new RequestError(502, typeof detail === 'string' ? detail.slice(0, 300) : 'Could not rotate the PDF. Check the language service version.');
            }
            size = await saveResponse(response, rotationOnly ? temporary : rotated, controller.signal);
          }
          if (rotationOnly) {
            job.pages = job.turns.length;
          } else if (!reuse) {
            if (job.connection && job.connection !== connection.fingerprint()) throw new RequestError(409, 'The OCR connection changed while this scan was queued. Queue the PDF again to use the new connection.');
            const selected = connection.connection(job.provider || 'builtin');
            if (job.layout) await connection.languages(selected, controller.signal, true);
            if (selected.provider === 'paddle') stopProgress = watchProgress(job, selected, controller.signal);
            const response = await requestScan(selected, { pdf: createReadStream(job.turns ? rotated : library.filePath(book)), languages: job.languages,
              rotate: !job.turns && job.rotate, layout: job.layout, mode: job.mode || 'redo', id: job.id, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(ocrRequestTimeout)]) });
            if (!response.ok) {
              let body; try { body = await response.json(); } catch {}
              if (response.status === 409) {
                job.state = 'queued'; job.retryAt = now() + Math.min(60000, Math.max(5000, (Number(response.headers.get('Retry-After')) || 5) * 1000));
                job.notice = 'Waiting for the OCR service’s current scan to finish. This PDF remains queued.'; persist(job); return false;
              }
              throw new RequestError(502, [401, 403].includes(response.status) ? 'The OCR service rejected the API key.' : typeof body?.detail === 'string' ? body.detail.slice(0, 300) : 'The OCR service could not scan this PDF.');
            }
            size = await saveResponse(response, temporary, controller.signal);
            for (const [field, header] of [['pages', 'Pages'], ['textPages', 'Text-Pages'], ['recognizedCharacters', 'Characters'], ['scannedPages', 'Scanned-Pages'], ['skippedPages', 'Skipped-Pages']]) {
              const raw = response.headers.get('X-Langy-OCR-' + header), value = Number(raw);
              job[field] = raw !== null && Number.isSafeInteger(value) && value >= 0 ? value : null;
            }
          }
          let chapters;
          if (reuse || (!rotationOnly && (job.sectionHeadings || job.chapterBreaks || (job.mode === 'skip' && job.layout)))) {
            chapters = await reflowPDF(reuse ? library.filePath(book) : temporary, {
              turns: reuse ? job.turns : undefined, layout: job.layout, headerMode: headerMode(job),
              sectionHeadings: job.sectionHeadings, chapterBreaks: job.chapterBreaks,
            }, controller.signal, progress => {
              if (job.state === 'running') { job.scanProgress = { phase: 'formatting', ...progress }; job.updatedAt = now(); persist(job); }
            });
            job.pages = chapters.length;
            job.textPages = chapters.filter(page => page.text.trim()).length;
            if (reuse) job.scannedPages = 0;
          }
          controller.signal.throwIfAborted();
          if (job.pages > 0) job.scanProgress = { phase: 'saving', complete: job.pages, total: job.pages };
          job.state = 'importing'; job.updatedAt = now(); persist(job);
          const current = library.getBook(book.id);
          const options = { revision: job.id, expectedRevision: book.contentRevision, expectedLayout: job.sourceLayout,
            rotationOnly, turns: job.turns, headerMode: headerMode(job), sectionHeadings: job.sectionHeadings,
            chapterBreaks: job.chapterBreaks, chapters };
          const visitor = { id: book.owner || '' };
          job.result = reuse ? library.reflowPDF(book.id, options, visitor)
            : await library.replacePDF(book.id, { path: temporary, size }, {
              ...options, ...(rotationOnly ? {} : ocrBookLanguages(current, job.languages)),
            }, visitor);
          job.state = 'ready'; persist(job); try { onImport(job.result); } catch {}
        } catch (error) { if (job.state !== 'cancelled') {
          job.state = 'error';
          const code = error.cause?.code || error.code || error.name;
          job.errorCode = typeof code === 'string' && /^[A-Za-z0-9_]{1,80}$/u.test(code) ? code : null;
          job.error = error instanceof RequestError ? error.message : 'PDF OCR ended before the result was saved. Check the reader and OCR service logs, then retry.';
          if (!(error instanceof RequestError)) console.error('PDF OCR request failed', { code: job.errorCode });
        } persist(job); }
        finally {
          if (job.state === 'ready') scheduler?.finished?.(job.mode === 'rotate' ? 'Rotate PDF'
            : job.mode === 'reflow' ? 'Rebuild EPUB from PDF text' : 'Scan PDF with OCR', job.source);
          stopProgress(); controllers.delete(job.id); await Promise.all([temporary, rotated].map(path => rm(path, { force: true })));
        }
      });
    } finally {
      running = false;
      const next = [...jobs.values()].find((job) => job.state === 'queued');
      if (!closed && next) { retryTimer = setTimeout(() => void pump(), Math.max(50, (next.retryAt || now()) - now())); retryTimer.unref?.(); }
    }
  }
  function queue(book, body) {
    if (demo) throw new RequestError(403, 'PDF OCR is available on self-hosted installations.');
    if (book.format !== 'pdf') throw new RequestError(422, 'OCR is available for PDF books.');
    if (book.canEdit === false) throw new RequestError(403, 'Only the book owner can update this PDF.');
    const rotationOnly = body.mode === 'rotate', reuse = body.mode === 'reflow';
    if (body.sectionHeadings !== undefined && typeof body.sectionHeadings !== 'boolean') throw new RequestError(422, 'Choose whether to detect section headings.');
    if (body.chapterBreaks !== undefined && typeof body.chapterBreaks !== 'boolean') throw new RequestError(422, 'Choose whether to separate chapter headings.');
    if (reuse && body.sourceRevision !== undefined && body.sourceRevision !== book.contentRevision) throw new RequestError(409, 'The PDF changed. Reopen the layout preview.');
    if (rotationOnly || body.turns !== undefined) {
      if (typeof body.turns !== 'string' || !/^[0-3]{1,2000}$/u.test(body.turns) || !/[1-3]/u.test(body.turns)) throw new RequestError(422, 'Choose valid page rotations.');
      if (body.sourceRevision !== (book.contentRevision || '')) throw new RequestError(409, 'The PDF changed. Reopen the rotation preview.');
    }
    if (body.detectHeaders !== undefined && typeof body.detectHeaders !== 'boolean') throw new RequestError(422, 'Choose whether to detect headers.');
    if (body.headerMode !== undefined && !['off', 'separate', 'remove'].includes(body.headerMode)) throw new RequestError(422, 'Choose a running header option.');
    if (body.mode !== undefined && !['redo', 'skip', 'rotate', 'reflow'].includes(body.mode)) throw new RequestError(422, 'Choose a supported OCR mode.');
    if (!rotationOnly && !reuse && (!Array.isArray(body.languages) || !body.languages.length || body.languages.length > 20 || body.languages.some((code) => typeof code !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{1,40}$/u.test(code)))) throw new RequestError(422, 'Choose the OCR languages contained in the PDF.');
    const existing = [...jobs.values()].find((job) => job.source === book.id && ['queued', 'running', 'importing'].includes(job.state));
    if (existing) return publicJob(existing);
    if ([...jobs.values()].filter((job) => ['queued', 'running', 'importing'].includes(job.state)).length >= 10) throw new RequestError(409, 'Ten PDFs are already queued for OCR. Wait for some scans to finish.');
    const job = { id: randomUUID(), source: book.id, turns: body.turns, sourceRevision: book.contentRevision || '',
      sourceLayout: book.pdfLayoutRevision, sectionHeadings: Boolean(rotationOnly ? book.sectionHeadings : body.sectionHeadings),
      chapterBreaks: Boolean(rotationOnly ? book.chapterBreaks : body.chapterBreaks),
      layout: rotationOnly ? status(book)?.layout : scanLayout(body.layout),
      headerMode: rotationOnly ? (book.separateRunningHeaders ? 'separate' : book.removeRunningHeaders ? 'remove' : 'off') : headerMode(body),
      created: Date.now(), provider: connection.settings().provider, connection: connection.fingerprint(),
      languages: rotationOnly || reuse ? [] : [...new Set(body.languages)], rotate: body.rotate !== false, mode: body.mode || 'redo', state: 'queued' };
    jobs.set(job.id, job); persist(job); void pump(); return publicJob(job);
  }
  if (!demo) void pump();
  return { status, languages, fingerprint: connection.fingerprint, queue, pump, extractBoxes, extractPage, settings: connection.settings, save: connection.save, removeKey: connection.removeKey,
    retry(book, id) {
      const job = jobs.get(id); if (!job || job.source !== book.id) throw new RequestError(404, 'Scan not found.');
      if (job.state !== 'error') throw new RequestError(409, 'Only a failed scan needs retrying.');
      return queue(book, { turns: job.turns, sourceRevision: job.sourceRevision, sectionHeadings: job.sectionHeadings, chapterBreaks: job.chapterBreaks,
        headerMode: headerMode(job), languages: job.languages, layout: job.layout, rotate: job.rotate, mode: job.mode });
    },
    cancel(book, id) { const job=jobs.get(id); if (!job || job.source !== book.id) throw new RequestError(404,'Scan not found.');
      if (job.state === 'importing') throw new RequestError(409,'The completed scan is being saved. Wait for it to finish.');
      if (['queued','running'].includes(job.state)) {job.state='cancelled';job.error=null;persist(job);controllers.get(id)?.abort();} return publicJob(job); },
    close() { closed = true; boxScan?.abort(); clearTimeout(retryTimer); for (const controller of controllers.values()) controller.abort(); if (transport) void transport.close().catch(() => {}); } };
}
