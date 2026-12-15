import { demoTranslationJobs, readDemoTranslation, publicSampleLibrary, demoCoverPath } from './demo-media.js';
import { registerPlaybackRemote } from './playback-remote.js';
import { downloadTitle } from './download-filename.js';
import { pdfEpub } from '../shared/pdf-epub.js';
import { exportEpub } from '../shared/epub-export.js';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { bookmarkFilename, bookmarkText } from './bookmark-export.js';
import { openPdfCleanup } from './pdf-cleanup.js';
import { openReviews } from './year-reviews.js';
import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import express from 'express';
import multer from 'multer';
import { maxUpload, openLibrary, RequestError } from './books.js';
import { openAccounts } from './accounts.js';
import { safeModeAllows } from './safe-mode.js';
import { preferredTranslation } from '../shared/translation-targets.js';
import { userStorage } from './user-storage.js';
import { fontDownloads } from './font-downloads.js';
import { openBookImports } from './book-imports.js';
import { openKavita } from './kavita.js';
import { conversionLimit } from '../shared/import-formats.js';
import { coverLimit } from './cover-images.js';
import { openCoverSearch } from './cover-search.js';
import { openFonts, fontUploadLimit } from './fonts.js';
import { openAIProfiles } from './ai-profiles.js';
import { openAISettings } from './ai.js';
import { openUsagePolicy } from './usage-policy.js';
import { openTranslations } from './translations.js';
import { openProcesses } from './processes.js';
import { lookupArchiveTitle } from './archive-title.js';
import { openProcessScheduler } from './process-scheduler.js';
import { openAICache } from './ai-cache.js';
import { openDictionaryManager } from './dictionary-manager.js';
import { vocabularyMeanings } from './vocabulary-meanings.js';
import { openLearning } from './learning.js';
import { openArchive } from './annas-archive.js';
import { importNarrationOptions } from './import-narration.js';
import { maxAudioUpload } from './uploaded-audio.js';
import { opdsPageSize, opdsRouter } from './opds.js';
import { openProgressSync } from './progress-sync.js';
import { chapterStorage } from './audio-upload.js';
import { chapterFileLimit } from './chapter-audio.js';
import { verifyStorage } from './storage-location.js';
import { openBookDiscovery } from './book-discovery.js';
import { openBookPinyin } from './book-pinyin.js';
import { openReaderSettings } from './reader-settings.js';
import { openImageDrafts } from './image-drafts.js';
import { openPDFOCR } from './pdf-ocr.js';
import { openReadingTime } from './reading-time.js';
import { openProficiency } from './proficiency.js';
import { bookTools } from './book-tools.js';
import { openAudiobookshelf } from './audiobookshelf.js';
import { offlinePacks } from './offline-pack.js';
import { learningLanguages } from '../shared/learning-languages.js';
import { maxPdfBoxes, maxPdfBoxImageBytes, maxPdfBoxUpload } from '../shared/pdf-regions.js';
import { demoUploadLimit, demoBookLimit, demoStorageLimit, limitJobs, demoAiLimits, demoGenerationLimit, visitorMiddleware, publicDemoHost, publicDemoOnly } from './demo.js';

const root = fileURLToPath(new URL('../', import.meta.url));
// Only the built-in startup guard may run inline. API-only tests can run without a build.
const readerHtml = await readFile(join(root, 'dist/index.html'), 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '';
});
const guard = readerHtml.match(/<script id="startup-guard">([\s\S]*?)<\/script>/u)?.[1];
const guardHash = guard && createHash('sha256').update(guard.replace(/\r\n?/gu, '\n')).digest('base64');
function allowStartupGuard(res) {
  if (guardHash) res.setHeader('Content-Security-Policy', res.getHeader('Content-Security-Policy')
    .replace("script-src 'self'", `script-src 'self' 'sha256-${guardHash}'`));
}
const demo = process.env.READER_DEMO === '1';
const demoHost = publicDemoHost(process.env);
const dir = resolve(process.env.READER_DATA || join(root, 'data'));
await verifyStorage(dir);
const limits = demo ? { upload: demoUploadLimit, books: demoBookLimit, storage: demoStorageLimit } : null;
let accountStorage, imageDrafts;
const reserveStorage = (owner, bytes) => accountStorage ? accountStorage.reserve(owner, bytes) : Promise.resolve(() => {});
const library = await openLibrary(dir, limits, { reserveStorage, knownSharingUser: (id) => accounts.ownerForUser(id) !== undefined,
  coverDownload: demoHost ? () => { throw new RequestError(403, 'Upload a cover image in the demo.'); } : undefined });
const scheduler = openProcessScheduler(dir, { paused: true });
const password = process.env.READER_PASSWORD || '';
const accounts = await openAccounts(dir, { demo, username: process.env.READER_USER || 'reader', password, reservedUsernames: [process.env.READER_SYNC_USER] });
const usage = accounts.enabled ? openUsagePolicy(dir, accounts.policyForOwner) : null;
// A daily reset can release a waiting worker even when the queue is otherwise idle.
if (usage) setInterval(() => scheduler.wake(), 60000).unref();
const readerSettings = openReaderSettings(dir, { demo, username: process.env.READER_USER || 'reader', ownerFor: accounts.preferenceOwner });
const syncUsername = process.env.READER_SYNC_USER || process.env.READER_USER || 'reader';
const syncPassword = process.env.READER_SYNC_PASSWORD || '';
const syncExpected = syncPassword ? createHash('sha256').update(`${syncUsername}:${createHash('md5').update(syncPassword).digest('hex')}`).digest() : null;
const progressSync = openProgressSync(dir, { library, demo,
  username: process.env.READER_SYNC_USER || process.env.READER_USER || 'reader',
  password: syncPassword || password,
  authenticate: accounts.enabled ? async (name, key, req) => {
    const rootName = process.env.READER_USER || 'reader';
    if (syncExpected && name === syncUsername) { const policy = accounts.policyForOwner(''); if (!policy.active || !policy.allowDevices) return null; return timingSafeEqual(syncExpected, createHash('sha256').update(`${name}:${key}`).digest()) ? accounts.visitorForOwner('') : null; }
    if ((syncPassword || syncUsername !== rootName) && name.toLowerCase() === rootName.toLowerCase()) return null;
    const loginName = name === syncUsername && !syncPassword ? rootName : name;
    return accounts.authenticate(loginName, key, { sync: true, source: `sync:${req.ip}` });
  } : undefined,
});
const aiSettings = await openAISettings(dir, demo, {
  runGeneration: demo ? demoGenerationLimit(() => aiProfiles.currentOwner()) : undefined,
});
const aiProfiles = await openAIProfiles(dir, aiSettings, accounts, { demo });
const aiCache = openAICache(dir, { identity: aiProfiles.cacheIdentity,
  policy(visitor) {
    if (demo && !visitor?.id) return null;
    const account = readerSettings.get(visitor);
    return { owner: account.accountId, enabled: account.preferences.cacheAI !== false, expires: demo ? visitor.expires : null };
  },
});
const ai = aiCache.wrap(aiProfiles), withAI = (visitor, task) => aiProfiles.run(visitor, () => aiCache.run(visitor, task));
const discovery = openBookDiscovery(dir, { library, ai, demo, withAI, visitorForOwner: accounts.visitorForOwner, scheduler });
const dictionaries = openDictionaryManager(dir, { demo });
const lookupSynonyms = dictionaries.lookup;
const mandarin = dictionaries.mandarin;
const bookPinyin = openBookPinyin(dir, mandarin, { demo });
const nativeLanguage = (visitor) => readerSettings.get(visitor).preferences.nativeLanguage || '';
const learning = await openLearning(dir, library, demo, ai, { nativeLanguage, withAI, reserveStorage, scheduler, usage });
const readingTime = openReadingTime(dir, { section: (book, key) => learning.vocabulary.section(book, key) });
const toolsForBook = bookTools({ learning, ai });
const offlinePack = offlinePacks({ learning, mandarin, lookupSynonyms });
const readingAccount = (visitor) => ({ id: readerSettings.get(visitor).accountId, owner: visitor?.id || '', expires: visitor?.expires ?? null });
const proficiency = openProficiency(dir, { vocabulary:learning.vocabulary, readingTime, library, readerSettings, account:readingAccount,
  visitorForOwner: accounts.visitorForOwner, zoneFor: visitor => reviews.zoneFor(visitor) });
const reviews = openReviews(dir, {
  account: readingAccount, demo, activity: proficiency.activity,
  visitors: () => accounts.enabled ? accounts.list().filter(user => !user.disabled && (user.expiresAt == null || user.expiresAt > Date.now()))
    .map(user => accounts.visitorForOwner(accounts.ownerForUser(user.id))) : [undefined],
});
const userFonts = await openFonts(dir, { reserveStorage });
accountStorage = userStorage(dir, {
  extraBytes: owner => imageDrafts?.bytes(owner) || 0,
  policy: (owner) => demo ? { active: true, storageLimit: null } : accounts.policyForOwner(owner),
  paths: (owner) => [...library.storageFiles(owner), ...library.ownedBooks(owner).flatMap((book) => learning.storageFiles(book.id)),
    ...userFonts.storageFiles(readingAccount(accounts.visitorForOwner(owner)).id)],
});
const storageFor = (visitor) => demo ? library.storage(visitor) : accountStorage.summary(visitor?.id || '');
const covers = await openCoverSearch(dir,{demo});
const freeFonts = fontDownloads({fonts:userFonts,uploads:library.uploads});
const vocabularyMeaning = vocabularyMeanings({ vocabulary: learning.vocabulary, ai, lookupSynonyms });
const translations = demo ? null : openTranslations(dir, { accounts, library, learning, scheduler });
function afterImport(book, details = {}, visitor) {
  const source = library.getBook(book.id, visitor);
  proficiency.invalidate(visitor ?? accounts.visitorForOwner(source.owner, source.expires));
  learning.scheduleAudiobook(source, details);
  const target = details.sentenceTarget;
  if (target && !source.l1Folder && translations?.allowed(source.owner)
      && target === nativeLanguage(accounts.visitorForOwner(source.owner))) translations.sentences.queue(source, target);
}
const archive = await openArchive(dir, { usage, library, demo, scheduler, lookupTitle: lookupArchiveTitle, canUseShared: accounts.canUseArchiveKey, visitorForOwner: accounts.visitorForOwner, activeOwner: (owner) => accounts.policyForOwner(owner).active, onImport: (book, details) => scheduler.outside(() => afterImport(book, details)) });
const ocr = await openPDFOCR(dir, { library, demo, scheduler, onImport: (book) => scheduler.outside(() => learning.ensure(library.getBook(book.id))) });
const audiobookshelf = await openAudiobookshelf(dir, { library, learning, demo, scheduler });
const kavita = await openKavita(dir, { demo });
const webImports = await openBookImports(dir,{library,demo,scheduler,connector:kavita,reserveStorage,visitorForOwner:accounts.visitorForOwner,activeOwner:(owner)=>demo||accounts.policyForOwner(owner).active,onImport:(book,details)=>scheduler.outside(() => afterImport(book, details))});
imageDrafts = demo ? null : openImageDrafts(dir, { ocr, scheduler, reserveStorage, policy: accounts.policyForOwner,
  library, visitorForOwner: accounts.visitorForOwner, onImport: afterImport });
