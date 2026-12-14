import { cleanText } from './text-cleanup.js';
import { maskMatches } from './exclusion-patterns.js';

// Match whole, short structural blocks, never references inside a sentence.
const numbered = /^(?:chapter|part|book|cap[ií]tulo|cap\.|parte|libro|livro|chapitre|capitolo|kapitel)\s+(?:\d{1,4}|[ivxlcdm]{1,10}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|primero?|primeiro|segundo|tercero?|terceiro|cuarto|quarto|quinto|sexto|s[eé]ptimo|s[eé]timo|octavo|oitavo|noveno|nono|d[eé]cimo)(?=$|[\s.:–—-])/iu;
const chinese = /^第\s*[零〇一二三四五六七八九十百千万两兩\d０-９]+\s*[章回卷篇部]/u;
const standalone = /^(?:prologue|pr[oó]logo|preface|pref[aá]cio|introduction|introducci[oó]n|introdução|epilogue|ep[ií]logo|序章|尾声|尾聲|前言|后记|後記)$/iu;
const counter = /^(?:[1-9]\d{0,2}|[IVXLCDM]{1,9})[.)]?$/u;

export function chapterHeadingCandidates(text, blocks) {
  const candidates = [];
  for (const { from, to, kind } of blocks) {
    if (to - from > 150) continue;
    const title = text.slice(from, to).trim();
    if (!/[\p{L}\p{N}]/u.test(title)) continue;
    if (kind !== 'heading') {
      if (/[。！？!?…]$|\.\s+\p{Lu}.*\.$/u.test(title)) continue;
      if (!numbered.test(title) && !chinese.test(title) && !standalone.test(title) && !counter.test(title)) continue;
      if (/[.]$/u.test(title) && !counter.test(title) && !/^[\p{L}.]+\s+(?:\d+|[IVXLCDM]+)\.$/iu.test(title)) continue;
    }
    candidates.push({ from, to });
  }
  return candidates;
}

// Both the editor preview and generation use original UTF-16 offsets. An
// excluded heading must never introduce a new chapter in the recording.
export function spokenHeadings(candidates, text, masks, cleanup, included) {
  if (!candidates?.length) return [];
  const source = maskMatches(text, masks);
  const headings = [];
  for (const { from, to } of candidates) {
    if (!included(from, to)) continue;
    const title = cleanText(source.slice(from, to), cleanup).replace(/\s+/gu, ' ').trim();
    if (/[\p{L}\p{N}]/u.test(title)) headings.push({ from, to, title });
  }
  return headings;
}
