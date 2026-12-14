import JSZip from 'jszip';
import { pdfEpub } from '../shared/pdf-epub.js';
import { accountHeaders } from './auth.js';
import { removeBookLinks } from './book-links.js';
import { spaceChapterHeadings } from './epub-outline.js';

const pathOf = (base, href) => {
  const url = new URL(href, 'https://epub.invalid/' + base);
  return url.origin === 'https://epub.invalid' ? decodeURIComponent(url.pathname.slice(1)) : null;
};

export async function formatEpub(bytes, { removeLinks, spaceHeadings, titles }, signal) {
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
  // The EPUB navigation manifest still needs working targets for the
  // reading app's own contents menu. Give a visible TOC its own inert copy.
  const container = await xml('META-INF/container.xml');
  const path = container.querySelector('rootfile')?.getAttribute('full-path');
  if (!path) throw new Error('Missing EPUB package.');
  const opf = await xml(path);
  const fixed = opf.querySelector('meta[property="rendition:layout"]')?.textContent.trim() === 'pre-paginated';
  const items = new Map(Array.from(opf.querySelectorAll('manifest item'), item => [item.getAttribute('id'),item]));
  const refs = new Map(), labels = new Map();
  for (const [index, ref] of opf.querySelectorAll('spine itemref').entries()) {
    const id = ref.getAttribute('idref');
    if (titles?.has('epub:' + index)) labels.set(id, titles.get('epub:' + index));
    if (!refs.has(id)) refs.set(id, []);
    refs.get(id).push(ref);
  }
  let changedPackage = false;
  for (const [id, item] of items) {
    const media = item.getAttribute('media-type'), spine = refs.get(id);
    const svg = media === 'image/svg+xml', nav = /\bnav\b/u.test(item.getAttribute('properties'));
    if (media !== 'application/xhtml+xml' && !svg) continue;
    if (nav && !spine) continue;
    if (!removeLinks && (!spine || nav || svg)) continue;
    const name = pathOf(path,item.getAttribute('href'));
    if (!name || (!spine && !zip.file(name))) continue;
    const doc = await xml(name,media);
    const body = svg ? doc.documentElement : doc.querySelector('body');
    if (!body) continue;
    const links = removeLinks && removeBookLinks(body);
    const headings = spaceHeadings && spine && !nav && !svg && !fixed &&
      !spine.some(ref => ref.getAttribute('properties')?.includes('pre-paginated')) && spaceChapterHeadings(body, labels.get(id));
    if (!links && !headings) continue;
    let output = name;
    if (nav) {
      const original = item.getAttribute('href');
      let suffix = 0, copyId, href;
      do {
        copyId = 'langy-contents-' + ++suffix;
        href = original.slice(0, original.lastIndexOf('/') + 1) + copyId + '.xhtml';
        output = pathOf(path, href);
      } while (items.has(copyId) || zip.file(output));
      const copy = item.cloneNode(false);
      copy.setAttribute('id', copyId); copy.setAttribute('href', href);
      const properties = copy.getAttribute('properties').split(/\s+/u).filter(p => p && p !== 'nav');
      if (properties.length) copy.setAttribute('properties', properties.join(' '));
      else copy.removeAttribute('properties');
      item.parentNode.append(copy);
      for (const ref of spine) ref.setAttribute('idref', copyId);
      changedPackage = true;
    }
    zip.file(output,new XMLSerializer().serializeToString(doc),{createFolders:false});
  }
  if (changedPackage) zip.file(path,new XMLSerializer().serializeToString(opf),{createFolders:false});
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
  const pdf = book.format === 'pdf';
  const response = await fetch('/api/books/'+encodeURIComponent(book.id)+(pdf ? '/epub-text' : '/file'),{ signal, headers:accountHeaders() });
  if (!response.ok) throw new Error('Could not load the original EPUB.');
  // PDF pages are already plain text. Build directly from the saved edition
  // so unsaved spacing choices also work without fetching the original PDF.
  const bytes = pdf
    ? await pdfEpub(book, { ...await response.json(), spaceHeadings: options.spaceHeadings })
    : await formatEpub(await response.arrayBuffer(),options,signal);
  signal.throwIfAborted();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes],{type:'application/epub+zip'}));
  link.download = (book.title || 'Langy').replace(/[\\/:*?"<>|]/gu, '-') + ' - Langy.epub';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),60000);
}