const pdfCleanup = demo ? null : openPdfCleanup(dir, { library, accounts, learning, scheduler, ai, withAI, lookupSynonyms });
const processes = openProcesses(dir, { pdfCleanup, imageDrafts, translations, accounts, library, webImports, archive, discovery, learning, demo, account: readingAccount, scheduler });
scheduler.resume();
const uploadLimit = limits?.upload ?? maxUpload;
const upload = multer({ dest: library.uploads, limits: { fileSize: uploadLimit, files: 1, fields: 14, fieldSize: 4096 } });
const audioUpload = multer({ dest: library.uploads, limits: { fileSize: maxAudioUpload, files: 1, fields: 1, fieldSize: 1024 } });
const chapterUpload = multer({ storage: chapterStorage(library.uploads), limits: { fileSize: maxAudioUpload, files: chapterFileLimit, fields: 1, fieldSize: 1024 } });
const demoUploads = demo ? [limitJobs({ perMinute: 32, perVisitor: 8 })] : [];
const demoGenerations = demo ? [limitJobs(demoAiLimits)] : [];
const demoDictionaryRequests = demo ? [limitJobs({ perMinute: 600, perVisitor: 240 })] : [];
const app = express();
const parseApiBody = express.json({ limit: '320kb', strict: true });
app.disable('x-powered-by');
// Keep route and authorization matching consistent, including owner-only tools.
app.set('case sensitive routing', true);
if (demoHost) app.use(publicDemoOnly(demoHost));

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' data: blob:; font-src 'self' data: blob:; media-src 'self' blob: data:; frame-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; object-src 'none'",
  });
  next();
});

app.get('/healthz', (_, res) => res.type('text/plain').send('ok'));

// KOReader clients authenticate with x-auth-user/x-auth-key. Only this isolated
// router accepts those headers; they never grant access to the library/settings.
app.use('/kosync', progressSync.router);

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (['GET', 'HEAD'].includes(req.method)) return next();
  const site = req.get('Sec-Fetch-Site');
  const origin = req.get('Origin');
  if (site ? !['same-origin', 'none'].includes(site)
    : origin && ![`http://${req.get('Host')}`, `https://${req.get('Host')}`].includes(origin)) {
    return next(new RequestError(403, 'Open Langy Reader directly to make this change.'));
  }
  next();
});


const isAdministrator = (req) => !accounts.enabled || req.visitor?.role === 'admin';
const usesOwnerAudiobookshelf = (req) => !accounts.enabled || req.visitor?.id === '';
const accountInfo = (req, visitor) => ({ ...accounts.describe(visitor), savedUsers: accounts.savedUsers(req, visitor?.userId), legacyAccount: visitor?.id === '', readerAccountId: visitor ? readerSettings.get(visitor).accountId : null });
app.get('/api/account', async (req, res) => { req.visitor = await accounts.identify(req); res.json(accountInfo(req, req.visitor)); });
app.post('/api/account/login', parseApiBody, async (req, res) => {
  if (!accounts.enabled) throw new RequestError(403, 'Accounts are not enabled on this installation.');
  if (req.body?.rememberMe !== undefined && typeof req.body.rememberMe !== 'boolean') throw new RequestError(422, 'Choose whether to remember this sign-in.');
  if (req.body?.keepCurrent !== undefined && typeof req.body.keepCurrent !== 'boolean') throw new RequestError(422, 'Choose whether to keep the current sign-in.');
  const visitor = await accounts.authenticate(req.body?.username, req.body?.password, { source: `login:${req.ip}` });
  if (!visitor) return res.status(401).json({ error: 'Incorrect username or password.' });
  const keepCurrent = req.body?.keepCurrent === true;
  accounts.issue(req, res, visitor, { rememberMe: req.body?.rememberMe === true, keepCurrent });
  res.json(keepCurrent ? { signedIn: true } : accountInfo(req, visitor));
});
app.post('/api/account/switch', parseApiBody, (req, res) => {
  if (!accounts.enabled || typeof req.body?.id !== 'string') throw new RequestError(422, 'Choose a signed-in account.');
  accounts.switchUser(req, res, req.body.id);
  res.json({ switched: true });
});
app.post('/api/account/logout', parseApiBody, (req, res) => {
  accounts.logout(req, res, req.body?.all === true); res.json({ signedOut: true });
});
app.use(async (req, res, next) => {
  if (demo || !accounts.enabled || !/^\/(?:api|opds)(?:\/|$)/iu.test(req.path)) return next();
  req.visitor = await accounts.identify(req);
  if (req.visitor) {
    // A background tab may still be flushing progress while another tab changes the cookie.
    if (req.get('X-Langy-Account') && req.get('X-Langy-Account') !== req.visitor.userId) {
      return res.status(409).json({ error: 'The active account changed.', authenticationRequired: true });
    }
    if (req.visitor.safeMode && !safeModeAllows(req.method, req.path)) {
      throw new RequestError(403, 'This action is unavailable in Safe mode.');
    }
    return next();
  }
  if (req.path.startsWith('/opds')) res.set('WWW-Authenticate', 'Basic realm="Langy Reader", charset="UTF-8"');
  res.status(401).json({ error: 'Sign in to Langy Reader.', authenticationRequired: true });
});
// A reviewed book can contain corrections to hundreds of pages in one atomic save.
if (!demo) app.post('/api/books/:id/pdf-review/cleanup/jobs', express.json({ limit: '16mb', strict: true }));
if (!demo) app.put('/api/books/:id/pdf-review', express.json({ limit: '16mb', strict: true }));
app.use('/api', parseApiBody);
registerPlaybackRemote(app, { accounts, demo, library });
app.get('/api/sharing/recipients', (req, res) => {
  if (!req.visitor?.authenticated) throw new RequestError(403, 'Sign in on a self-hosted installation to choose sharing recipients.');
  res.json({ users: accounts.sharingUsers(req.visitor) });
});
app.post('/api/account/password', async (req, res) => {
  if (!accounts.enabled) throw new RequestError(403, 'Accounts are not enabled.');
  const verified = await accounts.authenticate(req.visitor.username, req.body?.currentPassword, { source: `password:${req.ip}` });
  if (!verified) throw new RequestError(403, 'The current password is incorrect.');
  const rememberMe = accounts.remembered(req);
  await accounts.resetPassword(req.visitor.userId, req.body?.newPassword);
  accounts.issue(req, res, req.visitor, { rememberMe }); res.json({ saved: true });
});
app.get('/api/admin/users', async (req, res) => { accounts.requireAdmin(req.visitor); res.json({ users: await Promise.all(accounts.list().map(async (user) => ({ ...user, storage: await accountStorage.summary(accounts.ownerForUser(user.id)) }))) }); });
app.post('/api/admin/users', async (req, res) => {
  accounts.requireAdmin(req.visitor); const user = await accounts.create(req.body ?? {}); await aiProfiles.prepare(user); res.status(201).json(user);
});
app.patch('/api/admin/users/:id', (req, res) => { accounts.requireAdmin(req.visitor); res.json(accounts.update(req.params.id, req.body ?? {})); scheduler.wake(true); });
app.post('/api/admin/users/:id/sessions/revoke', (req, res) => { accounts.requireAdmin(req.visitor); res.json(accounts.revokeSessions(req.params.id)); });
app.post('/api/admin/users/:id/password', async (req, res) => { accounts.requireAdmin(req.visitor); res.json(await accounts.resetPassword(req.params.id, req.body?.password)); });
app.use('/opds', opdsRouter({ library: demo ? publicSampleLibrary(library) : library, onDownload: demo ? undefined : progressSync.bookDocument }));
app.use((req, _res, next) => {
  if (accounts.enabled && !usesOwnerAudiobookshelf(req) && /^\/api\/(?:audiobookshelf(?:\/|$)|settings\/audiobookshelf(?:\/|$))/u.test(req.path) && (req.method !== 'GET' || req.path.startsWith('/api/audiobookshelf/'))) throw new RequestError(403, 'Audiobookshelf is managed by the instance owner.');
  if (accounts.enabled && !isAdministrator(req)) {
    const service = /^\/api\/(?:settings\/(?:learning|audiobookshelf|ocr|covers)(?:\/|$)|audiobookshelf(?:\/|$))/u.test(req.path);
    if (service && (req.method !== 'GET' || req.path.startsWith('/api/audiobookshelf/'))) throw new RequestError(403, 'Server connections are managed by the administrator.');
  }
  next();
});
app.use('/api/books/:id', (req, _res, next) => {
  if (demo) return next();
  const book = library.getBook(req.params.id, req.visitor);
  if (accounts.enabled && /^\/audiobookshelf(?:\/|$)/u.test(req.path) && !usesOwnerAudiobookshelf(req) && (req.method !== 'GET' || req.path !== '/audiobookshelf')) throw new RequestError(403, 'Audiobookshelf is managed by the instance owner.');
  if (book.owner && /^\/audiobookshelf(?:\/|$)/u.test(req.path) && req.path !== '/audiobookshelf')
    throw new RequestError(403, 'Member audiobooks stay in Langy.');
  const modifiesBook = !['GET', 'HEAD'].includes(req.method) && (req.path === '/' && ['PATCH','DELETE'].includes(req.method)
    || /^\/(?:cover|learning|reading-estimate|narration|recordings|ivoox|audio|ocr|audiobookshelf)(?:\/|$)/u.test(req.path));
  if (modifiesBook && book.canEdit === false) throw new RequestError(403, 'Only the book owner can change this shared book.');
  next();
});
app.use('/api', (req, _res, next) => demo ? next() : withAI(req.visitor, next));

