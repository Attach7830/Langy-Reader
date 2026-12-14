import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createServer as httpServer } from 'node:http';
import JSZip from 'jszip';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { sampleBook } from '../server/sample.js';

const root = fileURLToPath(new URL('../', import.meta.url));

async function fixture(t,{demo=false,ollamaURL='http://127.0.0.1:1',languageURL='http://127.0.0.1:1'}={}) {
  const folder = await mkdtemp(join(tmpdir(), 'langy-book-upload-'));
  const probe = createServer().listen(0, '127.0.0.1'); await once(probe, 'listening');
  const { port } = probe.address(); await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env: { ...process.env,
    PORT: String(port), READER_DATA: folder, READER_STORAGE_ID: '', READER_DEMO: demo?'1':'0', READER_PASSWORD: '',
    OLLAMA_URL: ollamaURL, READER_LANGUAGE_URL: languageURL, READER_KOKORO_URL: '',
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (value) => { output = (output + value).slice(-10000); });
  t.after(async () => {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit'); }
    await rm(folder, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  // Cold starts under parallel test load can take more than three seconds.
  for (let attempt = 0; attempt < 500; attempt++) {
    if (child.exitCode !== null) throw new Error(output);
    try { if ((await fetch(base + '/healthz', { signal: AbortSignal.timeout(500) })).ok) return { base, folder }; }
    catch { /* Await startup. */ }
    await delay(20);
  }
  throw new Error('Reader startup timed out: ' + output);
}

test('cover uploads validate the image, preserve the book and replace just the displayed artwork', async t => {
  const { base } = await fixture(t), data = new FormData(), epub = await sampleBook();
  data.set('language','es');
  data.set('coverStyle','forest');
  data.set('file',new Blob([epub],{type:'application/epub+zip'}),'cover.epub');
  const create = await fetch(base+'/api/books',{method:'POST',body:data});
  assert.equal(create.status,201);
  const book = await create.json(), endpoint = base+'/api/books/'+book.id;
  const display = async () => Buffer.from(await (await fetch(endpoint+'/cover?display=1')).arrayBuffer());
  const shelf = async () => {
    const image = await fetch(endpoint+'/cover?display=1&thumb=1');
    assert.equal(image.headers.get('content-type'), 'image/webp');
    return Buffer.from(await image.arrayBuffer());
  };
  const defaultThumb = await shelf();
  assert.equal((await display()).readUInt32BE(16),760);
  const upload = bytes => {
    const body = new FormData();
    body.set('file',new Blob([bytes],{type:'image/png'}),'candidate.png');
    return fetch(endpoint+'/cover',{method:'POST',body});
  };
  const response = await upload(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZsAAAAASUVORK5CYII=','base64'));
  assert.equal(response.status,200);
  const updated = await response.json();
  assert.equal(updated.coverStyle,'auto');
  assert.equal(updated.thumbnailType,'image/png');
  const saved = await display();
  assert.equal(saved.readUInt32BE(16),1);
  assert.ok(!(await shelf()).equals(defaultThumb));
  assert.equal((await upload('<svg/>')).status,422);
  assert.equal((await upload(Buffer.alloc(4 * 1024 ** 2 + 1))).status,413);
  assert.deepEqual(await display(),saved);
  assert.deepEqual(Buffer.from(await (await fetch(endpoint+'/file')).arrayBuffer()),epub);
});

test('the actual book form uploads one EPUB/PDF with its language field, while invalid multipart requests get accurate errors', async (t) => {
  const { base, folder } = await fixture(t);
  const dom = new JSDOM(await readFile(join(root, 'index.html'), 'utf8')); t.after(() => dom.window.close());
  const form = dom.window.document.querySelector('#book-form');
  form.elements.title.value = 'Upload regression'; form.elements.author.value = 'Test author'; form.elements.language.value = 'es';
  form.elements.series.value = 'A reader series'; form.elements.seriesIndex.disabled = false; form.elements.seriesIndex.value = '2.5';
  form.elements.autoAudiobook.checked = true; form.elements.audiobookDelayMinutes.disabled = false; form.elements.audiobookDelayMinutes.value = '7';
  const epub = await sampleBook();
  function requestData({ languages = [], format = 'epub', field = 'file' } = {}) {
    const browser = new dom.window.FormData(form);
    browser.delete('source'); browser.delete('archiveReference'); browser.delete('archiveDownloadMode'); browser.delete('archiveSlowURL'); browser.delete('file');
    browser.delete('archiveQueueUnavailable');
    browser.set('coverStyle', 'auto');
    browser.set('languages', JSON.stringify(languages));
    const data = new FormData();
    for (const [name, value] of browser) data.append(name, String(value));
    data.set('categoryId', 'spanish');
    const bytes = format === 'epub' ? epub : Buffer.from('%PDF-1.4\n%%EOF\n');
    data.append(field, new Blob([bytes], { type: format === 'epub' ? 'application/epub+zip' : 'application/pdf' }), `book.${format}`);
    return { data, bytes };
  }
  const initial = (await (await fetch(base + '/api/library')).json()).books.length;
  for (const options of [{ format: 'epub', languages: [] }, { format: 'pdf', languages: ['es', 'en'] }]) {
    const { data, bytes } = requestData(options);
    const response = await fetch(base + '/api/books', { method: 'POST', body: data });
    const book = await response.json(); assert.equal(response.status, 201, JSON.stringify(book));
    assert.equal(book.series, 'A reader series'); assert.equal(book.seriesIndex, 2.5);
    assert.equal(book.title, 'Upload regression'); assert.equal(book.format, options.format);
    assert.deepEqual(book.languages, options.languages);
    const narration = await (await fetch(base + `/api/books/${book.id}/narration`)).json();
    assert.equal(narration.scheduled.state, 'waiting'); assert.equal(narration.scheduled.due, book.addedAt + 7 * 60000);
    await fetch(base + `/api/books/${book.id}/narration`, { method: 'DELETE' });
    assert.equal((await (await fetch(base + `/api/books/${book.id}/narration`)).json()).scheduled.state, 'cancelled');
    const download = await fetch(base + `/api/books/${book.id}/file`);
    assert.equal(download.status, 200); assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    assert.equal(download.headers.get('content-disposition'), null);
    const exported = await fetch(base + `/api/books/${book.id}/download.epub`);
    if (book.format === 'epub') {
      assert.equal(exported.status, 200);
      assert.equal(exported.headers.get('content-type'), 'application/epub+zip');
      assert.match(exported.headers.get('content-disposition'), /^attachment; filename="Langy - Upload regression\.epub"$/u);
      assert.deepEqual(Buffer.from(await exported.arrayBuffer()), bytes);
    } else {
      assert.equal(exported.status, 409, 'a PDF without a simplified edition cannot be downloaded as an EPUB');
    }
  }
  for (const [change, expected] of [
    [(data) => data.append('extra', 'unexpected'), /too many book details/i],
    [(data) => data.set('title', 'x'.repeat(1025)), /book details is too long/i],
    [(data) => data.append('file', new Blob([epub]), 'second.epub'), /one book at a time/i],
  ]) {
    const { data } = requestData(); change(data);
    const response = await fetch(base + '/api/books', { method: 'POST', body: data });
    assert.equal(response.status, 400); assert.match((await response.json()).error, expected);
  }
  const { data } = requestData({ field: 'unexpected-file' });
  const response = await fetch(base + '/api/books', { method: 'POST', body: data });
  assert.equal(response.status, 400); assert.match((await response.json()).error, /unexpected file field/i);
  const invalidDelay = requestData(); invalidDelay.data.set('audiobookDelayMinutes', '0');
  const rejected = await fetch(base + '/api/books', { method: 'POST', body: invalidDelay.data });
  assert.equal(rejected.status, 422); assert.match((await rejected.json()).error, /audiobook delay/i);
  assert.equal((await (await fetch(base + '/api/library')).json()).books.length, initial + 2);
  assert.deepEqual(await readdir(join(folder, 'uploads')), []);
});


test('HTTP document imports return a queued job, convert in the background and appear in the private library',async(t)=>{
  const {base}=await fixture(t), data=new FormData();data.set('title','A converted story');data.set('author','A Writer');data.set('language','es');data.append('file',new Blob(['La viajera llegó a una casa cerca del río. Había un libro abierto en la ventana.']),'story.txt');
  const response=await fetch(base+'/api/imports/convert',{method:'POST',body:data}),job=await response.json();assert.equal(response.status,202,JSON.stringify(job));assert.equal(job.kind,'conversion');
  let done;
  for(let index=0;index<100;index++){done=(await(await fetch(base+'/api/imports/web')).json()).jobs.find((item)=>item.id===job.id);if(['ready','error'].includes(done.state))break;await delay(30);}
  assert.equal(done.state,'ready',done.error);const library=await(await fetch(base+'/api/library')).json(),book=library.books.find((item)=>item.id===done.book);assert.equal(book.format,'epub');assert.equal(book.title,'A converted story');assert.equal(book.language,'es');
  const invalid=new FormData();invalid.append('file',new Blob(['not supported']),'book.mobi');const rejected=await fetch(base+'/api/imports/convert',{method:'POST',body:invalid});assert.equal(rejected.status,415);
  const settings=await(await fetch(base+'/api/settings/reader')).json();await fetch(base+'/api/settings/reader',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:settings.revision,changes:{nativeLanguage:'en-US',readingLanguages:['en-GB','es','zh-Hans']}})});
  const profile=await(await fetch(base+'/api/proficiency')).json();assert.ok(profile.accountId);assert.ok(profile.languages.every((row)=>row.language!=='en'));assert.ok(profile.languages.some((row)=>row.language==='zh'));
});


test('demo conversion jobs use the visitor cookie and remain hidden from other sessions',async(t)=>{
  const {base}=await fixture(t,{demo:true}),session=await fetch(base+'/api/library'),cookie=session.headers.get('set-cookie').split(';')[0],data=new FormData();data.set('title','My demo story');data.set('language','es');data.append('file',new Blob(['Una historia sencilla para leer. La viajera encontró un libro junto a la ventana.']),'story.txt');
  const response=await fetch(base+'/api/imports/convert',{method:'POST',headers:{Cookie:cookie},body:data}),queued=await response.json();assert.equal(response.status,202,JSON.stringify(queued));let job;
  for(let index=0;index<100;index++){job=(await(await fetch(base+'/api/imports/web',{headers:{Cookie:cookie}})).json()).jobs.find((item)=>item.id===queued.id);if(['ready','error'].includes(job?.state))break;await delay(30);}assert.equal(job.state,'ready',job.error);
  const other=await(await fetch(base+'/api/imports/web')).json();assert.deepEqual(other.jobs,[]);const library=await(await fetch(base+'/api/library',{headers:{Cookie:cookie}})).json();assert.ok(library.books.some((item)=>item.id===job.book));
});

test('saved EPUB patterns remove only selected references from reading, search and downloads, and can be cleared', async t => {
  const { base } = await fixture(t);
  const source = await sampleBook({ chapters: [1, 2, 3].map(n => ({
    title: 'Sección ' + n, paragraphs: ['Hola [' + n + '], mundo. Texto impreso.'],
  })) });
  const form = new FormData();
  form.set('file', new Blob([source]), 'references.epub');
  form.set('language', 'es');
  const book = await (await fetch(base + '/api/books', { method: 'POST', body: form })).json();
  const url = base + '/api/books/' + book.id;
  const editor = async () => {
    for (let n = 0; n < 150; n++) {
      const data = await (await fetch(url + '/epub-narration')).json();
      if (data.state === 'ready') return data;
      assert.equal(data.state, 'indexing');
      await delay(40);
    }
    assert.fail('Timed out waiting for section index');
  };
  const save = async body => {
    const response = await fetch(url + '/epub-narration', { method: 'PUT', headers: { 'Content-Type':'application/json' },
      body: JSON.stringify({ revision: (await editor()).revision, exclusions: [], ...body }) });
    assert.equal(response.status, 200, await response.text());
  };
  const item = async () => (await (await fetch(base + '/api/library')).json()).books.find(b => b.id === book.id);
  const settings = { sectionKeys: ['epub:0', 'epub:2'], patterns: ['[number]'] };
  const start = (await editor()).section.text.indexOf('Texto');
  await save({ ...settings, exclusions: [{ key: 'epub:0', from: start, to: start + 5 }] });
  assert.deepEqual((await item()).epubPatterns, settings);
  assert.match((await editor()).section.text, /Hola \[1\]/, 'the editor always has the original');
  const search = async q => (await (await fetch(url + '/search?q=' + encodeURIComponent(q))).json()).results;
  assert.equal((await search('[1]')).length, 0);
  assert.equal((await search('[2]')).length, 1);
  assert.equal((await search('Hola, mundo')).length, 2);
  const copy = await JSZip.loadAsync(await (await fetch(url + '/download.epub')).arrayBuffer());
  for (const i of [0, 2]) assert.match(await copy.file('book/c' + i + '.xhtml').async('text'), /Hola, mundo\. Texto impreso\./);
  assert.match(await copy.file('book/c1.xhtml').async('text'), /Hola \[2\]/);
  assert.deepEqual(Buffer.from(await (await fetch(url + '/file')).arrayBuffer()), source);
  await save({ sectionKeys: ['epub:0','epub:1','epub:2'], patterns: ['[number]'] });
  assert.equal((await search('Hola, mundo')).length, 3);
  await save({ patterns: [] });
  assert.equal((await item()).epubPatterns, undefined);
  assert.deepEqual(Buffer.from(await (await fetch(url + '/download.epub')).arrayBuffer()), source);
});

test('EPUB tools edit a completed scan in place without another OCR or PDF extraction request', async t => {
  const calls = [];
  const searchable = '%PDF-1.4\nsearchable output\n%%EOF';
  const worker = httpServer(async (req, res) => {
    const path = req.url.split('?')[0];
    calls.push(path);
    let body = '';
    for await (const chunk of req) body += chunk;
    if (path === '/ocr') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'X-Langy-OCR-Pages': '3', 'X-Langy-OCR-Text-Pages': '2' });
      return res.end(searchable);
    }
    res.setHeader('Content-Type', 'application/json');
    if (path === '/pdf') {
      const texts = body.includes('searchable output') ? ['', 'Chapter 1\nThe story begins.', 'Another page.'] : ['', '', ''];
      return res.end(JSON.stringify({ chapters: texts.map((text, i) => ({ key: 'pdf:' + (i+1), title: 'Page ' + (i+1), text })) }));
    }
    res.end(JSON.stringify({ languages: ['eng'], tokens: [], lemmas: [], method: 'contextual' }));
  });
  worker.listen(0, '127.0.0.1'); await once(worker, 'listening');
  t.after(() => { worker.closeAllConnections(); worker.close(); });
  const { base } = await fixture(t, { languageURL: 'http://127.0.0.1:' + worker.address().port });
  const form = new FormData();
  form.set('file', new Blob(['%PDF-1.4\nscan\n%%EOF']), 'scan.pdf');
  form.set('language', 'en');
  const book = await (await fetch(base + '/api/books', { method: 'POST', body: form })).json();
  const url = base + '/api/books/' + book.id;
  const send = (path, body, method = 'PUT') => fetch(url + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  async function tools() {
    for (let n = 0; n < 150; n++) {
      const response = await fetch(url + '/epub-narration');
      if (response.ok) {
        const data = await response.json();
        if (data.state === 'ready') return data;
        assert.equal(data.state, 'indexing');
      } else assert.equal(response.status, 409, await response.text());
      await delay(40);
    }
    assert.fail('No text edition. Worker calls ' + calls.join(', '));
  }
  assert.equal((await fetch(url + '/epub-narration')).status, 409);
  assert.equal((await send('/ocr', { mode: 'redo', languages: ['eng'] }, 'POST')).status, 202);
  const first = await tools();
  const afterScan = calls.length;
  assert.equal(calls.filter(path => path === '/ocr').length, 1);
  assert.deepEqual(first.selection.sectionKeys, ['pdf:2', 'pdf:3']);
  assert.deepEqual(first.section.headings, [{ from: 0, to: 9 }]);
  assert.equal((await fetch(url + '/epub-timing')).status, 422);
  const oldEdition = await (await fetch(url + '/epub-text')).json();
  const settings = { ...first.selection, revision: first.revision, spaceHeadings: true, detectHeadings: true, sectionKeys: ['pdf:2'] };
  const update = await send('/epub-narration', settings);
  assert.equal(update.status, 200, await update.text());
  assert.equal((await send('/epub-narration', settings)).status, 409);
  const edition = await (await fetch(url + '/epub-text')).json();
  assert.equal(edition.spaceHeadings, true);
  assert.notEqual(edition.revision, oldEdition.revision);
  assert.deepEqual(edition.pages, oldEdition.pages);
  const review = await (await fetch(url + '/pdf-review?page=2')).json();
  const corrected = 'Chapter 1\nThe corrected story [33].';
  assert.equal((await send('/pdf-review', { revision: review.revision, edits: [{ page: 2, text: corrected }], excluded: [] })).status, 200);
  const again = await tools();
  assert.equal(again.section.text, corrected);
  assert.equal(again.outdated, false);
  assert.deepEqual(again.selection.sectionKeys, ['pdf:2'], 'page choices survive text corrections');
  assert.equal(again.selection.spaceHeadings, true);
  const beforeFilter = await (await fetch(url + '/epub-text')).json();
  assert.equal((await send('/epub-narration', { ...again.selection, revision: again.revision, patterns: ['[number]'], exclusions: [{ key: 'pdf:2', from: 0, to: 9 }] })).status, 200);
  const filtered = await (await fetch(url + '/epub-text')).json();
  assert.notEqual(filtered.revision, beforeFilter.revision);
  assert.equal(filtered.pages[0].text, 'Chapter 1\nThe corrected story.');
  assert.equal((await (await fetch(url + '/epub-text?edit=1')).json()).pages[0].text, corrected);
  const copy = await JSZip.loadAsync(await (await fetch(url + '/download.epub')).arrayBuffer());
  assert.match(await copy.file('EPUB/page-2.xhtml').async('text'), /<h2 dir="auto">Chapter 1<\/h2><p dir="auto">The corrected story\.<\/p>/);
  assert.match(await copy.file('EPUB/page-3.xhtml').async('text'), /Another page\./, 'audio exclusions do not delete text');
  const latest = await (await fetch(url + '/pdf-review?page=2')).json();
  assert.equal((await send('/pdf-review', { revision: latest.revision, edits: [{ page: 2, text: 'A completely different passage.' }], excluded: [] })).status, 200);
  assert.equal((await tools()).outdated, true, 'never silently move an exclusion to different text');
  assert.equal(await (await fetch(url + '/file')).text(), searchable);
  const library = await (await fetch(base + '/api/library')).json();
  assert.deepEqual(library.books.filter(item => item.id !== 'sample').map(item => item.id), [book.id]);
  assert.deepEqual(calls.slice(afterScan).filter(path => path.startsWith('/ocr') || path === '/pdf'), []);
});

