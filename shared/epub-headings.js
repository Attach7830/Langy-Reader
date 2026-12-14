import { cleanText } from './text-cleanup.js';
import { maskMatches } from './exclusion-patterns.js';

// Match whole, short structural blocks, never references inside a sentence.
const numbered = /^(?:chapter|part|book|cap[ií]tulo|cap\.|parte|libro|livro|chapitre|capitolo|kapitel)\s+(?:\d{1,4}|[ivxlcdm]{1,10}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|primero?|primeiro|segundo|tercero?|terceiro|cuarto|quarto|quinto|sexto|s[eé]ptimo|s[eé]timo|octavo|oitavo|noveno|nono|d[eé]cimo)(?=$|[\s.:–—-])/iu;
const chinese = /^第\s*[零〇一二三四五六七八九十百千万两兩\d０-９]+\s*[章回卷篇部]/u;
const standalone = /^(?:prologue|pr[oó]logo|preface|pref[aá]cio|introduction|introducci[oó]n|introdução|epilogue|ep[ií]logo|序章|尾声|尾聲|前言|后记|後記)$/iu;
const counter = /^(?:[1-9]\d{0,2}|(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3}))[.)]?$/u;

// Resolve a selection against the actual source, never by searching for the
// title string. A chapter can start by repeating the title verbatim.
export function chapterTitleRange(text, from, to) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to > text.length || to <= from) return null;
  while (from < to && /\s/u.test(text[from])) from++;
  while (to > from && /\s/u.test(text[to - 1])) to--;
  if (to <= from || /[\uDC00-\uDFFF]/u.test(text[from] || '') || /[\uDC00-\uDFFF]/u.test(text[to] || '')) return null;
  // Include a detached number even when the user selected just its subtitle.
  if (from && from <= 24 && /\s/u.test(text[from - 1]) && counter.test(text.slice(0, from).trim())) from = text.search(/\S/u);
  if (to - from > 200) return null;
  const title = text.slice(from, to).trim().replace(/\s+/gu, ' ');
  return title.length <= 200 && /[\p{L}\p{N}]/u.test(title) ? { from, to, title } : null;
}

export function withChapterTitle(headings = [], title) {
  if (!title) return headings;
  return [...headings.filter(h => h.to <= title.from || h.from >= title.to),
    { from: title.from, to: title.to, manual: true }].sort((a, b) => a.from - b.from);
}

// A chosen title may start in one paragraph and end partway through another.
// Keep all speech and word offsets in the book's original coordinate system.
export function headingSpeechBlocks(blocks, headings) {
  const starts = new Set(headings.map(heading => heading.from));
  const title = headings.find(h => h.manual);
  const result = [];
  for (const block of blocks) {
    if (!title || block.to <= title.from || block.from >= title.to) {
      result.push(starts.has(block.from) ? { ...block, kind: 'heading' } : block);
      continue;
    }
    if (block.from < title.from) result.push({ ...block, to: title.from, kind: 'paragraph' });
    if (block.to > title.to) result.push({ ...block, from: title.to, kind: 'paragraph' });
  }
  if (title) {
    result.push({ from: title.from, to: title.to, kind: 'heading' });
    result.sort((a, b) => a.from - b.from);
  }
  return result;
}

export function isChapterHeading(title, allowCounter = true) {
  if (title.length > 150 || /[。！？!?…]$|\.\s+\p{Lu}.*\.$/u.test(title)) return false;
  if (counter.test(title)) return allowCounter;
  const prefix = title.match(numbered);
  if (!prefix && !chinese.test(title) && !standalone.test(title)) return false;
  // A chapter reference followed by a verb or another sentence is prose.
  const tail = prefix ? title.slice(prefix[0].length) : title;
  if (prefix && /^\s+\p{Ll}/u.test(tail) || /[。！？]|[.!?]\s+\p{L}.*\s/u.test(tail.replace(/^\./u,''))) return false;
  return !title.endsWith('.') || /^[\p{L}.]+\s+(?:\d+|[IVXLCDM]+)\.$/iu.test(title);
}