if (demo) {
  const identifyVisitor = await visitorMiddleware(dir);
  app.use(['/api/library', '/api/categories', '/api/books', '/api/fonts', '/api/storage', '/api/vocabulary', '/api/discovery', '/api/processes', '/api/settings/reader', '/api/settings/ai-cache', '/api/reading-time', '/api/imports/convert', '/api/imports/web', '/api/proficiency'], identifyVisitor);
  if (demoHost) {
    const blocked = () => { throw new RequestError(403, 'External services are unavailable in the public demo.'); };
    app.use(['/api/discovery', '/api/fonts/catalogue', '/api/fonts/download', '/api/covers', '/api/book-catalogue'], blocked);
    app.post('/api/ai/phrase', (req, _res, next) => req.body?.web === true ? blocked() : next());
  }
  app.post(['/api/ai/word', '/api/ai/summary', '/api/ai/phrase', '/api/mandarin/word', '/api/mandarin/readings', '/api/mandarin/pinyin'], identifyVisitor);
  await library.pruneDemoBooks();
  await learning.prune();
  setInterval(() => library.pruneDemoBooks().then(() => learning.prune()).catch(console.error), 15 * 60_000).unref();
} else {
  app.get('/api/settings/ai', (_, res) => res.json(ai.settings()));
  app.put('/api/settings/ai', async (req, res) => res.json(await ai.save(req.body ?? {})));
  app.delete('/api/settings/ai/key', async (_req, res) => res.json(await ai.removeKey()));
  app.delete('/api/settings/ai/override', async (_req, res) => res.json(await aiProfiles.useServer()));
  app.post('/api/settings/ai/models', async (req, res) => res.json({ models: await ai.models(req.body ?? {}) }));
  app.put('/api/settings/learning', (req, res) => res.json(learning.save(req.body ?? {})));
  app.delete('/api/settings/learning/key', (_req, res) => res.json(learning.save({ ...learning.settings(), clearKey: true })));
  app.post('/api/settings/learning/voices', async (req, res) => res.json(await learning.voices()));
  app.put('/api/settings/archive', async (req, res) => res.json(await archive.save(req.body ?? {}, req.visitor)));
  app.delete('/api/settings/archive/key', async (req, res) => res.json(await archive.removeKey(req.visitor)));
  app.post('/api/imports/anna', (req, res) => res.status(202).json(archive.queue(req.body ?? {}, req.visitor)));
  app.get('/api/imports/anna', (req, res) => res.json({ jobs: archive.list(req.visitor) }));
  app.post('/api/imports/anna/batch', (req, res) => res.status(202).json(archive.queueBatch(req.body ?? {}, req.visitor)));
  app.post('/api/imports/anna/:id/retry', (req, res) => res.status(202).json(archive.retry(req.params.id, req.visitor)));
  app.post('/api/imports/anna/:id/title/retry', (req, res) => res.status(202).json(archive.retryTitle(req.params.id, req.visitor)));
  app.patch('/api/imports/anna/:id/title', (req, res) => res.json(archive.setTitle(req.params.id, req.body, req.visitor)));
  app.delete('/api/imports/anna/:id', (req, res) => res.json(archive.cancel(req.params.id, req.visitor)));
  app.get('/api/imports/anna/:id', (req, res) => res.json(archive.job(req.params.id, req.visitor)));
  app.post('/api/imports/anna/:id/continue', (req, res) => res.status(202).json(archive.continue(req.params.id, req.body, req.visitor)));
  app.post('/api/imports/anna/:id/file', upload.single('file'), async (req, res) => res.json(await archive.accept(req.params.id, req.file, req.body?.details, req.visitor)));
}

