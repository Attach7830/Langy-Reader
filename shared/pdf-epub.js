import JSZip from 'jszip';
import { isOcrContinuation, repairSplitWords } from './ocr-words.js';
import { isChapterHeading, ocrHeadingBlocks, ocrHeadingCandidates, withChapterTitle } from './epub-headings.js';

const xmlCharacters = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = (value) => String(value ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/[&<>"']/gu, (character) => xmlCharacters[character]);
const documentHeader = '<?xml version="1.0" encoding="UTF-8"?>';

const paragraphs = text => text.trim().split(/\r?\n\s*\r?\n/u);

// Each EPUB spine item starts a new screen. Keep an unfinished paragraph
// in the same item, but never bridge a gap in the selected PDF pages.
function continues(previous, next) {
  if (next.number !== previous.number + 1 || next.headings?.includes(0)) return false;
  const last = paragraphs(previous.text);
  if (previous.headings?.includes(last.length - 1)) return false;
  return /[\p{L}\p{N}][,;\u00ad\u2010-]?$/u.test(last.at(-1)) && /^\p{Ll}/u.test(next.text.trimStart());
}

// Format a copy for the EPUB only. A saved scan may have a single newline
// after a heading, or already carry explicit heading paragraphs from reflow.
function spacePage(page, manual) {
  if (page.titleFormatted) return page;
  const candidates = withChapterTitle(ocrHeadingCandidates(page.text, page.headings), manual);
  if (!candidates.length) return page;
  const parts = [], headings = [];
  for (const { from, to, kind } of ocrHeadingBlocks(page.text, candidates)) {
    const chunk = page.text.slice(from, to).trim();
    if (!chunk) continue;
    if (kind === 'heading') { headings.push(parts.length); parts.push(manual && from === manual.from ? manual.title : chunk); }
    else parts.push(...paragraphs(chunk));
  }
  return { ...page, text: parts.join('\n\n'), headings, ...(manual && { title: manual.title, titleFormatted: true }) };
}

// Resolve the title first. A pattern can remove characters before the split.
export function applyPageTitles(pages, chapterTitles) {
  if (!chapterTitles) return pages;
  return pages.map(page => {
    const title = chapterTitles['pdf:' + page.number];
    return title ? spacePage(page, title) : page;
  });
}

export function pdfSections(pages, spaceHeadings = false) {
  const groups = [];
  for (const source of pages) {
    const page = spaceHeadings ? spacePage(source) : source;
    const group = groups.at(-1);
    if (group && continues(group.at(-1), page)) group.push(page);
    else groups.push([page]);
  }
  return groups;
}

function pageContent(page, next, book, chapterHeadings, grouped) {
  const { number, title, text, headings = [] } = page;
  const label = xml(title || `Page ${number}`);
  const heading = chapterHeadings ? `<h1 dir="auto">${label}</h1>` : '';
  const firstLine = text.split('\n', 1)[0];
  let body = chapterHeadings && firstLine.trim() === title ? text.slice(firstLine.length) : text;
  let separator = next ? ' ' : '';
  if (next) {
    const left = body.trimEnd().match(/(\p{L}+)[-\u00ad\u2010]$/u);
    const right = next.text.trimStart().match(/^\p{Ll}+/u)?.[0];
    if (left && right && !/^(?:y|o|e|ni|and|or|ou|et|und|oder)$/u.test(right)) {
      const boundary = left[0] + '\n' + right;
      if (repairSplitWords(boundary, book.language) === left[1] + right) body = body.trimEnd().slice(0, -1);
      separator = '';
    }
  }
  // Uploaded images can be edited or grouped into a chapter after scanning.
  // Preserve the generated chapter title and format only the scanned lines.
  const detect = chapterHeadings && book.chapterBreaks;
  if (detect) body = body.split(/\r?\n/u).map(line => isChapterHeading(line.trim(), false) ? '\n' + line.trim() + '\n' : line).join('\n');
  const blocks = paragraphs(body).map((part, index) => {
    const tag = headings.includes(index) || (detect && isChapterHeading(part, false)) ? 'h2' : 'p';
    return { tag, part };
  });
  let continuing = false;
  const content = blocks.map(({ tag, part }, index) => {
    const nextBlock = blocks[index + 1];
    // Preserve both nodes for reader locations and only change their layout.
    const join = (book.format === 'pdf' || chapterHeadings) && tag === 'p' && nextBlock?.tag === 'p'
      && isOcrContinuation(part, nextBlock.part, book.language);
    const style = join || continuing ? ' style="display:inline;margin:0"' : '';
    continuing = join;
    return '<' + tag + ' dir="auto"' + style + '>' + xml(part) + '</' + tag + '>' + (join ? ' ' : '');
  }).join('');
  if (!grouped) return heading + content;
  return `<div id="page-${xml(number)}" data-pdf-page="${xml(number)}">${heading}${content}</div>${separator}`;
}

export async function pdfEpub(book, { pages, chapterHeadings = false, spaceHeadings = false }, groups = !chapterHeadings && book.format === 'pdf' ? pdfSections(pages, spaceHeadings) : pages.map(page => [page])) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', documentHeader + '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const language = xml(book.language || 'und'), title = xml(book.title), creator = xml(book.author);
  const modified = new Date(Number(book.updatedAt) || 0).toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const toc = [], manifest = [], spine = [];
  const spacing = book.sectionHeadings || book.chapterBreaks || spaceHeadings
    ? '<style type="text/css">h2 { font-size: 1.15em; margin: 1.4em 0 1em; break-after: avoid; page-break-after: avoid; } p + p { margin-top: 1em; }</style>'
    : book.separateRunningHeaders ? '<style type="text/css">p + p { margin-top: 1em; }</style>' : '';
  // The reader serializes XHTML into an HTML iframe. Use plain selectors
  // here because XML entity escapes are literal inside HTML style elements.
  const flow = '<style type="text/css">div[data-pdf-page] { display: inline; } div + div p:first-child, div:not(:last-child) p:last-child { display: inline; margin: 0; }</style>';
  for (const group of groups) {
    const first = group[0], id = `page-${first.number}`, file = id + '.xhtml', label = xml(first.title || `Page ${first.number}`);
    const content = group.map((page, i) => pageContent(page, group[i + 1], book, chapterHeadings, group.length > 1)).join('');
    zip.file('EPUB/' + file, documentHeader + `<html xmlns="http://www.w3.org/1999/xhtml" lang="${language}" xml:lang="${language}"><head><title>${label}</title>${spacing}${group.length > 1 ? flow : ''}</head><body>${content}</body></html>`);
    manifest.push(`<item id="${id}" href="${file}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${id}"/>`);
    for (const page of group) {
      const href = page === first ? file : file + '#page-' + page.number;
      toc.push(`<li><a href="${href}">${xml(page.title || `Page ${page.number}`)}</a></li>`);
    }
  }
  zip.file('EPUB/nav.xhtml', documentHeader + `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${language}"><head><title>${title}</title></head><body><nav epub:type="toc" id="toc"><h1>${title}</h1><ol>${toc.join('')}</ol></nav></body></html>`);
  zip.file('EPUB/book.opf', documentHeader + `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:langy:pdf:${xml(book.id)}</dc:identifier><dc:title>${title}</dc:title><dc:language>${language}</dc:language>${creator ? `<dc:creator>${creator}</dc:creator>` : ''}<meta property="dcterms:modified">${modified}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`);
  return zip.generateAsync({ type: 'arraybuffer', mimeType: 'application/epub+zip' });
}