test('simplified EPUB downloads use the reviewed PDF text and omit excluded pages', async (t) => {
  const prompts = [];
  const worker = httpServer(async (req, res) => {
    if (req.url === '/api/chat') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { messages } = JSON.parse(body);
      prompts.push(messages);
      const truncated = messages[1].content.includes('Truncate this');
      const text = messages[1].content.includes('Replace everything') ? 'X' : 'Revised & corrected.';
      return res.end(JSON.stringify({ done:true, done_reason: truncated ? 'length' : 'stop', message:{content:JSON.stringify({text})} }));
    }
    req.resume();
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.startsWith('/pdf') ? { chapters: [
      { key: 'pdf:1', title: 'Page 1', text: 'Exclude this page.' },
      { key: 'pdf:2', title: 'Page 2', text: 'Original text.' },
    ] } : { tokens: [], lemmas: [], method: 'contextual' }));
  });
  worker.listen(0, '127.0.0.1'); await once(worker, 'listening');
  t.after(() => { worker.closeAllConnections(); worker.close(); });
  const service = 'http://127.0.0.1:' + worker.address().port;
  const { base } = await fixture(t, { languageURL: service, ollamaURL: service });
  const data = new FormData();
  data.set('file', new Blob(['%PDF-1.4\n%%EOF\n']), 'pages.pdf');
  data.set('title', 'Lectura / 中文.pdf');
  const book = await (await fetch(base + '/api/books', { method: 'POST', body: data })).json();
  const url = base + '/api/books/' + book.id;
  async function ready(path) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const response = await fetch(url + path);
      if (path === '/pdf-review') {
        const review = await response.json();
        if (review.state === 'ready') return review;
        assert.equal(review.state, 'indexing', JSON.stringify(review));
      } else {
        if (response.ok) return response;
        assert.equal(response.status, 409, await response.text());
      }
      await delay(40);
    }
    assert.fail('Timed out waiting for ' + path);
  }
  const { revision } = await ready('/pdf-review');
  const cleanup = changes => fetch(url + '/pdf-review/cleanup', { method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({revision,page:2,...changes}) });
  assert.equal((await cleanup({revision:'stale'})).status,409);
  assert.equal((await cleanup({page:9})).status,422);
  assert.equal((await cleanup({text:'a'.repeat(40001)})).status,422);
  assert.equal(prompts.length,0);
  const suggestion = await (await cleanup({text:'Revised & cor-\nrected.'})).json();
  assert.equal(suggestion.text, 'Revised & corrected.');
  assert.match(prompts[0][0].content,/book content/);
  assert.match(prompts[0][1].content,/Never translate/);
  assert.match(prompts[0][1].content,/Remove incoherent OCR debris/);
  assert.match(prompts[0][1].content,/only when the visible letters and surrounding context clearly support/);
  assert.equal((await cleanup({text:'Truncate this text'})).status,502);
  assert.equal((await cleanup({text:'Replace everything'})).status,502);
  assert.equal((await (await fetch(url+'/pdf-review?page=2')).json()).page.text,'Original text.');
  const queued = await fetch(url + '/pdf-review/cleanup/jobs', { method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({revision, pages:[1,2], excluded:[1], edits:[{page:2,text:'Revised & cor-\nrected.'}]}) });
  assert.equal(queued.status,202);
  const {job} = await queued.json();
  assert.equal(job.total,1);
  let result;
  for(let i=0;i<100;i++) {
    result = (await (await fetch(url + '/pdf-review/cleanup')).json()).job;
    if(result.state==='ready' || result.state==='error') break;
    await delay(30);
  }
  assert.equal(result.state,'ready',result.error);
  assert.deepEqual(result.suggestions,[{page:2,...suggestion}]);
  assert.equal((await ready('/pdf-review')).cleanup.id,job.id);
  const queue = await (await fetch(base + '/api/processes')).json();
  const row = queue.jobs.find(j=>j.id==='pdf-cleanup:'+job.id);
  assert.equal(row.reviewCleanup,true);
  assert.equal(row.cancellable,false);
  assert.ok(!JSON.stringify(row).includes('Revised'));
  const edit = await fetch(url + '/pdf-review', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, excluded: [1], edits: [{ page: 2, text: suggestion.text }] }) });
  assert.ok(edit.ok, await edit.text());
  assert.equal((await (await fetch(url+'/pdf-review/cleanup')).json()).job,null);
  const response = await ready('/download.epub');
  assert.equal(response.headers.get('content-type'), 'application/epub+zip');
  assert.match(response.headers.get('content-disposition'), /^attachment;.*Simplified\.epub/u);
  const zip = await JSZip.loadAsync(await response.arrayBuffer());
  assert.equal(await zip.file('mimetype').async('text'), 'application/epub+zip');
  assert.equal(zip.file('EPUB/page-1.xhtml'), null);
  assert.match(await zip.file('EPUB/page-2.xhtml').async('text'), /Revised &amp; corrected\./u);
});