if (demo) app.use('/api', (req, _res, next) => withAI(req.visitor, next));
app.delete('/api/settings/ai-cache', (req, res) => { aiCache.clear(req.visitor); res.json({ cleared: true }); });
app.get('/api/settings/reader', (req, res) => res.json(readerSettings.get(req.visitor)));
app.patch('/api/settings/reader', (req, res) => {
  const result = readerSettings.patch(req.body, req.visitor);
  if (!result.conflict && result.preferences.cacheAI === false) aiCache.clear(req.visitor);
  res.status(result.conflict ? 409 : 200).json(result);
});
if (translations) {
  app.get('/api/settings/translation', (req, res) => res.json(translations.settings(isAdministrator(req))));
  app.put('/api/settings/translation', (req, res) => {
    if (!isAdministrator(req)) throw new RequestError(403, 'Only the administrator can configure book translation.');
    res.json(translations.save(req.body ?? {}));
  });
  const source = req => {
    const book = library.getBook(req.params.id, req.visitor);
    if (!book.canEdit) throw new RequestError(403, 'Only the owner can translate this book.');
    return book;
  };
  app.get('/api/books/:id/translation', (req, res) => {
    const book = source(req), native = nativeLanguage(req.visitor);
    res.json({ ...translations.status(book, native), native });
  });
  app.get('/api/books/:id/sentence-translations', (req, res) => {
    const key = typeof req.query.key === 'string' ? req.query.key : '';
    const book = source(req);
    const target = req.query.target ?? translations.sentences.current(book, nativeLanguage(req.visitor))?.target;
    if (target !== undefined && (typeof target !== 'string' || target.length > 64)) throw new RequestError(422, 'Choose a translation language.');
    res.json(translations.sentences.read(book, target, key));
  });
  app.post('/api/books/:id/sentence-translations', (req, res) => {
    res.status(202).json(translations.queueSentences(source(req), req.body?.target, nativeLanguage(req.visitor)));
  });
  app.post('/api/books/:id/translation', (req, res) => {
    const book = source(req), native = nativeLanguage(req.visitor);
    // Only the separate-EPUB action can create a library item, even when
    // an older browser still posts the old "Translate book" payload.
    if (req.body?.mode === 'epub') translations.queue(book, req.body);
    else translations.queueSentences(book, req.body?.target, native);
    res.status(202).json({ ...translations.status(book, req.body?.target || native), native });
  });
  app.post('/api/books/:id/translation/preview', async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    res.json(await translations.preview(source(req), req.body ?? {}, controller.signal));
  });
}
app.get('/api/settings/covers',(req,res)=>{const config=covers.settings();res.json(accounts.enabled&&!isAdministrator(req)?{configurable:false,hasGoogleKey:config.hasGoogleKey,amazonConnected:config.amazonConnected}:config);});
app.put('/api/settings/covers',async(req,res)=>res.json(await covers.save(req.body ?? {})));
app.post('/api/covers/search',async(req,res)=>res.json(await covers.search(req.body ?? {},req.visitor?.id||'')));
app.get('/api/covers/previews/:id',async(req,res)=>{const image=await covers.preview(req.params.id,req.visitor?.id||'');res.set('Cache-Control','private, no-store').type(image.thumbnailType).send(image.thumbnail);});
app.get('/api/fonts', async (req, res) => res.json({ accountId: readingAccount(req.visitor).id, fonts: await userFonts.list(readingAccount(req.visitor).id) }));
const fontUpload = multer({ dest: library.uploads, limits: { fileSize: fontUploadLimit, files: 1, fields: 1, fieldSize: 400 } }).single('file');
app.post('/api/fonts', ...demoUploads, (req, res, next) => { req.fontUpload = true; fontUpload(req, res, next); }, async (req, res) => res.status(201).json(await userFonts.add(req.file, readingAccount(req.visitor), req.body?.name)));
app.get('/api/fonts/catalogue', async (req,res) => res.json(await freeFonts.search(req.query.q)));
app.get('/api/fonts/catalogue/:id', async (req,res) => res.json(await freeFonts.variants(req.params.id)));
app.post('/api/fonts/download', ...demoUploads, async (req,res) => {
  const controller=new AbortController();res.on('close',()=>controller.abort());if(res.destroyed)controller.abort();
  const font=await freeFonts.download(req.body ?? {},readingAccount(req.visitor),controller.signal);
  if(!controller.signal.aborted)res.status(201).json(font);
});
app.get('/api/fonts/:id/file', (req, res) => { const font = userFonts.file(req.params.id, readingAccount(req.visitor).id); res.set('Cache-Control', 'private, no-store').set('X-Content-Type-Options', 'nosniff').type(font.type).sendFile(font.path, { dotfiles: 'allow', cacheControl: false }); });
app.delete('/api/fonts/:id', async (req, res) => { await userFonts.remove(req.params.id, readingAccount(req.visitor).id); res.json({ fonts: await userFonts.list(readingAccount(req.visitor).id) }); });
app.get('/api/settings/learning', (req, res) => res.json({ ...learning.settings(), ...(accounts.enabled && !isAdministrator(req) ? { configurable: false, managed: true } : {}) }));
app.get('/api/settings/ocr', (req, res) => res.json(accounts.enabled && !isAdministrator(req) ? { configurable: false, managed: true, provider: ocr.settings().provider } : ocr.settings()));
app.put('/api/settings/ocr', async (req, res) => res.json(await ocr.save(req.body ?? {})));
app.delete('/api/settings/ocr/key', async (_req, res) => res.json(await ocr.removeKey()));
app.get('/api/settings/audiobookshelf', (req, res) => res.json(usesOwnerAudiobookshelf(req) ? audiobookshelf.settings() : { configurable: false, managed: true, connected: false, hasKey: false }));
app.put('/api/settings/audiobookshelf', async (req, res) => res.json(await audiobookshelf.save(req.body ?? {})));
app.patch('/api/settings/audiobookshelf/categories/:id', async (req, res) => {
  if (!library.snapshot(req.visitor).categories.some((category) => category.id === req.params.id)) throw new RequestError(404, 'Folder not found.');
  res.json(await audiobookshelf.linkCategory(req.params.id, req.body?.destination));
});
if (!demo) app.delete('/api/settings/audiobookshelf/key', async (_req, res) => res.json(await audiobookshelf.removeKey()));
app.get('/api/audiobookshelf/libraries', async (_req, res) => res.json(await audiobookshelf.libraries()));
app.get('/api/audiobookshelf/libraries/:id/items', async (req, res) => res.json(await audiobookshelf.items(req.params.id, Number(req.query.page || 0))));
app.get('/api/books/:id/audiobookshelf', (req, res) => res.json(usesOwnerAudiobookshelf(req) ? audiobookshelf.status(library.getBook(req.params.id, req.visitor)) : { configurable: false, connected: false, managed: true, jobs: [] }));
app.put('/api/books/:id/audiobookshelf/options', (req, res) => res.json(audiobookshelf.saveOptions(library.getBook(req.params.id, req.visitor), req.body)));
app.post('/api/books/:id/audiobookshelf/export', (req, res) => res.status(202).json(audiobookshelf.queue(library.getBook(req.params.id, req.visitor), 'export', req.body ?? {})));
app.post('/api/books/:id/audiobookshelf/import', (req, res) => res.status(202).json(audiobookshelf.queue(library.getBook(req.params.id, req.visitor), 'import', req.body ?? {})));
app.post('/api/books/:id/audiobookshelf/jobs/:job/decision', async (req, res) => res.json(await audiobookshelf.decide(library.getBook(req.params.id, req.visitor), req.params.job, req.body?.replace)));
app.post('/api/books/:id/audiobookshelf/jobs/:job/check', (req, res) => res.status(202).json(audiobookshelf.checkUpload(library.getBook(req.params.id, req.visitor), req.params.job)));
app.post('/api/books/:id/ocr/jobs/:job/retry', (req, res) => res.status(202).json(ocr.retry(library.getBook(req.params.id, req.visitor), req.params.job)));
app.post('/api/books/:id/audiobookshelf/link', async (req, res) => res.json(await audiobookshelf.attach(library.getBook(req.params.id, req.visitor), req.body ?? {})));
app.get('/api/books/:id/audiobookshelf/progress', async (req, res) => res.json(await audiobookshelf.remote(library.getBook(req.params.id, req.visitor), req.query.recording)));
app.put('/api/books/:id/audiobookshelf/progress', async (req, res) => {
  const result = await audiobookshelf.push(library.getBook(req.params.id, req.visitor), req.body ?? {}); res.status(result.conflict ? 409 : 200).json(result);
});
app.get('/api/books/:id/ocr', async (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  let languages = [], error;
  if (!demo && book.format === 'pdf') { try { languages = await ocr.languages(); } catch (failure) { error = failure.message; } }
  res.json({ available: !demo && book.format === 'pdf', job: ocr.status(book), revision: book.contentRevision,
    epubRevision: learning.epubRevision(book), languages, error, provider: ocr.settings().provider });
});
if (!demo) {
  app.get('/api/books/:id/text-errors', (req, res) => {
    res.set('Cache-Control', 'private, no-store').json({ reports: library.textReports(req.params.id, req.visitor) });
  });
  app.post('/api/books/:id/text-errors', (req, res) => {
    res.json(library.reportText(req.params.id, req.body ?? {}, req.visitor));
  });
  app.delete('/api/books/:id/text-errors/:report', (req, res) => {
    library.resolveTextReport(req.params.id, req.params.report, req.visitor);
    res.sendStatus(204);
  });
  app.get('/api/books/:id/epub-text', (req, res) => {
    const book = library.getBook(req.params.id, req.visitor);
    // A draft export must start with the saved OCR, including matches the
    // editor is restoring. Shared readers always receive the saved edition.
    res.json(learning.epubText(book, { beforePatterns: req.query.edit === '1' && book.canEdit !== false }));
  });
}
{
  const editableEpub = (req, { allowTextEdition = false } = {}) => {
    const book = library.getBook(req.params.id, req.visitor);
    if (book.canEdit === false) throw new RequestError(403, 'Only the book owner can edit its audiobook text or timing.');
    // PDF editions share the saved chapter index. Audio timing still uses
    // the PDF-specific endpoints and must never treat a PDF as an EPUB file.
    if (!demo && allowTextEdition && book.format === 'pdf') {
      // Completed scans can open the editor while their first index is
      // finishing. The normal editor poll waits for ready text before saving.
      if (!book.ocrComplete && !learning.epubRevision(book)) throw new RequestError(409, 'The simplified EPUB needs indexed OCR or revised PDF text.');
      return book;
    }
    if (book.format !== 'epub') throw new RequestError(422, 'Choose an EPUB book.');
    return book;
  };
  app.get('/api/books/:id/epub-narration', async (req, res) => {
    const book = editableEpub(req, { allowTextEdition: true });
    await learning.refreshEpubTitles(book);
    res.json(learning.epubAudioText(book, req.query.key));
  });
  app.put('/api/books/:id/epub-narration', (req, res) => res.json(learning.saveEpubAudioText(editableEpub(req, { allowTextEdition: true }), req.body)));
  if (!demo) {
  app.get('/api/books/:id/epub-timing', (req, res) => {
    const book = editableEpub(req);
    const result = learning.epubTiming.list(book);
    if (!result.recordings.length) result.uploads = learning.recordings.list(book).map(({ id, name, state }) => ({ id, name, state }));
    res.json(result);
  });
  app.get('/api/books/:id/epub-timing/:recording', (req, res) => res.json(learning.epubTiming.get(editableEpub(req), req.params.recording, req.query.key)));
  app.put('/api/books/:id/epub-timing/:recording', (req, res) => res.json(learning.epubTiming.save(editableEpub(req), req.params.recording, req.body)));
  }
}
if (!demo) {
  const editablePDF = (req) => {
    const book = library.getBook(req.params.id, req.visitor);
    if (book.canEdit === false) throw new RequestError(403, 'Only the book’s owner can change its PDF text or audio timing.');
    if (book.format !== 'pdf') throw new RequestError(422, 'Choose a PDF book.');
    return book;
  };
  app.get('/api/books/:id/pdf-review', (req, res) => {
    const book = editablePDF(req), review = learning.pdfReview(book, Number(req.query.page ?? 1));
    if (review.state === 'ready' && req.query.fromReader !== '1' && (review.page.number === 1 || req.query.includeCleanup === '1')) {
      const job = pdfCleanup.get(book, true);
      if (job && job.revision !== review.revision) pdfCleanup.forget(book.id, job.id);
      else review.cleanup = job;
    }
    res.json(review);
  });
  app.put('/api/books/:id/pdf-review', (req, res) => {
    const book = editablePDF(req);
    if (req.body?.fromReader && pdfCleanup.hasReview(book, req.body.revision))
      throw new RequestError(409, 'Finish reviewing the PDF cleanup before correcting this passage.', 'PDF_CLEANUP_PENDING');
    const result = learning.savePdfReview(book, req.body ?? {});
    if (result.revision !== req.body?.revision) pdfCleanup.forget(book.id);
    else if (req.body?.cleanupId) pdfCleanup.forget(book.id, req.body.cleanupId);
    res.json(result);
  });
  const cleanupPath = '/api/books/:id/pdf-review/cleanup';
  app.post(cleanupPath + '/jobs', (req, res) => res.status(202).json({ job: pdfCleanup.queue(editablePDF(req), req.body ?? {}) }));
  app.get(cleanupPath, (req, res) => res.json({ job: pdfCleanup.get(editablePDF(req)) }));
  app.post(cleanupPath + '/:job/stop', (req, res) => res.json({ job: pdfCleanup.stop(editablePDF(req), req.params.job) }));
  app.delete(cleanupPath + '/:job', (req, res) => {
    pdfCleanup.forget(editablePDF(req).id, req.params.job);
    res.sendStatus(204);
  });
  // Older clients still request a single synchronous page.
  app.post(cleanupPath, async (req, res) => {
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    res.json(await pdfCleanup.cleanPage(editablePDF(req), req.body ?? {}, controller.signal));
  });
  app.get('/api/imports/image-ocr', async (_req, res) => res.json({ languages: await ocr.languages() }));
  const uploadPage = multer({ limits: { files: 1, fields: 3, fileSize: maxPdfBoxImageBytes, fieldSize: 128 } }).single('image');
  const drafts = '/api/imports/image-drafts';
  const owner = req => req.visitor?.id || '';
  app.get(drafts, (req, res) => {
    const account = owner(req);
    const pending = imageDrafts.list().some(row => row.owner === account && ['queued', 'running', 'importing'].includes(row.state));
    res.json({ scans: imageDrafts.saved(account), pending });
  });
  app.post(drafts + '/import', (req, res) => {
    imageDrafts.importSaved(req.body?.ids, owner(req));
    res.status(202).json({ queued: true });
  });
  app.post(drafts, (req, res) => res.status(201).json(imageDrafts.create(owner(req), req.body)));
  app.post(drafts + '/:id/pages/:index', (req, res, next) => {
    req.imagePageUpload = true;
    uploadPage(req, res, next);
  }, async (req, res) => {
    await imageDrafts.upload(req.params.id, owner(req), Number(req.params.index), req.file?.buffer);
    res.sendStatus(204);
  });
  app.post(drafts + '/:id/start', (req, res) => {
    imageDrafts.start(req.params.id, owner(req));
    res.status(202).json({ queued: true });
  });
  app.get(drafts + '/:id', (req, res) => res.json(imageDrafts.review(req.params.id, owner(req))));
  app.get(drafts + '/:id/pages/:index', (req, res) =>
    res.type('jpeg').send(imageDrafts.page(req.params.id, owner(req), Number(req.params.index))));
  app.delete(drafts + '/:id', (req, res) => {
    imageDrafts.discard(req.params.id, owner(req), req.query.incomplete === '1');
    res.sendStatus(204);
  });
  app.post('/api/imports/image-ocr', (req, res, next) => {
    req.imagePageUpload = true;
    uploadPage(req, res, next);
  }, async (req, res) => {
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    let layout;
    try { if (req.body?.layout) layout = JSON.parse(req.body.layout); }
    catch { throw new RequestError(422, 'Invalid OCR page layout.'); }
    const text = await ocr.extractPage(req.file?.buffer, req.body?.language, controller.signal, { layout, chapterBreaks: req.body?.chapterBreaks === '1' });
    res.json({ text });
  });
  const uploadBoxes = multer({ limits: { files: maxPdfBoxes, fields: 2, fileSize: maxPdfBoxImageBytes, fieldSize: 1024 } }).array('image', maxPdfBoxes);
  app.post('/api/books/:id/pdf-review/ocr', (req, res, next) => {
    editablePDF(req);
    if (Number(req.get('Content-Length')) > maxPdfBoxUpload + 8192) throw new RequestError(413, 'These boxes are too large to scan together. Use smaller boxes.');
    req.pdfBoxUpload = true;
    uploadBoxes(req, res, next);
  }, async (req, res) => {
    const book = editablePDF(req), review = learning.pdfReview(book, Number(req.body?.page));
    if (review.state !== 'ready' || review.revision !== req.body?.revision) throw new RequestError(409, 'The PDF or its reviewed text changed. Reopen the editor before extracting.');
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const texts = await ocr.extractBoxes(book, (req.files || []).map(({ buffer }) => buffer), controller.signal);
    res.json({ texts });
  });
  app.get('/api/books/:id/pdf-timing/:recording', (req, res) => res.json(learning.pdfTiming(editablePDF(req), req.params.recording)));
  app.put('/api/books/:id/pdf-timing/:recording', (req, res) => res.json(learning.savePdfTiming(editablePDF(req), req.params.recording, req.body ?? {})));
}
function bookForDownload(req) {
  // Native downloads use the active session cookie and cannot set X-Langy-Account.
  if (req.query.account !== undefined && req.query.account !== req.visitor?.userId)
    throw new RequestError(409, 'The active account changed.');
  return library.getBook(req.params.id, req.visitor);
}
app.get('/api/books/:id/download.epub', async (req, res) => {
  const book = bookForDownload(req);
  const title = downloadTitle(book.title.replace(/\.(epub|pdf)$/iu, ''));
  res.set('Cache-Control', 'private, no-store');
  if (book.format === 'epub') {
    const name = 'Langy - ' + title + '.epub';
    const { epubPatterns, chapterTitles } = learning.epubReaderOptions(book);
    if (!epubPatterns && !chapterTitles) return res.download(library.filePath(book), name, { dotfiles: 'allow' });
    const source = await readFile(library.filePath(book));
    const bytes = await exportEpub(source, { epubPatterns, chapterTitles, spaceHeadings: Boolean(chapterTitles) }, {
      parser: new DOMParser({ onError() {} }), serializer: new XMLSerializer(),
    });
    return res.attachment(name).send(Buffer.from(bytes));
  }
  // Use the same reviewed text and page selection as the simplified reader.
  const bytes = await pdfEpub(book, learning.epubText(book));
  res.attachment('Langy - ' + title + ' - Simplified.epub').send(Buffer.from(bytes));
});
app.get('/api/books/:id/bookmarks.txt', (req, res) => {
  const book = bookForDownload(req);
  const entries = library.bookmarks(book.id, req.visitor, { includeExcerpts: true });
  res.set('Cache-Control', 'private, no-store').attachment(bookmarkFilename(book.title))
    .type('text/plain').send(bookmarkText(book, entries));
});
app.get('/api/books/:id/bookmarks', (req, res) => res.json({ bookmarks: library.bookmarks(req.params.id, req.visitor) }));
app.get('/api/books/:id/search', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  res.json(toolsForBook.search(book, req.query.q, { original: req.query.view !== 'epub' || book.format !== 'pdf' }));
});
app.get('/api/books/:id/offline', async (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  const pack = await offlinePack(book, req.query.recording);
  if (book.format === 'epub') pack.book = { ...pack.book, ...learning.epubReaderOptions(book) };
  pack.narration.absConnected = (usesOwnerAudiobookshelf(req) && audiobookshelf.progressEnabled(book)); res.json(pack);
});
app.post('/api/books/:id/bookmarks/remove', (req, res) => res.json(library.removeBookmarkTarget(req.params.id, req.body?.target, req.visitor)));
app.post('/api/books/:id/character-guide', ...demoGenerations, async (req, res) => {
  const controller = new AbortController(); res.on('close', () => controller.abort());
  res.json(await toolsForBook.guide(library.getBook(req.params.id, req.visitor), req.body ?? {}, controller.signal));
});
app.post('/api/books/:id/question', ...demoGenerations, async (req, res) => {
  const controller = new AbortController(); res.on('close', () => controller.abort());
  res.json(await toolsForBook.question(library.getBook(req.params.id, req.visitor), req.body ?? {}, controller.signal));
});
app.post('/api/books/:id/bookmarks', (req, res) => res.json(library.saveBookmark(req.params.id, req.body ?? {}, req.visitor)));
app.delete('/api/books/:id/bookmarks/:bookmark', (req, res) => res.json(library.removeBookmark(req.params.id, req.params.bookmark, req.visitor)));
app.post('/api/books/:id/ocr', (req, res) => res.status(202).json(ocr.queue(library.getBook(req.params.id, req.visitor), req.body ?? {})));
app.get('/api/settings/archive', (req, res) => res.json(archive.settings(req.visitor)));
app.get('/api/settings/sync', (req, res) => res.json(progressSync.settings(req.visitor)));
if (!demo) {
  app.get('/api/books/:id/progress', async (req, res) => res.json(await progressSync.get(library.getBook(req.params.id, req.visitor), req.visitor)));
  app.put('/api/books/:id/progress', async (req, res) => {
    const result = await progressSync.put(library.getBook(req.params.id, req.visitor), req.body, req.visitor);
    res.status(result.conflict ? 409 : 200).json(result);
  });
}
app.get('/api/settings/opds', (req, res) => res.json({
  available: true, ...(demo ? { sampleOnly: true } : {}), path: '/opds', username: !demo && accounts.enabled ? req.visitor?.username || process.env.READER_USER || 'reader' : '',
  authenticated: !demo && accounts.enabled, pageSize: opdsPageSize,
}));
app.get('/api/storage', async (req, res) => res.json(await storageFor(req.visitor)));
app.get('/api/proficiency', (req,res)=>res.json(proficiency.summary(req.visitor)));
app.put('/api/proficiency', (req,res)=>res.json(proficiency.save(req.body ?? {},req.visitor)));
app.get('/api/proficiency/reviews', async (req,res) => {
  res.set('Cache-Control','private, no-store').json(await reviews.catalogue(req.visitor,req.query.zone));
});
if (!demo) app.post('/api/proficiency/reviews/preview', async (req,res) => {
  res.json(await reviews.catalogue(req.visitor, req.body?.zone, true));
});
app.get('/api/proficiency/reviews/:year/languages', (req,res) => {
  const { year } = req.params;
  const details = /^[0-9]{4}$/u.test(year) ? reviews.details(req.visitor, Number(year)) : undefined;
  if (!details) throw new RequestError(404,'This reading review is unavailable.');
  res.set('Cache-Control','private, no-store').json(details);
});
app.get('/api/proficiency/reviews/:year.png', async (req,res) => {
  const year = req.params.year;
  const image = /^[0-9]{4}$/u.test(year) && await reviews.image(req.visitor, Number(year));
  if (!image) throw new RequestError(404,'This reading review is unavailable.');
  const suffix = image.previewDate ? '-Preview-' + image.previewDate : '';
  res.set('Cache-Control','private, no-store').type('png').set('Content-Disposition',`inline; filename="Langy-${year}-Year-in-Review${suffix}.png"`).send(Buffer.from(image.png));
});
app.get('/api/reading-time', (req, res) => res.json(readingTime.summary(readingAccount(req.visitor))));
app.post('/api/books/:id/reading-time', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor), account = readingAccount(req.visitor);
  try {
    const result = readingTime.record(book, req.body ?? {}, account);
    if (result.recordedMs > 0) proficiency.changed(req.visitor);
    res.json(result);
  }
  catch (error) { if (error.accountChanged) return res.status(409).json({ error: error.message, accountChanged: true }); throw error; }
});
app.get('/api/discovery', (req, res) => res.json(discovery.status(req.visitor)));
app.get('/api/book-catalogue/gutenberg',async(req,res)=>res.json(await webImports.catalogue(req.query.q,Number(req.query.page||1))));
app.post('/api/imports/web', (req,res)=>res.status(202).json(webImports.queue(req.body ?? {},req.visitor)));
app.get('/api/settings/kavita', (req,res)=>res.json(kavita.settings(req.visitor)));
app.put('/api/settings/kavita', async(req,res)=>res.json(await kavita.save(req.body ?? {},req.visitor)));
app.delete('/api/settings/kavita', (req,res)=>res.json(kavita.remove(req.visitor)));
app.get('/api/kavita/catalogue', async(req,res)=>res.json(await kavita.catalogue(req.visitor,req.query)));
app.get('/api/kavita/covers/:id', async(req,res)=>{const image=await kavita.cover(req.params.id,req.visitor);res.set('Cache-Control','private, no-store').type(image.thumbnailType).send(image.thumbnail);});
app.post('/api/imports/kavita', (req,res)=>res.status(202).json(webImports.queueKavita(req.body ?? {},req.visitor)));
const conversionUpload = multer({dest:library.uploads,limits:{fileSize:Math.min(uploadLimit,conversionLimit),files:1,fields:14,fieldSize:4096}}).single('file');
app.post('/api/imports/convert', ...demoUploads, (req,res,next)=>{req.conversionUpload=true;conversionUpload(req,res,next);}, async(req,res)=>res.status(202).json(await webImports.queueFile(req.file,req.body ?? {},req.visitor)));
app.get('/api/imports/web', (req,res)=>res.json({jobs:webImports.list(req.visitor)}));
app.post('/api/imports/web/:id/retry',(req,res)=>res.status(202).json(webImports.retry(req.params.id,req.visitor)));
app.get('/api/processes', (req, res) => res.json(processes.list(req.visitor)));
app.post('/api/admin/requests/:id', (req,res) => {
  accounts.requireAdmin(req.visitor);
  const job = processes.list(req.visitor).jobs.find(item => item.id === req.params.id && item.approval);
  if (!job || typeof req.body?.approve !== 'boolean') throw new RequestError(409,'Refresh the queue and select a pending request.');
  const owner = accounts.ownerForUser(job.requesterId);
  if (req.body.approve) usage.approve(owner, job.id);
  else {
    const id = job.id.slice(job.id.indexOf(':') + 1), visitor = accounts.visitorForOwner(owner);
    if (job.kind === 'archive') archive.cancel(id, visitor, { denied:true });
    else learning.cancelProcess(job.kind,library.getBook(job.bookId, visitor),id,{ denied:true });
  }
  scheduler.wake(true);
  res.json({ approved:req.body.approve });
});
app.post('/api/processes/:id/priority', (req, res) => {
  const { jobs } = processes.list(req.visitor);
  const job = jobs.find((item) => item.id === req.params.id);
  if (!job) throw new RequestError(404, 'Process not found.');
  if (!job.canPrioritize) throw new RequestError(403, 'Only an administrator can reprioritize server work on a multi-user installation.');
  if (job.kind === 'audiobookshelf' && !isAdministrator(req)) throw new RequestError(403, 'This Audiobookshelf connection belongs to the instance owner.');
  const action = req.body?.action ?? 'raise';
  if (action === 'move') {
    const { target, position } = req.body;
    if (typeof target !== 'string' || !['before', 'after'].includes(position)) throw new RequestError(422, 'Choose where to move this task.');
    if (!jobs.some((item) => item.id === target && item.canPrioritize)) throw new RequestError(409, 'The destination task is no longer available. Refresh the queue and try again.');
    return res.status(202).json(scheduler.move(job.id, target, position));
  }
  if (!['raise','top','lowest'].includes(action)) throw new RequestError(422, 'Choose raise, top, lowest, or a queue position.');
  res.status(202).json(scheduler[action](job.id));
});
app.delete('/api/processes/:id', async (req,res) => {
  const job=processes.list(req.visitor).jobs.find((item) => item.id === req.params.id);
  if (!job) throw new RequestError(404,'Process not found.');
  if (!job.cancellable) throw new RequestError(403,'Only the book owner can cancel this process, and completed files cannot be cancelled.');
  const id=job.id.slice(job.id.indexOf(':')+1), book=job.bookId ? library.getBook(job.bookId,req.visitor) : null;
  if (['web-import','conversion','kavita-import'].includes(job.kind)) webImports.cancel(id,req.visitor);
  else if (job.kind === 'archive') archive.cancel(id,req.visitor);
  else if (job.kind === 'discovery') discovery.cancel(req.visitor);
  else if (job.kind === 'translation') translations.cancel(book, id);
  else if (job.kind === 'image-ocr') imageDrafts.discard(id, req.visitor?.id || '');
  else if (job.kind === 'pdf-cleanup') pdfCleanup.stop(book, id);
  else if (job.kind === 'ocr') ocr.cancel(book,id);
  else if (job.kind === 'audiobookshelf') { if (!usesOwnerAudiobookshelf(req)) throw new RequestError(403,'This Audiobookshelf connection belongs to the instance owner.'); audiobookshelf.cancel(book,id); }
  else if (job.kind === 'ivoox') learning.ivoox.cancel(book);
  else learning.cancelProcess(job.kind,book,id);
  scheduler.wake(true); res.json({cancelled:true});
});
app.post('/api/discovery', ...(demo ? [limitJobs({ perMinute: 6, perVisitor: 2 })] : []), (req, res) => res.status(202).json(discovery.queue(req.body ?? {}, req.visitor)));
app.delete('/api/discovery', (req, res) => res.json(discovery.cancel(req.visitor)));
if (demo) {
  app.get('/api/books/:id/sentence-translations', (req,res) => {
    const book = library.getBook(req.params.id, req.visitor);
    const target = req.query.target || demoTranslationJobs(book)[0]?.target;
    res.json(readDemoTranslation(book,target,req.query.key));
  });
  app.get('/api/books/:id/translation', (req,res) => {
    const book = library.getBook(req.params.id, req.visitor);
    const sentenceTranslations = demoTranslationJobs(book);
    res.json({enabled:false, source:book.language, native:nativeLanguage(req.visitor), languages:sentenceTranslations.map(j=>j.target),
      sentences:sentenceTranslations[0],sentenceTranslations,jobs:[]});
  });
}

