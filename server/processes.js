import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { scheduledNarrationQuery, scheduledNarrationWait } from './import-narration.js';

const pending = new Set(['queued', 'running', 'generating', 'aligning', 'assembling', 'syncing', 'linking', 'awaiting_confirmation', 'downloading', 'converting', 'importing', 'scanning', 'searching', 'ranking', 'retry_wait', 'needs_action', 'waiting']);
const state = (value) => ['error', 'failed', 'needs_review'].includes(value) ? 'failed' : ['retry_wait', 'needs_action', 'waiting', 'awaiting_confirmation'].includes(value) ? 'waiting'
  : value === 'queued' ? 'queued' : pending.has(value) ? 'running' : value === 'cancelled' ? 'cancelled' : 'completed';

// A small read-only projection: no NLP, filesystem scans, remote connections or
// provider calls belong on this polling endpoint.
export function openProcesses(dir, { library, imageDrafts, pdfCleanup, translations, archive, webImports, discovery, learning, demo = false, account, scheduler, accounts }) {
  const databases = new Map();
  function rows(file, sql) {
    let db = databases.get(file);
    if (!db) { db = new DatabaseSync(join(dir, file), { readOnly: true }); db.exec('PRAGMA busy_timeout=500'); databases.set(file, db); }
    return db.prepare(sql).all();
  }
  function list(visitor) {
    const admin = accounts?.enabled && visitor?.role === 'admin';
    const users = admin ? new Map(accounts.list().map(user=>[accounts.ownerForUser(user.id),user])) : null;
    const personal = library.snapshot(visitor).books;
    const books = new Map((admin ? library.processBooks() : personal).map(book=>[book.id,book])), jobs = [], latest = new Map(), groups = new Map(); let unavailable = false;
    const work = new Map();
    try {
      if (rows('learning.sqlite', "SELECT name FROM sqlite_master WHERE type='table' AND name='worker_progress'").length) {
        for (const row of rows('learning.sqlite', 'SELECT id,book,json FROM worker_progress')) {
          if (books.has(row.book)) work.set(row.id, JSON.parse(row.json));
        }
      }
    } catch { unavailable = true; }
    function add(kind, row, label, { book = row.book, created = row.created || row.queuedAt || 0, progress = null, detail = '', activity = work.get(`${kind === 'audio-section' ? 'audio' : kind}:${row.id || book}`), counter } = {}) {
      const owned = book && books.get(book); if (book && !owned) return;
      const requester = users?.get(owned?.owner ?? row.owner ?? '');
      const foreign = admin && requester?.id !== visitor.userId;
      const status = state(row.state);
      const group = `${kind}:${book || row.id}:${label}`, id = `${kind}:${row.id || book}`;
      if (!latest.has(group) || created > latest.get(group).created) latest.set(group, { id, created });
      groups.set(id, group);
      // History stays with the relevant book/import; the queue only shows work
      // still in progress or errors that the reader can act on.
      if (!pending.has(row.state) && status !== 'failed') return;
      if (activity?.total > 0 && !Number.isFinite(progress)) progress = activity.complete / activity.total * 100;
      jobs.push({ id: `${kind}:${row.id || book}`, kind, label, state: status,
        ...(requester ? { requester:requester.username, requesterId:requester.id, foreign } : {}), phase: activity?.phase || row.state, bookId: owned?.id,
        title: owned?.title || row.title || row.details?.title || (admin && kind === 'archive' && row.reference ? 'Edition ' + row.reference : ''), ...(kind === 'archive' ? { titlePending: Boolean(row.titlePending), titleError: row.titleError, titleRetryAt: row.titleRetryAt } : {}), created, progress: Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : null,
        ...(activity ? { startedAt: activity.startedAt, updatedAt: activity.updatedAt, activity: {
          phase: activity.phase, complete: activity.complete, total: activity.total, unit: activity.unit, detail: activity.detail,
        } } : {}), ...(counter ? { counter } : {}),
        detail: row.error || detail, nextAttempt: row.nextAttempt || row.retryAt || null,
        cancellable: !foreign && pending.has(row.state) && owned?.canEdit !== false && !(['translation','ocr','web-import','conversion','kavita-import'].includes(kind) && row.state === 'importing'),
        ...(!foreign && ['web-import','kavita-import'].includes(kind) && row.retryable !== false && row.state === 'error' ? {retry:row.id} : {}),
        ...(!foreign && kind === 'ocr' && row.state === 'error' && owned?.canEdit !== false ? { retryOcr: row.id } : {}),
        ...(!foreign && kind === 'audiobookshelf' && row.kind === 'export' && row.state === 'needs_review' && row.uploadFilename ? { checkUpload: row.id } : {}),
        ...(!foreign && kind === 'audiobookshelf' && row.state === 'awaiting_confirmation' ? { decision: row.id } : {}) });
      return jobs.at(-1);
    }
    function read(file, sql, visit) { try { for (const row of rows(file, sql)) visit(row); } catch { unavailable = true; } }
    read('learning.sqlite', "SELECT book,state,error FROM analyses WHERE state!='ready'", (row) => add('analysis', row, 'Vocabulary analysis'));
    read('learning.sqlite', "SELECT book,state,error,queuedAt FROM estimates WHERE state!='ready'", (row) => add('estimate', row, 'Reading demand estimate'));
    for (const row of translations?.list() || []) {
      if (admin || row.owner === (visitor?.id || '')) add('translation', row, row.sentences ? 'Translate sentences' : 'Translate book', {
        progress: row.total ? row.complete / row.total * 100 : 0, detail: row.target,
        counter: { complete: row.complete, total: row.total, unit: row.sentences ? 'sentences' : 'passages' },
      });
    }
    for (const row of pdfCleanup?.list() || []) {
      const own = row.owner === (visitor?.id || '');
      if (!own && !admin) continue;
      const review = row.state === 'ready' || row.state === 'stopped' && row.changed;
      const job = add('pdf-cleanup', { ...row, state: review ? 'needs_action' : row.state }, row.wordsOnly ? 'Fix split words' : 'AI cleanup', {
        progress: row.complete / row.total * 100,
        detail: review ? row.changed ? 'Ready for review' : 'No changes suggested.' : '',
        counter: { complete: row.complete, total: row.total, unit: 'pages' },
      });
      if (job) {
        job.cancellable = own && ['queued', 'running'].includes(row.state);
        job.reviewCleanup = own && review;
      }
    }
    for (const row of imageDrafts?.list() || []) {
      const own = row.owner === (visitor?.id || '');
      if (!admin && !own) continue;
      const ready = row.state === 'ready', retry = row.state === 'error';
      const job = add('image-ocr', { ...row, state: ready || retry ? 'needs_action' : row.state }, 'Images to EPUB (OCR)', {
        progress: row.complete / row.total * 100, detail: ready ? 'Ready for review' : row.state === 'importing' ? 'Importing EPUB…' : '',
        counter: { complete: row.complete, total: row.total, unit: 'pages' },
      });
      job.cancellable = own && ['queued', 'running'].includes(row.state);
      if (own && ready) job.reviewScan = row.id;
      if (own && retry) job.retryScan = row.id;
    }
    const parentAudio = new Set();
    // Retain the latest completion for suppressing stale failures without
    // traversing every finished recording's chapter list on every poll.
    read('learning.sqlite', "SELECT book,max(created) AS created FROM book_audio WHERE state IN ('ready','cancelled') GROUP BY book",
      row=>add('narration',{...row,state:'ready'},'Generate audiobook'));
    read('learning.sqlite', `SELECT b.id,b.book,b.state,b.error,b.created,b.parts,
      (SELECT count(*) FROM json_each(b.parts) p JOIN audio a ON a.id=json_extract(p.value,'$.id') WHERE a.state='ready') AS complete,
      (SELECT json_object('id',a.id,'state',a.state) FROM json_each(b.parts) p JOIN audio a ON a.id=json_extract(p.value,'$.id') WHERE a.state IN ('generating','aligning') LIMIT 1) AS working
      FROM book_audio b WHERE b.state NOT IN ('ready','cancelled') ORDER BY b.created DESC`, (row) => {
      if (pending.has(row.state) || row.state === 'error') parentAudio.add(row.book);
      const parts = JSON.parse(row.parts), running = row.working ? JSON.parse(row.working) : null;
      const activity = running ? work.get(`audio:${running.id}`) : undefined;
      const fraction = activity?.total ? Math.min(1, activity.complete / activity.total) : 0;
      add('narration', { ...row, state: row.state === 'queued' && running ? running.state : row.state }, 'Generate audiobook', {
        progress: parts.length ? (row.complete + fraction) / parts.length * 100 : null, activity,
        counter: parts.length ? { complete: row.complete, total: parts.length, unit: 'sections' } : undefined,
        detail: parts.length && row.complete === parts.length ? row.state === 'assembling'
          ? 'All sections are ready. Combining the complete audiobook.' : 'All sections are ready. Waiting to combine the complete audiobook.' : '',
      });
    });
    read('learning.sqlite', "SELECT id,book,state,error,created FROM audio WHERE state IN ('queued','generating','aligning','error') ORDER BY created DESC", (row) => {
      if (!parentAudio.has(row.book)) add('audio-section', row, row.state === 'aligning' ? 'Align spoken words' : 'Narrate book section');
    });
    read('learning.sqlite', "SELECT id,book,name,state,error,created,progress FROM recordings WHERE state NOT IN ('ready','uploaded') ORDER BY created DESC", (row) => add('recording', row, 'Sync audiobook with text', { progress: row.progress * 100, detail: row.name }));
    read('learning.sqlite', "SELECT id,book,state,error,created,cursor,realign,json_array_length(windows) AS total FROM audio_rescans WHERE state!='ready' ORDER BY created DESC", (row) => {
      const total = row.total; add('repair', row, row.realign ? 'Sync audiobook with text' : 'Repair audio alignment', {
        progress: total ? row.cursor / total * 100 : null, counter: total ? { complete: row.cursor, total, unit: 'windows' } : undefined,
      });
    });
    read('learning.sqlite', "SELECT id,book,state,error,created,bytes FROM ivoox_imports ORDER BY created DESC", (row) => add('ivoox', row, 'Download iVoox audio', { detail: row.bytes ? `${(row.bytes / 1024 ** 2).toFixed(1)} MiB downloaded` : '' }));
    for (const row of learning.textProcesses()) add('indexing', row, 'Index book text and count words');
    if (!demo) {
      const configured = learning.settings?.().connected, now = Date.now();
      read('learning.sqlite', scheduledNarrationQuery + " WHERE p.state IN ('waiting','error')", (row) => {
        const job = add('scheduled-narration', row, 'Scheduled audiobook', {
          created: row.due - row.minutes * 60000, detail: scheduledNarrationWait(row, configured, now),
        });
        if (job?.cancellable && ['error', 'cancelled'].includes(row.analysis)) job.retryAnalysis = true;
      });
      for (const row of admin ? archive.processRows() : archive.list(visitor)) add('archive', row, 'Download book', { book: row.book?.id, progress: row.total ? row.bytes / row.total * 100 : null, detail: row.notice || '' });
      read('pdf-ocr.sqlite', 'SELECT json FROM jobs ORDER BY rowid DESC', (value) => { const row = JSON.parse(value.json); add('ocr', row, row.mode === 'rotate' ? 'Rotate PDF' : row.mode === 'reflow' ? 'Rebuild EPUB from PDF text' : 'Scan PDF with OCR', {
        book: row.source, detail: row.notice || '',
        progress: row.scanProgress?.total > 0 ? row.scanProgress.complete / row.scanProgress.total * 100 : null,
        counter: row.scanProgress?.total > 0 ? { ...row.scanProgress, unit: 'pages' } : undefined,
        activity: row.startedAt ? { phase: row.state === 'running' ? row.scanProgress?.phase || row.state : row.state, startedAt: row.startedAt, updatedAt: row.updatedAt } : undefined,
      }); });
      if (admin || !visitor?.authenticated || visitor.id === '') read('audiobookshelf.sqlite', 'SELECT json FROM jobs ORDER BY rowid DESC', (value) => { const row = JSON.parse(value.json); add('audiobookshelf', row, row.kind === 'export' ? 'Export to Audiobookshelf' : 'Import from Audiobookshelf', { detail: row.notice || '' }); });
    }
    for (const row of admin ? webImports.processRows() : webImports?.list(visitor) || []) add(row.kind==='conversion'?'conversion':row.kind==='kavita'?'kavita-import':'web-import',row,row.kind==='conversion'?'Convert document to EPUB':row.kind==='kavita'?'Import book from Kavita':'Download book from web',{book:row.book,progress:row.kind==='conversion'?null:row.total ? row.bytes/row.total*100 : null,detail:row.bytes ? `${(row.bytes/1024**2).toFixed(1)} MiB ${row.kind==='conversion'?'source uploaded':'downloaded'}` : ''});
    if (admin) for (const row of discovery.processRows()) add('discovery',row,'Discover similar books');
    const found = admin ? {} : discovery.status(visitor);
    if (found.id && (found.busy || found.error)) add('discovery', { id: found.id, state: found.state, error: found.error }, 'Discover similar books');
    const schedule = scheduler?.snapshot(), queued = new Map(schedule?.queued.map((job) => [job.id, job]) || []);
    const nested = new Set(schedule?.active?.children || []);
    const visible = jobs.filter((job) => !nested.has(job.id) && (job.state !== 'failed' || latest.get(groups.get(job.id))?.id === job.id));
    for (const job of visible) {
      const waiting = queued.get(job.id), running = schedule?.active?.id === job.id ? schedule.active : null;
      const scheduled = running || waiting, owned = job.bookId ? books.get(job.bookId) : null;
      if (scheduled && ['queued','running','waiting'].includes(job.state)) {
        job.state = running ? 'running' : job.kind === 'scheduled-narration' ? 'waiting' : 'queued';
        job.queuePosition = scheduled.position; job.priority = scheduled.priority; job.topPriority = scheduled.topPriority;
        job.paused = Boolean(waiting?.paused); job.pauseRequested = Boolean(running?.pauseRequested);
        job.canPrioritize = !demo && (admin || !accounts?.enabled && owned?.canEdit !== false) && !job.decision;
        if (waiting?.hold) {
          job.state='waiting'; job.phase='waiting'; job.detail=waiting.hold; job.paused=false;
          if (admin && waiting.hold === 'Awaiting administrator approval') job.approval=true;
        }
      } else job.canPrioritize = false;
      if (schedule?.active?.id === job.id && ['queued','running','waiting'].includes(job.state)) { job.state = 'running'; job.startedAt = schedule.active.startedAt; }
    }
    visible.sort((a, b) => (a.queuePosition ?? Infinity) - (b.queuePosition ?? Infinity) || Number(b.state === 'running') - Number(a.state === 'running') || b.created - a.created);
    // Resolve names against the current library. Never persist titles, private
    // request data or share another reader's history with a book recipient.
    const recent = [];
    const history = scheduler?.recent?.();
    for (const row of history?.entries || []) {
      const book = row.book && books.get(row.book);
      if (row.book ? !book || book.canEdit === false : !admin && row.owner !== (visitor?.id || '')) continue;
      const requester = users?.get(book?.owner ?? row.owner);
      recent.push({ label: row.label, finished: row.finished, ...(book && { title: book.title }),
        ...(row.language && { language: row.language }), ...(requester && { requester: requester.username }) });
    }
    return { accountId: account(visitor).id, libraryRevision: createHash('sha256').update(JSON.stringify(personal.map((book) => [book.id,book.updatedAt,book.contentRevision]))).digest('hex'), jobs: admin ? visible : visible.slice(0, 200), recent, checkedAt: history?.checkedAt, unavailable, sequential: Boolean(scheduler), serverBusy: Boolean(schedule?.active) };
  }
  return { list, close() { for (const db of databases.values()) db.close(); } };
}
