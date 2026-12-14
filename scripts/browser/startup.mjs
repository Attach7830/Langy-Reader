import { chromium } from 'playwright';
import JSZip from 'jszip';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const folder = await mkdtemp(join(tmpdir(), 'langy-startup-')), base = 'http://127.0.0.1:19393';
const password = 'startup-browser-test-password', errors = [], log = [], results = [];
const headers = { Authorization: 'Basic ' + Buffer.from(`reader:${password}`).toString('base64') };
const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: '19393', READER_DATA: folder,
  READER_DEMO: '0', READER_USER: 'reader', READER_PASSWORD: password, READER_LANGUAGE_URL: 'http://127.0.0.1:1', READER_KOKORO_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
for (const stream of [server.stdout, server.stderr]) stream.on('data', (part) => log.push(part.toString()));
let browser;
const gate = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };
const ready = (promise) => Promise.race([promise, delay(15000, undefined, { ref: false }).then(() => { throw new Error('Timed out waiting for startup request'); })]);
try {
  await mkdir('browser-results', { recursive: true });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base + '/healthz').then((response) => response.ok).catch(() => false)) break;
    if (server.exitCode != null) throw new Error(log.join(''));
    await delay(100);
  }
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  // Exercise a real service worker against an edge that has negatively cached
  // the exact main chunk. No API call should be repeated to fix an asset miss.
  const edge = await browser.newContext({ extraHTTPHeaders: headers, serviceWorkers: 'allow' });
  const assets = (await (await edge.request.get(base + '/offline-assets.json')).json()).assets;
  const entry = assets.find(path => /^\/assets\/index-[\w-]+\.js$/u.test(path));
  assert.ok(entry);
  // A new phone has no service worker or cached reader to start the clock.
  const phoneOptions = { extraHTTPHeaders: headers, serviceWorkers: 'block',
    viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true };
  const cold = await browser.newContext(phoneOptions);
  const phone = await cold.newPage();
  phone.setDefaultTimeout(8000);
  const script = gate(), account = gate();
  await phone.route(url => url.pathname === entry, async route => { await script.promise; await route.continue(); });
  await phone.route('**/api/account', async route => { await account.promise; await route.continue(); });
  await phone.goto(base + '/#library', { waitUntil: 'commit' });
  await phone.getByText('Loading reader files…', { exact: true }).waitFor();
  await phone.waitForFunction(() => /^0:0[1-9]$/u.test(document.querySelector('#startup-elapsed').textContent));
  assert.equal(await phone.locator('#startup-recover').isVisible(), false);
  script.release();
  await phone.getByText('Checking your sign-in…', { exact: true }).waitFor();
  assert.notEqual(await phone.locator('#startup-elapsed').innerText(), '0:00');
  account.release();
  await phone.locator('#library-screen').waitFor();
  await cold.close();
  results.push({ name: 'the phone timer starts before the entry script arrives and stays running into sign-in', pass: true });
  for (const permanent of [false, true]) {
    const first = await browser.newContext(phoneOptions);
    const tab = await first.newPage();
    tab.setDefaultTimeout(8000);
    let broken = permanent, accounts = 0;
    const attempts = [];
    // A proxy or an older reader may only serve the normal library URL.
    await tab.route(url => url.pathname === '/open-reader', route => route.fulfill({ status: 404, body: 'Cannot GET /open-reader' }));
    tab.on('request', req => { if (new URL(req.url()).pathname === '/api/account') accounts++; });
    await tab.route(url => url.pathname === entry, route => {
      const url = new URL(route.request().url());
      attempts.push(url.search);
      if (broken || !url.searchParams.has('langy-retry')) return route.fulfill({ status: 404, body: 'Missing script' });
      return route.continue();
    });
    await tab.goto(base + '/?view=all#library', { waitUntil: 'commit' });
    if (permanent) {
      await tab.waitForURL(/reader-retry=1/u);
      await tab.getByText('Langy could not start', { exact: true }).waitFor();
      await tab.screenshot({ path: 'browser-results/startup-retry.png', animations: 'disabled' });
      assert.equal(await tab.locator('#startup-elapsed').isVisible(), false);
      assert.equal(accounts, 0);
      assert.equal(attempts.length, 2);
      broken = false;
      await tab.getByRole('link', { name: 'Reload reader' }).click();
    }
    await tab.locator('#library-screen').waitFor();
    assert.equal(attempts.length, permanent ? 3 : 2);
    assert.equal(attempts[0], '');
    assert.match(attempts[1], /^\?langy-retry=\d+$/u);
    assert.equal(accounts, 1);
    assert.equal(new URL(tab.url()).pathname, '/');
    assert.equal(new URL(tab.url()).hash, '#library');
    assert.equal(new URL(tab.url()).searchParams.get('view'), 'all');
    assert.equal(new URL(tab.url()).searchParams.has('reader-retry'), false);
    await first.close();
  }
  results.push({ name: 'a missing first script retries once, then offers manual recovery without repeating sign-in', pass: true });
  const chunk = assets.find(path => /^\/assets\/main-[^/]+\.js$/u.test(path));
  assert.ok(chunk);
  for (const path of ['/', '/index.html', '/service-worker.js', '/offline-assets.json']) {
    assert.equal((await edge.request.get(base + path)).headers()['cache-control'], 'no-cache', path);
  }
  const missing = await edge.request.get(base + '/assets/main-missing.js');
  assert.equal(missing.status(), 404);
  assert.equal(missing.headers()['cache-control'], 'no-store');
  assert.match((await edge.request.get(base + chunk)).headers()['cache-control'], /immutable/u);
  const recovery = await edge.newPage();
  recovery.setDefaultTimeout(12000);
  await recovery.goto(base + '/#library');
  await recovery.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await recovery.locator('#library-screen').waitFor();
  const requests = [];
  await edge.route(url => url.pathname === chunk, async route => {
    const url = new URL(route.request().url());
    requests.push(url.search);
    if (url.searchParams.has('langy-retry')) await route.continue();
    else await route.fulfill({status:404, contentType:'text/html', body:'Cached missing chunk'});
  });
  await recovery.reload();
  await recovery.locator('#library-screen').waitFor();
  assert.equal(requests.length, 2);
  assert.equal(requests[0], '');
  assert.match(requests[1], /^\?langy-retry=\d+$/u);
  assert.equal(await recovery.evaluate(async path => (await (await caches.open('langy-shell-v1')).match(path))?.status, chunk), 200);
  await edge.unrouteAll();
  const live = await edge.request.get(base + '/open-reader');
  assert.equal(live.status(), 200);
  assert.equal(live.headers()['cache-control'], 'no-store');
  assert.equal(await live.text(), await (await edge.request.get(base + '/')).text());
  await edge.route(url => url.pathname === '/open-reader', route => {
    const status = new URL(route.request().url()).searchParams.has('denied') ? 403 : 404;
    return route.fulfill({ status, body: status === 403 ? 'Access denied' : 'Cannot GET /open-reader' });
  });
  assert.equal((await recovery.goto(base + '/open-reader?denied')).status(), 403);
  await recovery.goto(base + '/open-reader?view=all#about');
  await recovery.locator('#about-screen').waitFor();
  assert.equal(new URL(recovery.url()).pathname, '/');
  assert.equal(new URL(recovery.url()).hash, '#about');
  assert.equal(new URL(recovery.url()).searchParams.get('view'), 'all');
  await recovery.goto(base + '/#library');
  await recovery.locator('#library-screen').waitFor();
  results.push({ name: 'a missing /open-reader page reopens the normal library and retains the selected view', pass: true });
  await edge.route(url => url.pathname === '/', route => route.fulfill({
    contentType: 'text/html', body: '<span>Downloads</span><span id="mobile-download-count"></span>',
  }));
  await recovery.reload();
  await recovery.locator('#library-screen').waitFor();
  assert.equal(await recovery.locator('#mobile-process-count').count(), 1);
  await edge.unrouteAll();
  results.push({ name: 'an obsolete Downloads page is replaced by the current reader even on HTTP 200', pass: true });
  await recovery.evaluate(async () => {
    const cache = await caches.open('langy-shell-v1');
    await cache.put('/', new Response('<script type="module" src="/assets/index-legacy.js"></script><span>Downloads</span>',
      { headers: { 'Content-Type': 'text/html' } }));
  });
  const pages = [];
  await edge.route(url => url.pathname === '/index.html', route => {
    const url = new URL(route.request().url());
    pages.push(url.search);
    return pages.length === 2 ? route.continue() : route.abort();
  });
  await recovery.goto(base + '/index.html?fresh=1#library');
  await recovery.locator('#library-screen').waitFor();
  assert.equal(pages.length, 2);
  assert.match(pages[1], /^\?fresh=1&langy-retry=\d+$/u);
  assert.equal((await recovery.reload()).status(), 503);
  assert.equal(pages.length, 4);
  assert.match(await recovery.locator('body').innerText(), /saved reader is incomplete/u);
  await recovery.evaluate(async () => {
    const cache = await caches.open('langy-shell-v1');
    await cache.put('/assets/index-legacy.js', new Response("document.body.textContent='Offline reader ready'",
      { headers: { 'Content-Type': 'text/javascript' } }));
  });
  await edge.route(url => url.pathname === '/assets/index-legacy.js' || url.pathname === '/healthz', route => route.abort());
  await recovery.reload();
  await recovery.getByText('Offline reader ready').waitFor();
  assert.equal((await recovery.goto(base + '/healthz')).status(), 503);
  assert.doesNotMatch(await recovery.locator('body').innerText(), /Downloads|Offline reader ready/u);
  results.push({ name: 'a lost navigation retries once, requires usable offline code and never masks a failed health check', pass: true });
  await edge.close();
  results.push({ name: 'a cached script 404 recovers once and keeps the original offline key', pass: true });
  const zip = new JSZip(); zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file('book.opf', '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">startup-fixture</dc:identifier><dc:title>Startup fixture</dc:title><dc:language>es</dc:language></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/></spine></package>');
  zip.file('one.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Una historia</title></head><body><p>La viajera lee un libro en la casa.</p></body></html>');
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  // Keep a tab open across a rolling update that retires its EPUB module.
  for (const permanent of [false, true]) {
    const client = await browser.newContext({ extraHTTPHeaders: headers, serviceWorkers: 'allow' });
    const uploaded = await client.request.post(base + '/api/books', { multipart: { language: 'es',
      file: { name: 'recovery.epub', mimeType: 'application/epub+zip', buffer: bytes } } });
    assert.equal(uploaded.status(), 201);
    const book = await uploaded.json(), tab = await client.newPage();
    tab.setDefaultTimeout(12000);
    await tab.goto(base + '/#library');
    await tab.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    let misses = 0, navigations = 0;
    tab.on('framenavigated', frame => {
      if (frame === tab.mainFrame() && frame.url().includes('reader-retry=')) navigations++;
    });
    // Retire only the reader chunk. The library loads the headings helper on reload.
    await client.route(url => /^\/assets\/epub-(?!(?:format|headings|outline)-)[\w-]+\.js$/u.test(url.pathname), route => {
      misses++;
      return permanent || misses <= 2 ? route.fulfill({ status: 404, body: 'Gone' }) : route.continue();
    });
    await tab.locator('[data-book="' + book.id + '"] .book-cover').click();
    if (permanent) {
      await tab.getByText('Could not load the reader. Check your connection and reload this page.', { exact: true }).first().waitFor();
      assert.equal(misses, 4);
    } else {
      await tab.locator('#viewer iframe').first().waitFor({ state: 'attached' });
      assert.equal(new URL(tab.url()).searchParams.has('reader-retry'), false);
    }
    assert.equal(navigations, 1);
    assert.equal(new URL(tab.url()).pathname, '/');
    assert.equal(new URL(tab.url()).hash, '#read/' + book.id);
    await client.request.delete(base + '/api/books/' + book.id);
    await client.close();
  }
  results.push({ name: 'missing EPUB modules reopen the same book once and persistent failures do not loop', pass: true });
  for (const mode of ['desktop', 'android']) {
    const context = await browser.newContext({ viewport: mode === 'desktop' ? { width: 1280, height: 850 } : { width: 393, height: 851 },
      isMobile: mode === 'android', hasTouch: mode === 'android', serviceWorkers: 'block', extraHTTPHeaders: headers });
    await context.addInitScript(() => localStorage.setItem('langy-settings-v1', JSON.stringify({ progressSyncEnabled: false })));
    if (mode === 'android') {
      const bridge = (await readFile('android/app/src/main/assets/reader-fullscreen.js', 'utf8')).replace('__LANGY_FULLSCREEN_TOKEN__', 'startup-test-native-channel');
      await context.addInitScript({ content: bridge + `
        document.addEventListener('DOMContentLoaded', () => {
          const channel = new MessageChannel();
          window.barColors = [];
          channel.port1.onmessage = ({ data }) => {
            if (data.startsWith('edge:')) window.barColors.push(data.slice(5));
          };
          window.postMessage('startup-test-native-channel', location.origin, [channel.port2]);
        }, { once: true });` });
    }
    const books = [];
    for (const title of ['First reading book', 'Second reading book', 'Third reading book']) {
      const response = await context.request.post(base + '/api/books', { multipart: { title, language: 'es',
        file: { name: `${mode}-${books.length}.epub`, mimeType: 'application/epub+zip', buffer: bytes } } });
      assert.equal(response.status(), 201, await response.text()); books.push(await response.json());
    }
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const held = gate(), arrived = gate();
    const hold = async (route) => { arrived.release(); await held.promise; await route.continue(); };
    await page.route('**/api/library', hold);
    const navigating = page.goto(base + '/#library');
    try {
      await ready(arrived.promise);
      assert.equal(await page.locator('#startup-loading').isVisible(), true);
      assert.equal(await page.locator('#library-screen').isVisible(), false);
      assert.equal(await page.locator('#startup-progress').getAttribute('value'), null);
      assert.ok(await page.locator('#library-screen').evaluate((node) => node.getBoundingClientRect().width) > 0, 'the overlay must preserve layout for direct book opens');
      const flight = page.locator('#startup-flight button');
      await flight.locator('canvas').waitFor();
      if (mode === 'desktop') await page.keyboard.press('Space');
      else await flight.tap();
      assert.equal(await flight.getAttribute('data-state'), 'playing');
      await page.screenshot({ path: `browser-results/startup-${mode}.png`, animations: 'disabled' });
    } finally { held.release(); }
    await navigating; await page.locator('#startup-loading').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.flight-slot canvas').count(), 0);
    await page.locator(`[data-book="${books[0].id}"]`).waitFor(); await page.unroute('**/api/library', hold);
    results.push({ name: `${mode} shows startup until the library is ready`, pass: true });
    const syncedLibrary = await (await context.request.get(base + '/api/library')).json();
    const syncedBooks = async (route) => route.fulfill({ json: { ...syncedLibrary, books: syncedLibrary.books.map((book) => ({ ...book, audioSynced: book.id === books[0].id })) } });
    await page.route('**/api/library', syncedBooks);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('langy-audio-updated')));
    const syncedBadge = page.locator(`[data-book="${books[0].id}"] .book-audio-badge`); await syncedBadge.waitFor();
    assert.equal(await syncedBadge.innerText(), '');
    assert.equal(await syncedBadge.locator('svg.lucide-headphones').count(), 1);
    assert.ok(await syncedBadge.evaluate(badge => {
      const style = getComputedStyle(badge);
      return badge.closest('a').getAttribute('aria-label').includes('Audio synced')
        && badge.offsetParent.classList.contains('book-cover')
        && style.opacity === '1' && style.left === '0px' && style.bottom === '0px';
    }));
    assert.equal(await page.locator(`[data-book="${books[1].id}"] .book-audio-badge`).count(), 0);
    assert.equal(await syncedBadge.isVisible(), true);
    await page.screenshot({ path: `browser-results/audio-synced-${mode}.png` });
    await page.unroute('**/api/library', syncedBooks);
    results.push({ name: `${mode} shows the headphones on the cover and keeps the audio label accessible`, pass: true });
    if (mode === 'android') {
      await page.waitForFunction(() => window.barColors?.at(-1) === '#fffdf8');
      await page.locator('#mobile-navigation [data-settings]').click();
      await page.locator('[data-settings-tab="reading"]').click();
      await page.locator('#theme-options [value="sepia"] + .theme-swatch').click();
      await page.locator('#settings-form .settings-actions [type="submit"]').click();
      await page.locator('#library-screen').waitFor();
      await page.waitForFunction(() => window.barColors.at(-1) === '#f7ead1');
      const checkLibrary = async () => {
        const colors = await page.evaluate(() => {
          const bg = selector => getComputedStyle(document.querySelector(selector)).backgroundColor;
          return [bg('#library-header'), bg('#mobile-navigation'), bg('body'), document.querySelector('meta[name="theme-color"]').content];
        });
        assert.deepEqual(colors, ['rgb(247, 234, 209)', 'rgb(247, 234, 209)', 'rgb(240, 229, 207)', '#f7ead1']);
        assert.doesNotMatch(await page.locator('meta[name="viewport"]').getAttribute('content'), /viewport-fit/u);
      };
      await checkLibrary();
      await page.locator(`[data-book="${books[0].id}"] .book-title`).click();
      await page.locator('#viewer iframe').first().waitFor({ state: 'attached' });
      assert.match(await page.locator('meta[name="viewport"]').getAttribute('content'), /viewport-fit=cover/u);
      await page.locator('#reader-screen .back-button').click();
      await page.locator('#library-screen').waitFor();
      await checkLibrary();
      assert.deepEqual(await page.evaluate(() => window.barColors), ['#fffdf8', '#f7ead1']);
      results.push({ name: 'Android receives the library theme on startup and retains sepia after leaving a book', pass: true });
    }
    if (mode === 'desktop') {
      const cards = page.locator('#books .book-card'), shiftClick = { modifiers: ['Shift'] };
      await cards.nth(2).locator('.book-cover').click(shiftClick);
      assert.equal(await page.locator('#bulk-toolbar').isVisible(), true);
      assert.equal(await cards.nth(2).locator('.book-check').isChecked(), true);
      await cards.first().locator('.book-title').click(shiftClick);
      assert.equal(await page.locator('#books .book-check:checked').count(), 3);
      const reverseOrder = (await cards.locator('.book-title').allTextContents()).slice(0, 3).reverse();
      await page.locator('#bulk-actions').click();
      await page.locator('#bulk-action').selectOption('series');
      const preview = await page.locator('#bulk-titles li').allTextContents();
      assert.deepEqual(preview.map(text => text.split(' · ')[0]), reverseOrder);
      await page.locator('#bulk-dialog button[data-close]').first().click();
      assert.equal(context.pages().length, 1);
      assert.equal(new URL(page.url()).hash, '#library');
      await page.locator('#bulk-cancel').click();
      assert.equal(await cards.first().locator('a').first().isVisible(), true);
      results.push({ name: 'Shift-click on a cover and a title selects a library range without opening a book or a window', pass: true });
      const refreshing = gate(), refreshArrived = gate(), patching = gate(), patchArrived = gate();
      const holdRefresh = async (route) => { refreshArrived.release(); await refreshing.promise; await route.continue(); };
      await page.locator(`[data-book="${books[0].id}"] .book-mobile-menu`).click();
      await page.locator('#book-actions-body').getByRole('button', { name: 'Edit book details', exact: true }).click();
      await page.locator('#book-form [name=series]').fill('First series');
      await page.locator('#book-form [name=seriesIndex]').fill('2.5');
      await page.route('**/api/library', holdRefresh);
      try {
        await page.locator('#book-submit').click(); await page.locator('#book-dialog').waitFor({ state: 'hidden' }); await ready(refreshArrived.promise);
        await page.locator(`[data-book="${books[1].id}"] .book-mobile-menu`).click();
        await page.locator('#book-actions-body').getByRole('button', { name: 'Edit book details', exact: true }).click();
        assert.equal(await page.locator('#book-form [name=title]').inputValue(), books[1].title);
        await page.locator('#book-form [name=series]').fill('Second series');
        await page.route(`**/api/books/${books[1].id}`, async (route) => {
          if (route.request().method() === 'PATCH') { patchArrived.release(); await patching.promise; } await route.continue();
        });
        await page.locator('#book-submit').click(); await ready(patchArrived.promise);
        refreshing.release(); await delay(100);
        assert.equal(await page.locator('#book-submit').isDisabled(), true, 'the first save must not unlock the second save');
        assert.equal(await page.locator('#book-dialog').isVisible(), true);
        assert.equal(await page.locator('#book-form [name=title]').inputValue(), books[1].title);
      } finally { refreshing.release(); patching.release(); }
      await page.locator('#book-dialog').waitFor({ state: 'hidden' }); await page.unroute('**/api/library', holdRefresh);
      const updated = await (await context.request.get(base + '/api/library')).json();
      assert.equal(updated.books.find((book) => book.id === books[0].id).series, 'First series');
      assert.equal(updated.books.find((book) => book.id === books[1].id).series, 'Second series');
      results.push({ name: 'rapid editing opens the requested book and isolates overlapping save cleanup', pass: true });
      const status = await (await context.request.get(base + '/api/processes')).json();
      const priorityRequests = [], currentId = 'narration:progress-fixture';
      const processJobs = [{
        id: 'narration:progress-fixture', kind: 'narration', label: 'Generate audiobook', state: 'running', phase: 'aligning',
        canPrioritize: true, priority: 0, created: 1, progress: 12.5,
        counter: { complete: 1, total: 10, unit: 'sections' }, activity: { complete: 2, total: 8, unit: 'passages' },
      }, ...['first', 'second'].map((name, index) => ({ id: `analysis:${name}`, kind: 'analysis', label: 'Analyze book vocabulary',
        title: `${name} queued book`, state: 'queued', canPrioritize: true, priority: 0, created: index + 2 }))];
      const rankedJobs = () => [...processJobs].sort((a, b) => b.priority - a.priority || a.created - b.created)
        .map((job, index) => ({ ...job, queuePosition: index + 1,
          ...(job.id === currentId ? { startedAt: Date.now() - 65000, pauseRequested: index > 0 } : {}) }));
      await page.route('**/api/processes/*/priority', async (route) => {
        assert.equal(route.request().method(), 'POST');
        const { action } = route.request().postDataJSON(), id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-2));
        assert.ok(['raise', 'top', 'lowest'].includes(action));
        const job = processJobs.find((item) => item.id === id), current = processJobs.find((item) => item.id === currentId); assert.ok(job);
        const priority = action === 'lowest' ? Math.min(0, ...processJobs.map((item) => item.priority)) - 1
          : action === 'top' ? Math.max(0, ...processJobs.map((item) => item.priority)) + 1 : Math.max(0, job.priority, current.priority) + 1;
        if (action === 'raise') for (const item of processJobs) if (item !== job && item.priority >= priority) item.priority++;
        job.priority = priority; priorityRequests.push({ id, action });
        await route.fulfill({ status: 202, json: { priority } });
      });
      await page.route('**/api/processes', (route) => route.fulfill({ json: { accountId: status.accountId, sequential: true, jobs: rankedJobs() } }));
      const queueButton = page.locator('#open-process-queue'), queueLabel = queueButton.locator('.process-queue-label');
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('langy-processes-changed')));
      await page.waitForFunction(() => document.querySelector('#process-queue-count').textContent === '3');
      await page.mouse.move(1100, 800); await queueButton.evaluate((node) => node.blur()); await delay(230);
      const compact = await queueButton.boundingBox(); assert.equal(compact.width, 44); assert.equal(compact.height, 44);
      assert.equal(await queueButton.locator('svg').count(), 1);
      assert.equal(await queueLabel.evaluate((node) => getComputedStyle(node).opacity), '0');
      assert.equal(await queueButton.getAttribute('aria-label'), 'Process queue');
      await page.screenshot({ path: 'browser-results/process-queue-compact.png' });
      await queueButton.hover(); await delay(230);
      assert.ok((await queueButton.boundingBox()).width > compact.width + 40);
      assert.equal(await queueLabel.evaluate((node) => getComputedStyle(node).opacity), '1');
      await page.screenshot({ path: 'browser-results/process-queue-expanded.png' });
      await page.mouse.move(1100, 800); await page.keyboard.press('Tab'); await queueButton.focus(); await delay(230);
      assert.equal(await queueButton.evaluate((node) => node.matches(':focus-visible')), true);
      assert.ok((await queueButton.boundingBox()).width > compact.width + 40);
      await page.keyboard.press('Enter'); await page.locator('#downloads-dialog').waitFor({ state: 'visible' });
      results.push({ name: 'queue launcher is square at rest, retains its badge, expands on hover or keyboard focus, and opens with Enter', pass: true });
      const card = page.locator('[data-process="narration:progress-fixture"]'); await card.waitFor();
      assert.match(await card.innerText(), /1 \/ 10 sections completed/u); assert.match(await card.innerText(), /2 \/ 8 passages completed/u);
      assert.match(await card.innerText(), /Synchronizing spoken words/u); assert.match(await card.locator('.process-elapsed').innerText(), /1:0[5-9]/u);
      await page.screenshot({ path: 'browser-results/process-progress.png' });
      results.push({ name: 'background progress shows stage, section and passage counts, and elapsed time', pass: true });
      for (const id of [currentId, 'analysis:first', 'analysis:second']) for (const name of ['Raise priority', 'Top priority', 'Lowest priority']) {
        assert.equal(await page.locator(`[data-process="${id}"]`).getByRole('button', { name, exact: true }).count(), 1, `${id} exposes ${name}`);
      }
      await page.locator('[data-process="analysis:second"]').getByRole('button', { name: 'Raise priority', exact: true }).click();
      await page.locator('[data-process="analysis:second"]').getByText('Priority raised').waitFor();
      assert.deepEqual(await page.locator('#process-list [data-process]').evaluateAll((cards) => cards.map((node) => node.dataset.process)),
        ['analysis:second', currentId, 'analysis:first']);
      assert.equal(await card.getByText('Switching after the current step').isVisible(), true);
      await card.getByRole('button', { name: 'Top priority', exact: true }).click();
      await card.getByText('Switching after the current step').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.locator('#process-list [data-process]').evaluateAll((cards) => cards.map((node) => node.dataset.process)),
        [currentId, 'analysis:second', 'analysis:first']);
      await card.getByRole('button', { name: 'Lowest priority', exact: true }).click();
      await card.getByText('Switching after the current step').waitFor();
      assert.deepEqual(await page.locator('#process-list [data-process]').evaluateAll((cards) => cards.map((node) => node.dataset.process)),
        ['analysis:second', 'analysis:first', currentId]);
      assert.deepEqual(priorityRequests, [{ id: 'analysis:second', action: 'raise' }, { id: currentId, action: 'top' }, { id: currentId, action: 'lowest' }]);
      await page.screenshot({ path: 'browser-results/process-priority.png' });
      results.push({ name: 'Raise, Top and Lowest change global queue order including the running task and show pending switches', pass: true });
      const desktopViewport = page.viewportSize();
      try {
        await page.setViewportSize({ width: 393, height: 851 }); await card.scrollIntoViewIfNeeded();
        const overflow = await page.locator('#downloads-dialog').evaluate((dialog) => ({
          dialog: dialog.scrollWidth > dialog.clientWidth + 1,
          controls: [...dialog.querySelectorAll('.process-card .download-actions')].some((actions) => {
            const bounds = actions.getBoundingClientRect();
            return actions.scrollWidth > actions.clientWidth + 1 || [...actions.querySelectorAll('button')].some((button) => {
              const box = button.getBoundingClientRect(); return box.left < bounds.left - 1 || box.right > bounds.right + 1;
            });
          }),
        }));
        assert.deepEqual(overflow, { dialog: false, controls: false }, 'priority controls must wrap within the mobile queue');
        await page.screenshot({ path: 'browser-results/process-priority-mobile.png' });
        results.push({ name: 'all three priority controls fit the mobile-sized queue without horizontal overflow', pass: true });
      } finally { await page.setViewportSize(desktopViewport); }
    }
    const failure = await context.newPage(); failure.on('pageerror', (error) => errors.push(error.message)); let broken = true;
    await failure.route('**/api/library', (route) => broken ? route.fulfill({ status: 503, json: { error: 'Synthetic unavailable library' } }) : route.continue());
    await failure.goto(base + '/#library'); await failure.locator('#startup-retry').waitFor();
    assert.equal(await failure.locator('#library-screen').isVisible(), false);
    assert.match(await failure.locator('#startup-error').innerText(), /Synthetic unavailable/u);
    broken = false; await failure.locator('#startup-retry').click(); await failure.locator('#startup-loading').waitFor({ state: 'hidden' });
    await failure.locator(`[data-book="${books[1].id}"]`).waitFor();
    results.push({ name: `${mode} shows startup failure and retry recovers`, pass: true });
    await failure.goto(base + '/#about-freire');
    const freire = failure.locator('#about-freire');
    await freire.waitFor({ state: 'visible' });
    assert.match(await freire.locator('p[lang="pt-BR"]').innerText(), /a leitura do mundo precede sempre/u);
    assert.match(await freire.locator('p[lang="en"]').innerText(), /Reading the world/u);
    assert.ok(await freire.evaluate(el => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().top < innerHeight));
    results.push({ name: `${mode} opens the Freire reference in Portuguese and English`, pass: true });
    await context.close();
  }
  // Exercise the real waiting list and priority endpoint before a recording exists.
  const admin = await browser.newContext({ extraHTTPHeaders: headers, serviceWorkers: 'block', viewport: { width: 1280, height: 950 } });
  for (const title of ['First scheduled book', 'Second scheduled book']) {
    const response = await admin.request.post(base + '/api/books', { multipart: { title, language: 'es', autoAudiobook: 'true', audiobookDelayMinutes: '7',
      file: { name: 'scheduled.epub', mimeType: 'application/epub+zip', buffer: bytes } } });
    assert.equal(response.status(), 201, await response.text());
  }
  const queuePage = await admin.newPage();
  await queuePage.goto(base + '/#library');
  await queuePage.locator('#open-process-queue').click();
  const scheduled = queuePage.locator('[data-process^="scheduled-narration:"]');
  await scheduled.nth(1).waitFor();
  assert.equal(await scheduled.locator('[data-process-drag-handle]').count(), 2);
  for (const name of ['Raise priority', 'Top priority', 'Lowest priority']) {
    assert.equal(await scheduled.getByRole('button', { name, exact: true }).count(), 2);
  }
  const ids = await scheduled.evaluateAll(cards => cards.map(card => card.dataset.process));
  const drag = async (source, destination, position) => {
    await scheduled.first().evaluate(card => card.scrollIntoView({ block: 'start' }));
    const from = await source.boundingBox(), to = await destination.locator('h3').boundingBox();
    const result = queuePage.waitForResponse(response => response.url().endsWith('/priority'), { timeout: 5000 });
    await queuePage.mouse.move(from.x + 10, from.y + 8);
    await queuePage.mouse.down();
    await queuePage.mouse.move(to.x + 10, to.y + 8, { steps: 10 });
    await queuePage.mouse.up();
    const response = await result;
    assert.equal(response.status(), 202);
    assert.deepEqual(response.request().postDataJSON(), { action: 'move', target: ids[1], position });
    await queuePage.waitForFunction(id => document.querySelector('[data-process^="scheduled-narration:"]').dataset.process === id,
      position === 'after' ? ids[1] : ids[0]);
  };
  await drag(scheduled.first().locator('.process-book-title'), scheduled.last(), 'after');
  await drag(scheduled.last().locator('.process-drag-handle'), scheduled.first(), 'before');
  await admin.close();
  results.push({ name: 'scheduled audiobooks have priority buttons and can be dragged in both directions before generation', pass: true });
  const anonymous = await browser.newContext(), signIn = await anonymous.newPage();
  await signIn.goto(base); await signIn.locator('#login-screen').waitFor(); assert.equal(await signIn.locator('#startup-loading').isVisible(), false);
  results.push({ name: 'startup overlay does not block sign-in', pass: true });
  const memberPassword = 'second-reader-test-password';
  const created = await anonymous.request.post(base + '/api/admin/users', { headers, data: { username: 'second', password: memberPassword } });
  assert.equal(created.status(), 201);
  signIn.setDefaultTimeout(10000);
  signIn.on('pageerror', (error) => errors.push(error.message));
  const fillLogin = async (form, username, secret) => {
    await form.locator('[name=username]').fill(username);
    await form.locator('[name=password]').fill(secret);
    await form.locator('[name=rememberMe]').check();
    await form.locator('[type=submit]').click();
  };
  const active = (page, name) => page.waitForFunction((username) => document.querySelector('#account-name')?.textContent === username &&
    document.body.dataset.auth === 'ready' && document.body.dataset.startup !== 'loading', name, { timeout: 10000 });
  const openSwitcher = async () => {
    await signIn.goto(base + '/#settings/account');
    await signIn.locator('#account-panel [data-switch-user]').click();
    await signIn.locator('#sign-out-dialog').waitFor();
  };
  await fillLogin(signIn.locator('#login-form'), 'reader', password);
  await active(signIn, 'reader');
  const secondTab = await anonymous.newPage(); await secondTab.goto(base); await active(secondTab, 'reader');
  await openSwitcher(); await signIn.locator('#add-account summary').click();
  await fillLogin(signIn.locator('#add-account-form'), 'second', 'incorrect');
  await signIn.locator('#sign-out-error').waitFor();
  assert.equal((await (await anonymous.request.get(base + '/api/account')).json()).user.username, 'reader');
  await fillLogin(signIn.locator('#add-account-form'), 'second', memberPassword);
  await Promise.all([active(signIn, 'second'), active(secondTab, 'second')]);
  await secondTab.close();
  const sessions = (await anonymous.cookies()).filter(cookie => /^langy_(session|saved_)/u.test(cookie.name));
  assert.equal(sessions.length, 2);
  assert.ok(sessions.every(cookie => cookie.httpOnly && cookie.expires > Date.now() / 1000));
  assert.equal(await signIn.evaluate((secret) => JSON.stringify(localStorage).includes(secret), memberPassword), false);
  await signIn.reload(); await active(signIn, 'second');
  await signIn.setViewportSize({ width: 390, height: 840 });
  await openSwitcher(); await signIn.locator('#switch-users button').filter({ hasText: /^reader$/u }).click();
  await active(signIn, 'reader');
  await openSwitcher(); await signIn.locator('#sign-out-confirm').click();
  await signIn.locator('#login-users button').filter({ hasText: /^second$/u }).click();
  await active(signIn, 'second');
  await openSwitcher(); await signIn.locator('#add-account summary').click();
  await fillLogin(signIn.locator('#add-account-form'), 'reader', password);
  await active(signIn, 'reader');
  await openSwitcher(); await signIn.locator('#sign-out-all').click();
  await signIn.locator('#login-form').waitFor();
  assert.equal(await signIn.locator('#login-accounts').isVisible(), false);
  assert.equal((await anonymous.cookies()).some(cookie => /^langy_(session|saved_)/u.test(cookie.name)), false);
  results.push({ name: 'account switching survives refresh, updates other tabs and supports individual or device-wide logout', pass: true });
  assert.deepEqual(errors, []);
  for (const result of results) console.log('PASS', result.name);
} catch (error) {
  results.push({ name: 'startup and process regression checks', pass: false, error: error.stack }); throw error;
} finally {
  await writeFile('browser-results/startup-results.json', JSON.stringify(results, null, 2));
  await browser?.close(); server.kill('SIGTERM'); await delay(100); if (server.exitCode == null) server.kill('SIGKILL');
  await rm(folder, { recursive: true, force: true });
}