app.get('/api/library', async (req, res) => {
  const snapshot = library.snapshot(req.visitor);
  const safeMode = req.visitor?.safeMode === true;
  const native = nativeLanguage(req.visitor);
  const books = snapshot.books.map((book) => {
    const source = library.getBook(book.id, req.visitor);
    const analysis = learning.info(source, { startWork: !safeMode });
    const sentenceTranslations = safeMode ? [] : demo ? demoTranslationJobs(source) : translations?.sentences.forBook(source) || [];
    return { ...book, ...(safeMode ? { canEdit: false } : {}),
      ...(book.format === 'pdf' ? { epubRevision: learning.epubRevision(source) } : {}),
      ...(book.format === 'epub' ? learning.epubReaderOptions(source) : {}),
      sentenceTranslations, sentenceTranslation: preferredTranslation(sentenceTranslations, native),
      learning: learningLanguages(analysis, native), audioSynced: learning.audioSynced(book) };
  });
  const reader = learning.vocabulary.profile(req.visitor);
  res.json({
    ...snapshot,
    ...(demoHost ? { localOnly: true, demoAiLimits } : {}),
    sentenceTranslationEnabled: !safeMode && Boolean(translations?.allowed(req.visitor?.id || '')),
    progress: demo ? null : progressSync.snapshot(req.visitor),
    storage: safeMode ? null : await storageFor(req.visitor),
    imports: safeMode ? [] : webImports.list(req.visitor),
    archive: safeMode ? { available: false, hasKey: false, job: null, jobs: [] }
      : { available: !demo, hasKey: archive.settings(req.visitor).hasKey, job: demo ? null : archive.latest(req.visitor), jobs: demo ? [] : archive.list(req.visitor) },
    vocabulary: { byLanguage: reader.byLanguage, likelyKnown: reader.knownByLanguage, threshold: reader.threshold, reading: reader.reading },
    readingTime: readingTime.summary(readingAccount(req.visitor)),
    books: books.map((book) => ({ ...book, familiarity: learning.vocabulary.familiarity(book, reader) })),
  });
});
app.post('/api/library/bulk', async (req, res) => {
  const body = req.body ?? {}, { action, shareWith } = body;
  const processing = ['translate', 'epub', 'audio', 'resync'].includes(action);
  if (processing && ((demo && action !== 'epub') || req.visitor?.safeMode)) throw new RequestError(403, 'Choose a book action.');
  if (action === 'resync' && body.preview !== undefined && typeof body.preview !== 'boolean')
    throw new RequestError(422, 'Choose a book action.');
  if (action === 'audio' && body.replace !== undefined && typeof body.replace !== 'boolean')
    throw new RequestError(422, 'Choose a book action.');
  if (action === 'share') {
    if (!req.visitor?.authenticated || demo) throw new RequestError(403, 'Sign in to share books.');
    const users = new Set(accounts.sharingUsers(req.visitor).map(user => user.id));
    if (!Array.isArray(shareWith) || shareWith.some(id => !users.has(id)))
      throw new RequestError(422, 'Choose valid users to share with.');
  }
  const ids = library.bulkBooks(body, req.visitor);
  // Queue work only after the whole selection has passed access checks.
  const failed = [];
  if (processing) {
    const errors = [], native = nativeLanguage(req.visitor);
    const preferred = action === 'resync' ? readerSettings.get(req.visitor).preferences.audioRecordings || {} : {};
    if (action === 'resync' && body.preview) {
      const recordings = {};
      for (const id of ids) {
        const target = learning.resyncTarget(library.getBook(id, req.visitor), preferred[id]);
        if (target) recordings[id] = target.id;
      }
      return res.json({ recordings });
    }
    if (action === 'resync' && body.recordings !== undefined &&
        ids.some(id => typeof body.recordings?.[id] !== 'string' || !body.recordings[id]))
      throw new RequestError(422, 'Choose a book action.');
    for (const id of ids) {
      try {
        const book = library.getBook(id, req.visitor);
        if (book.canEdit === false) throw new RequestError(403, 'Only the book owner can change this shared book.');
        if (action === 'translate') translations.queueSentences(book, body.target, native);
        else if (action === 'epub') learning.applyEpubSettings(book, body.settings);
        else if (action === 'resync') learning.resyncAudiobook(book, preferred[id], body.recordings?.[id]);
        else learning.scheduleBulkAudiobook(book, body.replace === true);
      } catch (error) {
        failed.push(id);
        errors.push({ id, message: error instanceof RequestError ? error.message : 'Failed' });
        if (!(error instanceof RequestError)) console.error('Bulk book action failed', action, error.name);
      }
      // Text patterns and timing repairs can scan the whole chapter index.
      if (action === 'epub' || action === 'resync') await new Promise(resolve => setImmediate(resolve));
    }
    return res.json({ count: ids.length - failed.length, failed, errors });
  }
  if (['move', 'read', 'analyze'].includes(action)) {
    for (const id of ids) {
      try { learning.ensure(library.getBook(id, req.visitor), action === 'analyze'); }
      catch (error) { console.error('Could not start book analysis', id, error); failed.push(id); }
    }
  }
  if (action === 'read' || action === 'unread') learning.vocabulary.syncCompletions(req.visitor);
  if (['read', 'unread', 'move'].includes(action)) proficiency.invalidate(req.visitor);
  res.json({ count: ids.length, failed });
});
app.get('/api/vocabulary', (req, res) => res.json(learning.vocabulary.catalogue(req.visitor, req.query)));
app.get('/api/vocabulary/settings', (req, res) => res.json(learning.vocabulary.preferences(req.visitor)));
app.put('/api/vocabulary/settings', (req, res) => res.json(learning.vocabulary.savePreferences(req.body ?? {}, req.visitor)));
app.get('/api/books/:id/vocabulary/difficulty', async (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  if (!demo && !req.visitor?.safeMode) await learning.refreshEpubTitles(book);
  res.set('Cache-Control', 'private, no-store').json({ sections: learning.difficulty(book, req.visitor) });
});
app.get('/api/books/:id/vocabulary/below-threshold', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  if (!req.visitor?.safeMode) learning.ensure(book);
  res.json(learning.vocabulary.belowThreshold(book, req.visitor, req.query));
});
app.post('/api/books/:id/vocabulary/meaning', ...demoGenerations, async (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  learning.ensure(book);
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const answer = await vocabularyMeaning(book, req.body ?? {}, controller.signal);
  if (!controller.signal.aborted) res.json(answer);
});
app.get('/api/books/:id/vocabulary/sections/:key', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  if (!req.visitor?.safeMode) learning.ensure(book);
  res.json(learning.vocabulary.section(book, req.params.key));
});
app.post('/api/books/:id/vocabulary/seen', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  if (!req.visitor?.safeMode) learning.ensure(book);
  const result = learning.vocabulary.record(book, req.body ?? {}, req.visitor);
  proficiency.changed(req.visitor);
  res.json(result);
});
app.get('/api/books/:id/recommendations', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  const reader = learning.vocabulary.profile(req.visitor);
  res.json({ books: learning.vocabulary.recommendations(book, library.snapshot(req.visitor).books, reader) });
});
function saveCategory(req, res, isNew) {
  const category = library.saveCategory(isNew ? randomUUID() : req.params.id, req.body ?? {}, isNew, req.visitor);
  for (const book of library.snapshot(req.visitor).books.filter((item) => item.categoryId === category.id)) learning.ensure(library.getBook(book.id, req.visitor));
  res.status(isNew ? 201 : 200).json(category);
}
app.get('/api/categories', (req, res) => res.json({ categories: library.snapshot(req.visitor).categories }));
app.post('/api/categories', (req, res) => saveCategory(req, res, true));
app.patch('/api/categories/:id', (req, res) => saveCategory(req, res, false));
app.delete('/api/categories/:id', (req, res) => {
  library.removeCategory(req.params.id, req.visitor);
  res.sendStatus(204);
});

