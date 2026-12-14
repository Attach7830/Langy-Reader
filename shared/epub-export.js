import JSZip from 'jszip';
import { applyChapterTitle } from './epub-title-layout.js';
import { epubPatternMatcher, removeEpubMatches } from './epub-patterns.js';

const pathOf = (base, href) => {
  const url = new URL(href, 'https://epub.invalid/' + base);
  return url.origin === 'https://epub.invalid' ? decodeURIComponent(url.pathname.slice(1)) : null;
};

const elements = (root, tag) => Array.from(root.getElementsByTagNameNS('*', tag));

// Match the reader's first contents entry per spine document. Leave links to
// subsections and page lists intact, including in older EPUB 2 navigation.
function updateContents(doc, name, titles, ncx) {
  const pending = new Map(titles);
  let changed = false;
  function label(node, href) {
    if (!node || !href || !node.textContent.trim()) return;
    const target = pathOf(name, href);
    if (!pending.has(target)) return;
    node.textContent = pending.get(target);
    pending.delete(target);
    changed = true;
  }
  if (ncx) {
    for (const point of elements(doc, 'navPoint')) {
      const children = Array.from(point.childNodes);
      const content = children.find(child => child.localName === 'content');
      const title = children.find(child => child.localName === 'navLabel');
      if (title) label(elements(title, 'text')[0], content?.getAttribute('src'));
    }
  } else {
    const lists = elements(doc, 'nav');
    const toc = lists.find(node => (node.getAttribute('epub:type') || '').split(/\s+/u).includes('toc')
      || node.getAttribute('role') === 'doc-toc') || lists.find(node => !node.hasAttribute('epub:type'));
    if (toc) for (const link of elements(toc, 'a')) label(link, link.getAttribute('href'));
  }
  return changed;
}

