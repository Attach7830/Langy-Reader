import { readFile } from 'node:fs/promises';
import { DOMParser } from '@xmldom/xmldom';
import { XMLParser } from 'fast-xml-parser';
import yauzl from 'yauzl';
import { readingText, readingBlocks } from '../shared/reading-text.js';
import { isChapterHeading, openingHeadingSize, placeholderTitle } from '../shared/epub-headings.js';
import { languageSpans, bookLanguages } from '../shared/language.js';
import { RequestError } from './books.js';

const xml = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false, processEntities: false });
const list = (value) => value == null ? [] : [value].flat();
const parser = new DOMParser({ onError() {} });
const elements = (root, tag) => Array.from(root.getElementsByTagNameNS('*', tag));
const label = (node) => node?.textContent?.replace(/\s+/gu, ' ').trim().slice(0, 150);

function archiveTarget(href, base) {
  try {
    const url = new URL(href, `https://epub.invalid/${base}`);
    if (url.origin !== 'https://epub.invalid') return null;
    return { file: decodeURIComponent(url.pathname.slice(1)), fragment: decodeURIComponent(url.hash.slice(1)) };
  } catch { return null; }
}

function chapterMarkers(doc, body, content, targets, title) {
  const { text, runs } = content;
  const order = new Map();
  function visit(node) {
    order.set(node, order.size);
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
  }
  if (body) visit(body);
  const all = elements(doc, '*');
  const offset = (node) => {
    const index = order.get(node);
    return index == null ? null : runs.find((run) => order.get(run.node) >= index)?.start ?? null;
  };
  const linked = targets.map((target) => ({ title: target.title,
    from: target.fragment ? offset(all.find((node) => node.getAttribute('id') === target.fragment)) : 0,
  })).filter((marker) => marker.from != null);
  const headings = all.filter((node) => /^h[1-3]$/u.test(node.localName)).map((node) => ({ title: label(node), from: offset(node) }))
    .filter((marker) => marker.title && marker.from != null);
  const source = linked.length > 1 ? linked : [...linked, ...headings];
  if (source.length <= 1) {
    for (const node of all.filter((node) => node.localName === 'hr' || /(?:scene|section)[-_]?break|separator|separador/iu.test(node.getAttribute('class') || ''))) {
      const from = offset(node);
      if (from != null) source.push({ from, title: text.slice(from).split(/\s/u).slice(0, 12).join(' ') + '…' });
    }
    if (source.length <= 1) {
      for (let distance = 5400; distance < text.length - 300; distance += 5400) {
        const from = runs.find((run) => run.start >= distance)?.start;
        if (from != null) source.push({ from, title: 'Reading marker · ' + text.slice(from).split(/\s/u).slice(0, 10).join(' ') + '…' });
      }
    }
  }
  const unique = new Map();
  for (const marker of source.sort((a, b) => a.from - b.from)) if (!unique.has(marker.from)) unique.set(marker.from, marker);
  if (!unique.has(0)) unique.set(0, { title, from: 0 });
  return [...unique.values()].sort((a, b) => a.from - b.from);
}

export async function extractBook(book, path, languageCall, layoutPages) {
  if (book.format === 'pdf') {
    const route = book.separateRunningHeaders ? '/pdf?headers=separate' : book.removeRunningHeaders ? '/pdf?headers=1' : '/pdf';
    const data = layoutPages ? { chapters: layoutPages } : await languageCall(route, await readFile(path), 'application/pdf');
    if (!layoutPages && ((book.separateRunningHeaders && !Number.isInteger(data.headersSeparated)) || (book.removeRunningHeaders && !Number.isInteger(data.headersRemoved)))) {
      throw new RequestError(503, 'Update the language service to detect running headers.');
    }
    return data.chapters.map((section) => ({ ...section, languages: languageSpans({ text: section.text,
      runs: [{ start: 0, end: section.text.length, node: null }] }, book.language, bookLanguages(book)) }));
  }
  return readEpubSections(book, path);
}