app.post('/api/books', ...demoUploads, (req, _res, next) => {
  if (Number(req.get('Content-Length')) > uploadLimit + 16_384) {
    return next(new RequestError(413, `Books must be ${uploadLimit / 1024 / 1024} MiB or smaller.`));
  }
  next();
}, upload.single('file'), async (req, res) => {
  let narrationOptions;
  try {
    const allowed = new Set(['title','author','language','languages','categoryId','coverStyle','coverUrl','autoAudiobook','audiobookDelayMinutes','shared','shareWith','series','seriesIndex','sentenceTarget']);
    if (Object.keys(req.body ?? {}).some((key) => !allowed.has(key))) throw new RequestError(400, 'Too many book details were submitted. Refresh the page and try again.');
    if (Object.entries(req.body ?? {}).some(([key, value]) => typeof value !== 'string' || !['coverUrl', 'shareWith'].includes(key) && Buffer.byteLength(value) > 1024)) throw new RequestError(400, 'One of the book details is too long or invalid. Shorten it and try again.');
    if (req.body.sentenceTarget && (!translations?.allowed(req.visitor?.id || '') || req.body.sentenceTarget !== nativeLanguage(req.visitor)))
      throw new RequestError(422, 'Check your native language and book translation settings.');
    narrationOptions = importNarrationOptions(req.body ?? {});
    if (demo && narrationOptions) throw new RequestError(403, 'Scheduled audiobook generation is available on self-hosted installations.');
  } catch (error) { if (req.file?.path) await rm(req.file.path, { force: true }); throw error; }
  const imported = await library.importBook(randomUUID(), req.file, req.body ?? {}, req.visitor);
  afterImport(imported, { ...narrationOptions, sentenceTarget: req.body.sentenceTarget }, req.visitor);
  res.status(201).json(imported);
});
const uploadCover = multer({ limits: { fileSize: coverLimit, files: 1, fields: 0 } }).single('file');
app.post('/api/books/:id/cover', ...demoUploads, uploadCover, async (req,res) => {
  res.json(await library.importCover(req.params.id, req.file?.buffer ?? req.body?.url, req.visitor));
});
app.patch('/api/books/:id', async (req, res) => {
  const details = await library.resolveBookDetails(req.params.id, req.body ?? {}, req.visitor);
  const book = library.editBook(req.params.id, details, req.visitor);
  proficiency.invalidate(req.visitor);
  learning.ensure(library.getBook(book.id, req.visitor));
  res.json(book);
});
app.patch('/api/books/:id/read-status', (req, res) => {
  const status = library.setReadStatus(req.params.id, req.body ?? {}, req.visitor);
  if (status.readAt && !req.visitor?.safeMode) learning.ensure(library.getBook(status.id, req.visitor));
  learning.vocabulary.syncCompletions(req.visitor);
  proficiency.invalidate(req.visitor);
  res.json(status);
});
app.patch('/api/books/:id/currently-reading', (req, res) => res.json(library.setCurrentlyReading(req.params.id, req.body ?? {}, req.visitor)));
app.patch('/api/books/:id/set-aside', (req, res) => res.json(library.setAside(req.params.id, req.body ?? {}, req.visitor)));
app.get('/api/archive/search', (req, res) => {
  const title = typeof req.query.title === 'string' ? req.query.title.slice(0, 250) : '', author = typeof req.query.author === 'string' ? req.query.author.slice(0, 200) : '';
  if (!title.trim()) throw new RequestError(422, 'Choose a book title to search.');
  const url = new URL('/search', archive.settings().baseUrl || 'https://annas-archive.gl'); url.searchParams.set('q', [title.trim(), author.trim()].filter(Boolean).join(' ')); res.redirect(302, url.href);
});
app.delete('/api/books/:id', async (req, res) => {
  await library.removeBook(req.params.id, req.visitor);
  proficiency.invalidate(req.visitor);
  translations?.forget(req.params.id);
  pdfCleanup?.forget(req.params.id);
  await learning.remove(req.params.id);
  bookPinyin.forget(req.params.id);
  if (!demo) progressSync.forgetBook(req.params.id);
  res.sendStatus(204);
});
app.get('/api/books/:id/learning', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  const result = learning.chapters(book, { startWork: !req.visitor?.safeMode, chapterVersion: req.query.chapterVersion }), native = nativeLanguage(req.visitor);
  // The library already supplies the reader's familiarity. Avoid rebuilding
  // their entire exposure history on each audio progress poll.
  const familiarity = req.query.familiarity === 'library' ? undefined
    : learning.vocabulary.familiarity(book, learning.vocabulary.profile(req.visitor));
  res.json({ ...result, epubRevision: learning.epubRevision(book), rescanAvailable: result.rescanAvailable && book.canEdit !== false && !req.visitor?.safeMode, analysis: learningLanguages(result.analysis, native), chapters: result.chapters?.map((chapter) => learningLanguages(chapter, native)),
    familiarity });
});
app.post('/api/books/:id/learning', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  learning.ensure(book, true);
  res.status(202).json(learning.info(book));
});
app.post('/api/books/:id/reading-estimate', ...demoGenerations, (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  learning.ensure(book);
  learning.estimates.queue(book);
  void learning.estimates.pump();
  res.status(202).json(learning.estimates.status(book));
});
app.get('/api/books/:id/chapters/:key', (req, res) => {
  res.json(learning.unit(library.getBook(req.params.id, req.visitor), req.params.key,
    typeof req.query.recording === 'string' ? req.query.recording : undefined));
});
app.get('/api/books/:id/narration', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  const selected = typeof req.query.recording === 'string' ? req.query.recording : undefined;
  const textEdition = req.query.view === 'epub' && Boolean(learning.epubRevision(book));
  res.json({ ...learning.narration(book, selected, { textEdition }), absConnected: usesOwnerAudiobookshelf(req) && audiobookshelf.progressEnabled(book) });
});
app.get('/api/books/:id/recordings', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  res.json({ available: !demo && book.canEdit !== false, maxUpload: maxAudioUpload, recordings: demo ? [] : learning.recordings.list(book).map((item) => ({ ...item, rescan: learning.rescans.status(book, item.id) })) });
});
if (!demo) {
  app.post('/api/books/:id/recordings/chapters', (req, _res, next) => {
    req.audioBook = library.getBook(req.params.id, req.visitor); req.audioUpload = true; req.chapterUpload = true;
    learning.ensure(req.audioBook);
    if (Number(req.get('Content-Length')) > maxAudioUpload + 1024 * 1024) throw new RequestError(413, 'Chapter files must total 1 GiB or less per recording.');
    next();
  }, chapterUpload.array('files', chapterFileLimit), async (req, res) => {
    res.status(202).json(await learning.recordings.acceptChapters(req.audioBook, req.files, req.body ?? {}));
  });
  app.get('/api/books/:id/recordings/:recording/chapters/:chapter/file', (req, res) => {
    const file = learning.recordings.originalChapter(library.getBook(req.params.id, req.visitor), req.params.recording, Number(req.params.chapter));
    res.type('application/octet-stream').download(file.path, file.name, { dotfiles: 'allow' });
  });
  app.get('/api/books/:id/ivoox', (req, res) => res.json({ job: learning.ivoox.latest(library.getBook(req.params.id, req.visitor)) }));
  app.post('/api/books/:id/ivoox', (req, res) => {
    const book = library.getBook(req.params.id, req.visitor); learning.ensure(book);
    res.status(202).json({ job: learning.ivoox.queue(book, req.body) });
  });
  app.delete('/api/books/:id/ivoox', (req, res) => { learning.ivoox.cancel(library.getBook(req.params.id, req.visitor)); res.sendStatus(204); });
  app.post('/api/books/:id/audio/:recording/rescan', (req, res) => res.status(202).json(learning.rescans.queue(library.getBook(req.params.id, req.visitor), req.params.recording)));
  app.delete('/api/books/:id/audio/:recording/rescan', (req, res) => res.json(learning.rescans.cancel(library.getBook(req.params.id, req.visitor), req.params.recording)));
  app.post('/api/books/:id/recordings', (req, _res, next) => {
    library.getBook(req.params.id, req.visitor);
    req.audioUpload = true;
    if (Number(req.get('Content-Length')) > maxAudioUpload + 16384) return next(new RequestError(413, 'Audio files must be 1 GiB or smaller.'));
    next();
  }, audioUpload.single('file'), async (req, res) => {
    res.status(201).json(await learning.recordings.accept(library.getBook(req.params.id, req.visitor), req.file, req.body ?? {}));
  });
  app.post('/api/books/:id/recordings/:recording/sync', (req, res) => {
    res.status(202).json(learning.recordings.queue(library.getBook(req.params.id, req.visitor), req.params.recording));
  });
  app.delete('/api/books/:id/recordings/:recording', async (req, res) => {
    await learning.removeRecording(library.getBook(req.params.id, req.visitor), req.params.recording);
    res.sendStatus(204);
  });
  app.get('/api/books/:id/recordings/:recording/file', (req, res) => {
    const file = learning.recordings.original(library.getBook(req.params.id, req.visitor), req.params.recording);
    res.type(file.mime).download(file.path, file.name, { dotfiles: 'allow' });
  });
}
app.post('/api/books/:id/narration', ...(demo ? [limitJobs({ perMinute: 12, perVisitor: 4 })] : []), (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  const body = req.body ?? {};
  res.status(202).json({ audio: learning.queueBook(book, body.replace === true) });
});
app.get('/api/books/:id/audio/:audio', (req, res) => {
  res.type('audio/mpeg').sendFile(learning.audioFile(library.getBook(req.params.id, req.visitor), req.params.audio), { dotfiles: 'allow' });
});
app.delete('/api/books/:id/narration', (req, res) => {
  res.json({ cancelled: learning.cancel(library.getBook(req.params.id, req.visitor)) });
});
app.get('/api/books/:id/file', (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  res.type(book.format === 'pdf' ? 'application/pdf' : 'application/epub+zip').sendFile(library.filePath(book), { dotfiles: 'allow' });
});
app.get('/api/books/:id/cover', async (req, res) => {
  const book = library.getBook(req.params.id, req.visitor);
  const sampleCover = demo && demoCoverPath(book);
  if (sampleCover) return res.type('image/webp').sendFile(sampleCover);
  const generated = !book.thumbnailType || req.query.display === '1' && book.coverStyle !== 'auto';
  if (req.query.thumb === '1' && (generated || book.coverStyle === 'auto')) {
    const thumbnail = await library.shelfCover(book).catch(() => null);
    if (thumbnail) return res.type('image/webp').send(thumbnail);
  }
  if (generated) {
    return res.type('image/png').send(await library.defaultCover(book));
  }
  res.type(book.thumbnailType).sendFile(library.coverPath(book), { dotfiles: 'allow' });
});

