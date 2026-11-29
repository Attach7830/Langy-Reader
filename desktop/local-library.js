import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { maxUpload, openLibrary, RequestError } from '../server/books.js';
import { openThesaurus } from '../server/thesaurus.js';
import { openMandarin } from '../server/mandarin.js';
import { onlineDictionary } from './online-dictionary.js';

export const localURL = 'langy://reader/';
const contentTypes = {
  '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
};
const assets = /^\/assets\/[a-z\d_.@+-]+$/iu;
const pdfAssets = /^\/pdf-assets\/(cmaps|standard_fonts|wasm|iccs)\/([a-z\d_.+-]+)$/iu;
const bookPath = /^\/api\/books\/([a-f\d-]{36}|sample)(\/file|\/cover|\/bookmarks(?:\/remove)?|\/pinyin)?$/u;
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' data: blob:; font-src 'self' data: blob:; frame-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; base-uri 'self'; form-action 'none'; object-src 'none'",
};
const json = (value, status = 200) => Response.json(value, { status, headers });

async function fileResponse(path, request, contentType) {
  const file = await stat(path);
  if (!file.isFile()) throw new RequestError(404, 'File not found.');
  return new Response(request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(path)), {
    headers: { ...headers, 'Content-Type': contentType || contentTypes[extname(path)] || 'application/octet-stream', 'Content-Length': String(file.size) },
  });
}

async function* boundedBody(request, max) {
  let bytes = 0;
  for await (const chunk of request.body || []) {
    bytes += chunk.byteLength;
    if (bytes > max) throw new RequestError(413, 'The file or request is too large.');
    yield chunk;
  }
}

async function jsonBody(request) {
  let body;
  try {
    const chunks = [];
    for await (const chunk of boundedBody(request, 160 * 1024)) chunks.push(chunk);
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'The request could not be read.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, 'The request could not be read.');
  return body;
}

export async function openLocalLibrary({ root, data, renderer = join(root, 'desktop', 'dist'), lookupOnline = onlineDictionary() }) {
  const library = await openLibrary(data);
  const lookup = openThesaurus(), mandarin = openMandarin();
  await Promise.all((await readdir(library.uploads)).filter((name) => /^desktop-[a-f\d-]{36}$/u.test(name))
    .map((name) => rm(join(library.uploads, name), { force: true })));

  async function addBook(request, url) {
    const name = url.searchParams.get('name') || '';
    if (name.length > 300 || /[\/\\\p{Control}]/u.test(name) || !/\.(epub|pdf)$/iu.test(name)) {
      throw new RequestError(415, 'Choose an EPUB or PDF file.');
    }
    const id = randomUUID(), path = join(library.uploads, 'desktop-' + id);
    try {
      await pipeline(Readable.from(boundedBody(request, maxUpload)), createWriteStream(path, { flags: 'wx' }), { signal: request.signal });
      const { size } = await stat(path);
      return json(await library.importBook(id, { path, size, originalname: name }, {}), 201);
    } finally { await rm(path, { force: true }); }
  }

  return async (request) => {
    try {
      const url = new URL(request.url), path = url.pathname;
      if (!url.href.startsWith(localURL) || url.username || url.password) return json({ error: 'Unknown page.' }, 404);
      const method = request.method, read = method === 'GET' || method === 'HEAD';
      const origin = request.headers.get('origin');
      if (!read && origin && origin !== localURL.slice(0, -1)) return json({ error: 'Open Langy Reader to continue.' }, 403);
      if (read && path === '/') return await fileResponse(join(renderer, 'index.html'), request);
      if (read && assets.test(path)) return await fileResponse(join(renderer, path.slice(1)), request);
      const pdfAsset = read && pdfAssets.exec(path);
      if (pdfAsset && !['.', '..'].includes(pdfAsset[2])) {
        return await fileResponse(join(root, 'node_modules', 'pdfjs-dist', pdfAsset[1], pdfAsset[2]), request);
      }
      if (path === '/api/library') {
        if (method === 'GET') return json(library.snapshot());
        if (method === 'POST') return await addBook(request, url);
      }
      if (method === 'POST' && path === '/api/dictionary/word') return json(lookup(await jsonBody(request)));
      if (method === 'POST' && path === '/api/dictionary/online') return json(await lookupOnline(await jsonBody(request), request.signal));
      if (method === 'POST' && path === '/api/mandarin/word') return json(mandarin.lookup(await jsonBody(request)));
      const match = bookPath.exec(path);
      if (match) {
        const [, id, resource] = match;
        const book = library.getBook(id);
        if (read && resource === '/file') return await fileResponse(library.filePath(book), request, book.format === 'pdf' ? 'application/pdf' : 'application/epub+zip');
        if (read && resource === '/cover' && book.thumbnailType) return await fileResponse(library.coverPath(book), request, book.thumbnailType);
        if (method === 'GET' && resource === '/bookmarks') return json({ bookmarks: library.bookmarks(id) });
        if (method === 'POST' && resource === '/bookmarks') return json(library.saveBookmark(id, await jsonBody(request)));
        if (method === 'POST' && resource === '/bookmarks/remove') return json(library.removeBookmarkTarget(id, (await jsonBody(request)).target));
        if (method === 'POST' && resource === '/pinyin') return json(mandarin.annotation(await jsonBody(request)));
        if (method === 'PATCH' && !resource) {
          const { title, author, language } = await jsonBody(request);
          return json(library.editBook(id, { title, author, language, categoryId: book.categoryId }));
        }
        if (method === 'DELETE' && !resource) { await library.removeBook(id); return json({ removed: true }); }
      }
      return json({ error: 'Unknown page.' }, 404);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      if (error.code === 'ENOENT') return json({ error: 'File not found.' }, 404);
      if (!request.signal.aborted) console.error(error);
      return json({ error: 'Langy could not access this file or library.' }, 500);
    }
  };
}