// A spine item and a TOC entry are different things. Match by resolved path,
// never by entry number. Several chapter anchors may share one spine item.
const genericName = /^(?:(?:section|chapter|part|page|sección|capítulo)\s*)?\d+\.?$/iu;
function sectionName(doc, book, tocTitle, fallback) {
  if (tocTitle && !genericName.test(tocTitle)) return tocTitle;
  const body = elements(doc, 'body')[0];
  const heading = body && elements(body, '*').find(node =>
    (/^h[1-6]$/u.test(node.localName) || node.getAttribute('role') === 'heading') && label(node));
  const headingTitle = label(heading);
  const first = body && elements(body, 'p')[0];
  const line = label(first);
  const documentTitle = label(elements(doc, 'head')[0]?.getElementsByTagNameNS('*', 'title')[0]);
  const names = [tocTitle, headingTitle, line && isChapterHeading(line, false) && line,
    documentTitle !== book.title && documentTitle].filter(name => name && !placeholderTitle(name));
  return names.find(name => !genericName.test(name))
    || names[0] || fallback;
}

export async function readEpubSections(book, path, { titlesOnly = false } = {}) {
  const zip = await yauzl.openPromise(path, { autoClose: false });
  try {
    const entries = new Map();
    for await (const entry of zip.eachEntry()) entries.set(entry.fileName, entry);
    async function text(name) {
      const entry = entries.get(name);
      if (!entry || entry.uncompressedSize > 80 * 1024 * 1024) throw new RequestError(422, 'An EPUB section could not be read.');
      const stream = await zip.openReadStreamPromise(entry);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      return Buffer.concat(chunks).toString('utf8');
    }
    const container = xml.parse(await text('META-INF/container.xml'));
    const root = list(container.container?.rootfiles?.rootfile).find((item) => item['@_full-path']);
    const opf = root?.['@_full-path'];
    if (!opf) throw new RequestError(422, 'The EPUB package could not be read.');
    const packageDoc = xml.parse(await text(opf)).package;
    const manifest = new Map(list(packageDoc.manifest.item).map((item) => [item['@_id'], item]));
    const targets = [];
    const nav = [...manifest.values()].find((item) => item['@_properties']?.split(/\s/u).includes('nav'));
    const ncx = manifest.get(packageDoc.spine['@_toc']) || [...manifest.values()].find((item) => item['@_media-type'] === 'application/x-dtbncx+xml');
    for (const navigation of [nav, ncx]) {
      if (!navigation || targets.length) continue;
      try {
        const navPath = archiveTarget(navigation['@_href'], opf)?.file;
        const doc = parser.parseFromString(await text(navPath), 'application/xml');
        if (navigation === nav) {
          const toc = elements(doc, 'nav').find((node) => (node.getAttribute('epub:type') || '').split(/\s/u).includes('toc')
            || node.getAttribute('role') === 'doc-toc') || elements(doc, 'nav')[0];
          for (const link of toc ? elements(toc, 'a') : []) {
            const target = link.hasAttribute('href') && archiveTarget(link.getAttribute('href'), navPath);
            if (target && label(link)) targets.push({ ...target, title: label(link) });
          }
        } else {
          for (const point of elements(doc, 'navPoint')) {
            const children = Array.from(point.childNodes);
            const content = children.find(node => node.localName === 'content');
            const target = content?.hasAttribute('src') && archiveTarget(content.getAttribute('src'), navPath);
            const title = label(children.find(node => node.localName === 'navLabel'));
            if (target && title) targets.push({ ...target, title });
          }
        }
      } catch { /* Missing navigation falls back to the book's own headings. */ }
    }
    const chapters = [], byFile = Map.groupBy(targets, target => target.file);
    for (const [index, reference] of list(packageDoc.spine.itemref).entries()) {
      if (reference['@_linear'] === 'no') continue;
      const item = manifest.get(reference['@_idref']);
      if (!item?.['@_href']) continue;
      const file = archiveTarget(item['@_href'], opf)?.file;
      const links = byFile.get(file) || [];
      const tocTitle = (links.find(link => !link.fragment && !placeholderTitle(link.title))
        || links.find(link => !placeholderTitle(link.title)))?.title;
      const key = 'epub:' + index, fallback = 'Section ' + (index + 1);
      if (titlesOnly && tocTitle && !genericName.test(tocTitle)) {
        chapters.push({ key, title: tocTitle });
        continue;
      }
      if (item['@_media-type']?.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|svg|avif)$/iu.test(file)) {
        chapters.push({ key, title: tocTitle || fallback, text: '', languages: [], markers: [] });
        continue;
      }
      const doc = parser.parseFromString(await text(file), 'application/xhtml+xml');
      let title = sectionName(doc, book, tocTitle, fallback);
      if (titlesOnly && !genericName.test(title)) { chapters.push({ key, title }); continue; }
      const body = elements(doc, 'body')[0];
      const content = readingText(body);
      const speechBlocks = readingBlocks(content);
      if (genericName.test(title)) {
        // Use the same structural boundary as the preview, never a prefix of prose.
        const line = block => block && content.text.slice(block.from, block.to);
        const size = openingHeadingSize(line(speechBlocks[0]), line(speechBlocks[1]), title);
        if (size) title = content.text.slice(speechBlocks[0].from, speechBlocks[size - 1].to);
      }
      if (titlesOnly) { chapters.push({ key, title }); continue; }
      chapters.push({
        key, title, text: content.text,
        speechBlocks,
        languages: languageSpans(content, book.language, bookLanguages(book)),
        markers: chapterMarkers(doc, body, content, links, title),
      });
    }
    return chapters;
  } finally {
    zip.close();
  }
}