app.get('/api/ai/status', async (_, res) => res.json(await ai.status()));
app.get('/api/settings/dictionaries', (req,res)=>res.json(dictionaries.status(isAdministrator(req))));
app.post('/api/settings/dictionaries/:id/download', async (req,res)=>res.status(202).json(await dictionaries.install(req.params.id,isAdministrator(req))));
app.post('/api/mandarin/word', ...demoDictionaryRequests, (req, res) => res.json(mandarin.lookup(req.body ?? {})));
app.post('/api/mandarin/readings', ...demoDictionaryRequests, (req, res) => res.json(mandarin.readings(req.body ?? {})));
app.post('/api/mandarin/pinyin', ...demoDictionaryRequests, (req, res) => res.json(mandarin.annotation(req.body ?? {})));
app.post('/api/books/:id/pinyin', ...demoDictionaryRequests, (req, res) => res.json(bookPinyin.annotation(library.getBook(req.params.id, req.visitor), req.body ?? {}, req.visitor?.expires ?? null)));
app.post('/api/ai/word', (req, res, next) => {
  if (req.body?.mode !== 'synonyms') return next();
  res.json(lookupSynonyms(req.body));
});
for (const [path, generate] of [['word', ai.word], ['summary', ai.summary], ['phrase', ai.phrase]]) {
  app.post(`/api/ai/${path}`, ...demoGenerations, async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    const task = path === 'phrase' && req.body?.web === true ? ai.phraseWithWeb : generate;
    const answer = await task(req.body ?? {}, controller.signal);
    if (!controller.signal.aborted) res.json(typeof answer === 'string' ? { text: answer } : answer);
  });
}

