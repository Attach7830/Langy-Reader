import { epubPatternMatcher } from '../shared/epub-patterns.js';
import { maskMatches } from '../shared/exclusion-patterns.js';

export const layoutChar = /[\s\u00ad\u200b\u2060]/u;

// Keep source offsets stable even when the EPUB renderer has removed
// references or inserted spaces. Never rewrite the cached chapter.
export function displayedSource(text, track, key, patterns) {
  if (!text || text === track.text || !key.startsWith('epub:')) return text;
  const match = epubPatternMatcher(patterns)(key);
  return match ? maskMatches(text, match(text)) : text;
}

// Timings and translations use UTF-16 positions. Browser word segmentation
// can differ, so verify characters in order instead of searching for a word.
export function alignReadingText(track, source) {
  if (!track.words || typeof track.text !== 'string' || !source) return null;
  if (track.text === source) return {
    sourceAt: i => i,
    span: (from, to) => ({ from, to }),
  };
  const positions = new Int32Array(source.length).fill(-1);
  const starts = new Map();
  let from = 0, word = 0;
  for (let i = 0; i < track.text.length; i++) {
    if (layoutChar.test(track.text[i])) continue;
    while (layoutChar.test(source[from])) from++;
    if (source[from] !== track.text[i]) return null;
    if (track.words[word]?.from === i) {
      starts.set(i, from);
      word++;
    }
    positions[from++] = i;
  }
  while (layoutChar.test(source[from])) from++;
  if (from !== source.length) return null;
  return {
    sourceAt: i => starts.get(i),
    span(start, end) {
      while (start < end && positions[start] === -1) start++;
      while (end > start && positions[end - 1] === -1) end--;
      if (start < end) return { from: positions[start], to: positions[end - 1] + 1 };
    },
  };
}

export function matchTimings(track, unit, patterns) {
  const timings = unit.audio.timings || [];
  if (!timings.length) return new Map();
  const source = displayedSource(unit.text, track, unit.key, patterns);
  const alignment = alignReadingText(track, source);
  if (!alignment || !track.rangeForOffsets) return track.match(timings);
  const mapped = new Map();
  let fallback;
  for (const [index, stamp] of timings.entries()) {
    const { from, to } = stamp;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > source.length) {
      fallback ??= track.match(timings);
      if (fallback.has(index)) mapped.set(index, fallback.get(index));
      continue;
    }
    const span = alignment.span(from, to);
    if (span) mapped.set(index, span);
  }
  return mapped;
}