export function textChunks(text, limit) {
  const chunks = [];
  for (let from = 0; from < text.length;) {
    let to = Math.min(text.length, from + limit);
    if (to < text.length) {
      const boundary = text.lastIndexOf(' ', to);
      if (boundary > from) to = boundary;
      // Preserve surrogate pairs in languages with astral characters.
      if (/[\uD800-\uDBFF]/u.test(text[to - 1])) to--;
    }
    chunks.push({ text: text.slice(from, to), from, to });
    from = to;
    while (text[from] === ' ') from++;
  }
  return chunks;
}

export function languageChunks(section, limit, fallback) {
  const languages = Array.isArray(section.languages) ? section.languages : JSON.parse(section.languages || '[]');
  const spans = languages.length ? languages : languageSpans({ text: section.text,
    runs: [{ start: 0, end: section.text.length, node: null }] }, fallback);
  return spans.flatMap((span) => textChunks(section.text.slice(span.from, span.to), limit)
    .map((chunk) => ({ ...chunk, from: chunk.from + span.from, to: chunk.to + span.from, language: span.language })));
}

export function readingSamples(sections, limit = 900, maximum = 5) {
  const available = sections.filter(({ text }) => text.trim());
  const total = available.reduce((sum, section) => sum + section.text.length, 0);
  const count = Math.min(maximum, Math.max(available.length, Math.ceil(total / limit)));
  const passages = [], sampled = new Set(), seen = new Set();
  for (let index = 0; index < count; index++) {
    let offset = count > 1 ? Math.floor(index * Math.max(0, total - 1) / (count - 1)) : 0;
    let sectionIndex = 0;
    while (sectionIndex < available.length - 1 && offset >= available[sectionIndex].text.length) {
      offset -= available[sectionIndex++].text.length;
    }
    const text = available[sectionIndex].text;
    let from = Math.min(offset, Math.max(0, text.length - limit));
    if (from > 0 && !/\s/u.test(text[from - 1])) {
      const nextSpace = text.slice(from, from + 60).search(/\s/u);
      if (nextSpace >= 0) from += nextSpace + 1;
    }
    const passage = text.slice(from, from + limit).trim();
    const key = `${sectionIndex}:${from}`;
    if (!passage || seen.has(key)) continue;
    seen.add(key);
    sampled.add(sectionIndex);
    passages.push(passage);
  }
  return { passages, sampledSections: sampled.size, totalSections: available.length };
}