for (const name of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  app.use(`/pdf-assets/${name}`, express.static(join(root, 'node_modules/pdfjs-dist', name), { maxAge: '1d' }));
}
// Only a successfully served, fingerprinted file is immutable. A temporary
// miss during a deployment must not become a cached CDN or browser response.
app.use('/assets', express.static(join(root, 'dist/assets'), { immutable: true, maxAge: '1y' }), (_req, res) => {
  res.set('Cache-Control', 'no-store').status(404).type('text/plain').send('Reader asset not found.');
});
// Retry through the normal library URL. Keep /open-reader for old tabs and bookmarks.
app.get(['/', '/index.html', '/open-reader'], (req, res, next) => {
  const retry = req.query['reader-retry'] === '1';
  if (!retry && !/^\/open-reader\/?$/iu.test(req.path)) return next();
  allowStartupGuard(res);
  res.set({ 'Cache-Control': 'no-store', 'X-Langy-Reader': '1' });
  if (readerHtml && retry) {
    // A first visit has no service worker to bypass a cached entry-script failure.
    return res.type('html').send(readerHtml.replace(/src="(\/assets\/index-[\w-]+\.js)"/u, `src="$1?langy-retry=${Date.now()}"`));
  }
  res.sendFile(join(root, 'dist/index.html'));
});
app.use(express.static(join(root, 'dist'), {
  setHeaders(res, path) {
    if (path.endsWith('index.html')) {
      res.setHeader('X-Langy-Reader', '1');
      allowStartupGuard(res);
    }
    if (/[/\\](index\.html|service-worker\.js|offline-assets\.json)$/u.test(path)) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.use('/api', (_, res) => res.status(404).json({ error: 'Endpoint not found.' }));

app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (res.destroyed) return;
  if (err instanceof multer.MulterError) {
    if (_req.route?.path === '/api/books/:id/cover') return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
      .json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Cover images must be at most 4 MiB.' : 'Choose one cover image.' });
    if (_req.imagePageUpload) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'The page image is too large. Try a smaller image.' : 'Upload one page image at a time.',
    });
    if (_req.pdfBoxUpload) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'A box image is too large. Draw a smaller box.' : 'The selected box images could not be uploaded.',
    });
    if (_req.fontUpload) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Font files must be at most 32 MiB.' : 'Choose one font file and an optional name.' });
    if (_req.audioUpload) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'Audio files must be 1 GiB or smaller.' : _req.chapterUpload ? 'Choose at most 200 chapter files and one recording name.' : 'Upload one audiobook at a time.',
    });
    const errors = {
      LIMIT_FILE_SIZE: _req.conversionUpload ? `Documents for conversion must be ${Math.min(uploadLimit,conversionLimit)/1024**2} MiB or smaller.` : `Books must be ${uploadLimit / 1024 / 1024} MiB or smaller.`,
      LIMIT_FILE_COUNT: 'Upload one book at a time.',
      LIMIT_FIELD_COUNT: 'Too many book details were submitted. Refresh the page and try again.',
      LIMIT_FIELD_VALUE: 'One of the book details is too long. Shorten it and try again.',
      LIMIT_FIELD_KEY: 'A book detail has an invalid field name.',
      LIMIT_UNEXPECTED_FILE: err.field === 'file' ? 'Upload one book at a time.' : 'Unexpected file field in the book upload.',
    };
    return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: errors[err.code] || 'The book upload could not be processed. Try again.' });
  }
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status === 500) console.error(err);
  const error = err instanceof RequestError ? err.message
    : ({ 400: 'Invalid request.', 404: 'File not found.', 413: 'The request is too large.' }[status] ?? 'The server could not complete the request.');
  res.status(status).json({ error, code: err instanceof RequestError ? err.publicCode : undefined });
});

const port = Number(process.env.PORT) || 8080;
app.listen(port, '0.0.0.0', () => console.log(`Langy Reader listening on port ${port}`));