// Both the saved download and the editor's draft copy use the same spine
// indices and text-node edits, including manually selected title boundaries.
export async function exportEpub(bytes, { epubPatterns, removeLinks, spaceHeadings, titles, chapterTitles }, { parser, serializer, format, signal }) {
  const forSection = epubPatternMatcher(epubPatterns);
  const zip = await JSZip.loadAsync(bytes);
  async function xml(path, type = 'application/xml') {
    signal?.throwIfAborted();
    const file = zip.file(path);
    if (!file) throw new Error('Missing EPUB document.');
    const raw = await file.async('uint8array');
    const encoding = raw[0] === 255 ? 'utf-16le' : raw[0] === 254 ? 'utf-16be' : 'utf-8';
    const doc = parser.parseFromString(new TextDecoder(encoding, { fatal:true }).decode(raw),type);
    if (elements(doc, 'parsererror').length) throw new Error('Could not parse an EPUB document. The original is unchanged.');
    return doc;
  }
  // The EPUB navigation manifest still needs working targets for the
  // reading app's own contents menu. Give a visible TOC its own inert copy.
  const container = await xml('META-INF/container.xml');
  const path = elements(container, 'rootfile')[0]?.getAttribute('full-path');
  if (!path) throw new Error('Missing EPUB package.');
  const opf = await xml(path);
  const fixed = elements(opf, 'meta').find(item => item.getAttribute('property') === 'rendition:layout')?.textContent.trim() === 'pre-paginated';
  const manifest = elements(opf, 'manifest')[0], bookSpine = elements(opf, 'spine')[0];
  if (!manifest || !bookSpine) throw new Error('Missing EPUB package.');
  const items = new Map(elements(manifest, 'item').map(item => [item.getAttribute('id'), item]));
  const manual = new Map(), refs = new Map(), labels = new Map(), filters = new Map();
  for (const [index, ref] of elements(bookSpine, 'itemref').entries()) {
    const id = ref.getAttribute('idref');
    if (titles?.has('epub:' + index)) labels.set(id, titles.get('epub:' + index));
    if (!refs.has(id)) refs.set(id, []);
    refs.get(id).push(ref);
    if (ref.getAttribute('linear') !== 'no') {
      filters.set(ref, forSection('epub:' + index));
      const title = chapterTitles?.['epub:' + index];
      if (title) manual.set(ref, title);
    }
  }
  const placedTitles = new Map();
  let changedPackage = false, changedText = false;
  function copyItem(item, prefix) {
    const original = item.getAttribute('href');
    let suffix = 0, copyId, href, output;
    do {
      copyId = prefix + ++suffix;
      href = original.slice(0, original.lastIndexOf('/') + 1) + copyId + '.xhtml';
      output = pathOf(path, href);
    } while (items.has(copyId) || zip.file(output));
    const copy = item.cloneNode(false);
    copy.setAttribute('id', copyId); copy.setAttribute('href', href);
    const properties = (copy.getAttribute('properties') || '').split(/\s+/u).filter(p => p && p !== 'nav');
    if (properties.length) copy.setAttribute('properties', properties.join(' '));
    else copy.removeAttribute('properties');
    item.parentNode.appendChild(copy);
    items.set(copyId, copy);
    changedPackage = true;
    return { copyId, output };
  }
  // If a resource appears twice, the selected title belongs only to this
  // occurrence. Split it before applying any section-specific text filters.
  if (spaceHeadings && !fixed) for (const ref of manual.keys()) {
    const id = ref.getAttribute('idref'), item = items.get(id);
    if (refs.get(id).length === 1 || !item || /\bnav\b/u.test(item.getAttribute('properties'))
        || !['application/xhtml+xml','text/html'].includes(item.getAttribute('media-type'))
        || ref.getAttribute('properties')?.includes('pre-paginated')) continue;
    const name = pathOf(path, item.getAttribute('href'));
    if (!name || !zip.file(name)) continue;
    const { copyId, output } = copyItem(item, 'langy-title-');
    zip.file(output, await zip.file(name).async('uint8array'), { createFolders: false });
    refs.set(id, refs.get(id).filter(other => other !== ref));
    refs.set(copyId, [ref]);
    labels.set(copyId, labels.get(id));
    ref.setAttribute('idref', copyId);
  }
  for (const [id, item] of [...items]) {
    const media = item.getAttribute('media-type'), spine = refs.get(id);
    const svg = media === 'image/svg+xml', nav = /\bnav\b/u.test(item.getAttribute('properties'));
    if (media !== 'application/xhtml+xml' && media !== 'text/html' && !svg) continue;
    if (nav && !spine) continue;
    const selected = !svg && spine?.filter(ref => filters.get(ref));
    const title = spine && manual.get(spine[0]);
    if (!removeLinks && !selected?.length && !(spaceHeadings && (format || title) && spine && !nav && !svg)) continue;
    const name = pathOf(path,item.getAttribute('href'));
    if (!name || (!spine && !zip.file(name))) continue;
    const doc = await xml(name,svg ? media : 'application/xhtml+xml');
    const body = svg ? doc.documentElement : elements(doc, 'body')[0];
    if (!body) continue;
    const spacing = spaceHeadings && spine && !nav && !svg && !fixed &&
      !spine.some(ref => ref.getAttribute('properties')?.includes('pre-paginated'));
    const placed = spacing && applyChapterTitle(body, title);
    if (placed) {
      placedTitles.set(name, title.title);
      const head = elements(doc, 'head')[0];
      const label = head && elements(head, 'title')[0];
      if (label) label.textContent = title.title;
    }
    const styled = format?.(body, spacing, labels.get(id)) || placed;
    // The same XHTML resource can occur more than once in the spine.
    // Give a selected occurrence its own copy if other occurrences keep it.
    const split = selected?.length && selected.length < spine.length;
    const base = split && styled ? serializer.serializeToString(doc) : null;
    const cleaned = selected?.length && removeEpubMatches(body, filters.get(selected[0]));
    if (!styled && !cleaned) continue;
    changedText = true;
    let output = name;
    if (nav || (split && cleaned)) {
      if (base && cleaned && !nav) zip.file(name, base, { createFolders: false });
      const copy = copyItem(item, nav ? 'langy-contents-' : 'langy-section-');
      output = copy.output;
      for (const ref of split && cleaned ? selected : spine) ref.setAttribute('idref', copy.copyId);
    }
    zip.file(output,serializer.serializeToString(doc),{createFolders:false});
  }
  if (placedTitles.size) for (const item of items.values()) {
    const ncx = item.getAttribute('media-type') === 'application/x-dtbncx+xml';
    if (!ncx && !/\bnav\b/u.test(item.getAttribute('properties'))) continue;
    const name = pathOf(path, item.getAttribute('href'));
    if (!name || !zip.file(name)) continue;
    try {
      const doc = await xml(name);
      if (updateContents(doc, name, placedTitles, ncx)) zip.file(name, serializer.serializeToString(doc), { createFolders: false });
    } catch {
      // Preserve an unreadable optional contents file as supplied.
      signal?.throwIfAborted();
    }
  }
  signal?.throwIfAborted();
  if (!changedText && !removeLinks && !spaceHeadings) return bytes;
  if (changedPackage) zip.file(path,serializer.serializeToString(opf),{createFolders:false});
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
