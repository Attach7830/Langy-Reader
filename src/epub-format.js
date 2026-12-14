import JSZip from 'jszip';
import { accountHeaders } from './auth.js';
import { removeBookLinks } from './book-links.js';
import { spaceChapterHeadings } from './epub-outline.js';

const pathOf = (base, href) => {
  const url = new URL(href, 'https://epub.invalid/' + base);
  return url.origin === 'https://epub.invalid' ? decodeURIComponent(url.pathname.slice(1)) : null;
};

export async function formatEpub(bytes, { removeLinks, spaceHeadings }, signal) {
  const zip = await JSZip.loadAsync(bytes);
  async function xml(path, type = 'application/xml') {
    signal?.throwIfAborted();
    const file = zip.file(path);
    if (!file) throw new Error('Missing EPUB document.');
    const raw = await file.async('uint8array');
    const encoding = raw[0] === 255 ? 'utf-16le' : raw[0] === 254 ? 'utf-16be' : 'utf-8';
    const doc = new DOMParser().parseFromString(new TextDecoder(encoding, { fatal:true }).decode(raw),type);
    if (doc.querySelector('parsererror')) throw new Error('Could not parse an EPUB document. The original is unchanged.');
    return doc;
  }
  // Work only on spine documents. Leave metadata, navigation and resources
  // alone, including the EPUB 3 navigation document when it is in the spine.
  const container = await xml('META-INF/container.xml');
  const path = container.querySelector('rootfile')?.getAttribute('full-path');
  if (!path) throw new Error('Missing EPUB package.');
  const opf = await xml(path);
  const fixed = opf.querySelector('meta[property="rendition:layout"]')?.textContent.trim() === 'pre-paginated';
  const items = new Map(Array.from(opf.querySelectorAll('manifest item'), item => [item.getAttribute('id'),item]));
  const visited = new Set();
  for (const ref of opf.querySelectorAll('spine itemref')) {
    const item = items.get(ref.getAttribute('idref'));
    if (!item || item.getAttribute('media-type') !== 'application/xhtml+xml' || /\bnav\b/u.test(item.getAttribute('properties'))) continue;
    const name = pathOf(path,item.getAttribute('href'));
    if (!name || visited.has(name)) continue;
    visited.add(name);
    const doc = await xml(name,'application/xhtml+xml');
    const body = doc.querySelector('body');
    if (!body) continue;
    const links = removeLinks && removeBookLinks(body);
    const headings = spaceHeadings && !fixed && !ref.getAttribute('properties')?.includes('pre-paginated') && spaceChapterHeadings(body);
    if (links || headings) zip.file(name,new XMLSerializer().serializeToString(doc),{createFolders:false});
  }
  signal?.throwIfAborted();
  // Retain the original compressed resources in a conforming EPUB. Avoid
  // inflating all the images into memory just to repackage a few XHTML files.
  const options = { type:'uint8array', compression:'DEFLATE' };
  if (Object.keys(zip.files)[0] === 'mimetype') {
    zip.file('mimetype','application/epub+zip',{compression:'STORE'});
    return zip.generateAsync(options);
  }
  // Repair a missing or misplaced mimetype when exporting an older book.
  const copy = new JSZip();
  copy.file('mimetype','application/epub+zip',{compression:'STORE'});
  zip.forEach((path,file) => {
    if (path !== 'mimetype' && !file.dir) copy.file(path,file.async('uint8array'),{createFolders:false});
  });
  return copy.generateAsync(options);
}

export async function downloadFormattedEpub(book, options, signal) {
  const response = await fetch('/api/books/'+encodeURIComponent(book.id)+'/file',{ signal, headers:accountHeaders() });
  if (!response.ok) throw new Error('Could not load the original EPUB.');
  const bytes = await formatEpub(await response.arrayBuffer(),options,signal);
  signal.throwIfAborted();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes],{type:'application/epub+zip'}));
  link.download = (book.title || 'Langy').replace(/[\\/:*?"<>|]/gu, '-') + ' - Langy.epub';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),60000);
}
