import { maskMatches } from '../shared/exclusion-patterns.js';
import { cleanupPatterns } from '../shared/text-cleanup.js';
import { languageChunks } from './book-text.js';

const hasWords = /[\p{L}\p{N}]/u;

// Attach punctuation between spoken spans to the adjacent voice.
export function spokenLanguageSpans(text, languages, { from: first, to: last }, clean = (value) => value) {
  const spans = [];
  for (const span of languages) {
    const from = Math.max(span.from, first), to = Math.min(span.to, last);
    if (to <= from || !hasWords.test(clean(text.slice(from, to)))) continue;
    const previous = spans.at(-1);
    if (previous?.language === span.language) previous.to = to;
    else {
      if (previous) previous.to = from;
      spans.push({ from: previous ? from : first, to, language: span.language });
    }
  }
  if (spans.length) spans.at(-1).to = last;
  return spans;
}

function preceding(runs, offset, field) {
  let left = 0, right = runs.length;
  while (left < right) {
    const middle = (left + right) >> 1;
    if (runs[middle][field] <= offset) left = middle + 1; else right = middle;
  }
  return runs[left - 1];
}

function compact(source, pattern) {
  const runs = [], parts = [];
  let from = 0, offset = 0;
  const keep = (to) => {
    if (to <= from) return;
    runs.push({ from, to, offset });
    parts.push(source.slice(from, to));
    offset += to - from;
  };
  for (const match of source.matchAll(pattern)) {
    keep(match.index);
    from = match.index + match[0].length;
  }
  keep(source.length);
  return {
    text: parts.join(''),
    selectedOffset(original) {
      const run = preceding(runs, original, 'from');
      return run ? run.offset + Math.min(original, run.to) - run.from : 0;
    },
    sourceOffset(selected, end) {
      // A token ending at a cut maps to the character before the cut.
      const run = preceding(runs, selected - Number(end), 'offset');
      return run ? run.from + selected - run.offset : 0;
    },
  };
}

export function* selectedTextParts(section, fallback, { ranges = null, cleanup = [], masks } = {}) {
  if (masks?.length) section = { ...section, text: maskMatches(section.text, masks) };
  if (!ranges && !cleanup.length) { yield section; return; }
  const pattern = cleanup.length && new RegExp(cleanup.map((kind) => cleanupPatterns[kind].source).join('|'), 'gu');
  const original = languageChunks(section, Math.max(1, section.text.length), fallback);
  for (const [from, to] of ranges || [[0, section.text.length]]) {
    const source = section.text.slice(from, to);
    const projection = pattern ? compact(source, pattern) : null;
    const text = projection?.text ?? source;
    if (!hasWords.test(text)) continue;
    const offset = (value) => projection?.selectedOffset(value - from) ?? value - from;
    const languages = original.filter((span) => span.from < to && span.to > from)
      .map((span) => ({ from: offset(Math.max(span.from, from)), to: offset(Math.min(span.to, to)), language: span.language }));
    yield {
      text,
      languages: pattern ? spokenLanguageSpans(text, languages, { from: 0, to: text.length }) : languages,
      sourceOffset: (value, end = false) => from + (projection?.sourceOffset(value, end) ?? value),
    };
  }
}