// Conversion software sometimes writes the same placeholder on every page.
// This carries no evidence about where a chapter heading ends.
export const placeholderTitle = name => /^(?:converted\s+e-?book|untitled(?:\s+document)?)$/iu.test(name?.trim() || '');

// Some books put the chapter number and its title in separate paragraphs.
// Group them only at the section opening, using the contents label as evidence.
export function openingHeadingSize(first, second, sectionTitle) {
  if (!first || first.length > 150) return 0;
  const compact = value => (value || '').replace(/\s+/gu, '');
  const label = placeholderTitle(sectionTitle) ? '' : compact(sectionTitle);
  const shortHan = /^[\p{Script=Han}]{1,12}$/u;
  if (second && first.length + second.length < 150 && isChapterHeading(first)
      && (compact(first + second) === label || counter.test(first) && shortHan.test(second)
        && (!label || label === compact(first) || label === compact(second) || /^Section\d+$/iu.test(label)))) return 2;
  if (label === compact(first) && !/[。！？!?…]$/u.test(first)) return 1;
  return /^[1-9]\d{0,2}[.、]?\s+[\p{Script=Han}]{1,12}$/u.test(first) ? 1 : 0;
}

export function chapterHeadingCandidates(text, blocks, sectionTitle) {
  const candidates = [];
  const line = block => block && text.slice(block.from, block.to).trim();
  const opening = openingHeadingSize(line(blocks[0]), line(blocks[1]), sectionTitle);
  if (opening) candidates.push({ from: blocks[0].from, to: blocks[opening - 1].to });
  for (let index = opening; index < blocks.length; index++) {
    const { from, to, kind } = blocks[index];
    if (to - from > 150) continue;
    const title = text.slice(from, to).trim();
    if (!/[\p{L}\p{N}]/u.test(title)) continue;
    if (kind !== 'heading' && !isChapterHeading(title)) continue;
    candidates.push({ from, to });
  }
  return candidates;
}

// A PDF text edition has line breaks instead of XHTML blocks. Keep its
// original offsets for exclusions, audio markers and the PDF page map.
export function ocrHeadingCandidates(text, headings = []) {
  const lines = [];
  const explicit = new Set(headings);
  let paragraph = 0;
  for (const match of text.matchAll(/[^\r\n]+/gu)) {
    const line = match[0].trim();
    if (!line) continue;
    const from = match.index + match[0].indexOf(line);
    if (explicit.size && lines.length && /\n\s*\n/u.test(text.slice(lines.at(-1).to, from))) paragraph++;
    lines.push({ from, to: from + line.length, kind: explicit.has(paragraph) ? 'heading' : 'paragraph' });
  }
  return chapterHeadingCandidates(text, lines);
}

export function ocrHeadingBlocks(text, headings) {
  let start = 0;
  const blocks = [];
  for (const { from, to } of headings) {
    if (from > start) blocks.push({ from: start, to: from, kind: 'paragraph' });
    blocks.push({ from, to, kind: 'heading' });
    start = to;
  }
  if (start < text.length) blocks.push({ from: start, to: text.length, kind: 'paragraph' });
  return blocks;
}

// A single space separates indexed blocks. Use one code unit for a line
// break in the selectable text so exclusions retain their original offsets.
export function markHeadingBreaks(text, headings) {
  let start = 0, result = '';
  for (const { to } of headings || []) {
    if (text[to] !== ' ') continue;
    result += text.slice(start, to) + '\n';
    start = to + 1;
  }
  return result + text.slice(start);
}

// Both the editor preview and generation use original UTF-16 offsets. An
// excluded heading must never introduce a new chapter in the recording.
export function spokenHeadings(candidates, text, masks, cleanup, included) {
  if (!candidates?.length) return [];
  const source = maskMatches(text, masks);
  const headings = [];
  for (const { from, to, manual } of candidates) {
    if (!included(from, to)) continue;
    const title = cleanText(source.slice(from, to), cleanup).replace(/\s+/gu, ' ').trim();
    if (/[\p{L}\p{N}]/u.test(title)) headings.push({ from, to, title, ...(manual && { manual: true }) });
  }
  return headings;
}
