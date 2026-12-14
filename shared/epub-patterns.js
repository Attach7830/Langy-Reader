import { patternMatcher, withoutMatches } from './exclusion-patterns.js';
import { readingBlock, readingText } from './reading-text.js';

// Only explicit pattern rules affect the printed edition. Passage cuts,
// speech cleanup and the option to silence URLs are separate audio settings.
export function epubPatternMatcher(options) {
  if (!options?.patterns?.length) return () => null;
  const match = patternMatcher(options.patterns);
  const selected = options.sectionKeys && new Set(options.sectionKeys);
  return key => !selected || selected.has(key) ? match : null;
}

// Match the same normalized text as the editor, even when an inline link or
// emphasis splits a reference. Edit text nodes only, keeping IDs and markup.
export function removeEpubMatches(body, match) {
  if (!match) return false;
  const nodes = [];
  const { text, runs } = readingText(body, node => nodes.push(node));
  const matches = match(text);
  if (!matches.length) return false;
  let runIndex = 0, nodeIndex = 0, offset = 0, prefix = '';
  function position(index, end) {
    while (runs[runIndex].end <= index) runIndex++;
    const run = runs[runIndex];
    return { node: run.node, offset: run.offset + index - run.start + Number(end) };
  }
  function advance(target, keep) {
    while (nodeIndex < nodes.length && nodes[nodeIndex] !== target?.node) {
      const node = nodes[nodeIndex++];
      const value = prefix + (keep ? node.data.slice(offset) : '');
      if (value !== node.data) node.textContent = value;
      prefix = ''; offset = 0;
    }
    if (!target) return;
    if (keep) prefix += target.node.data.slice(offset, target.offset);
    offset = target.offset;
  }
  for (let i = 0; i < matches.length; i++) {
    let [from, to] = matches[i];
    // Consume adjacent matches and their shared space just once.
    while (matches[i + 1] && matches[i + 1][0] <= to + Number(text[to] === ' ')) to = matches[++i][1];
    const left = from - Number(text[from - 1] === ' ');
    const right = to + Number(text[to] === ' ');
    const before = left ? position(left - 1, true) : { node: nodes[0], offset: 0 };
    const after = right < text.length ? position(right, false) : null;
    advance(before, true);
    if (left && after && !/^[.,!?;:，。！？、]/u.test(text[right]) &&
        (before.node === after.node || readingBlock(before.node) === readingBlock(after.node))) {
      const joinHan = left === from && right === to &&
        /\p{Script=Han}$/u.test(text.slice(Math.max(0, left - 2), left)) && /^\p{Script=Han}/u.test(text.slice(right, right + 2));
      if (!joinHan) prefix += ' ';
    }
    advance(after, false);
  }
  advance(null, true);
  return true;
}

// Preserve the PDF page map and explicit headings when a pattern removes
// an entire paragraph. Always work on a copy of the reviewed transcript.
export function filterEpubPages(pages, options) {
  if (!options?.patterns?.length) return pages;
  const forSection = epubPatternMatcher(options);
  return pages.flatMap(page => {
    const match = forSection('pdf:' + page.number);
    const ranges = match?.(page.text);
    if (!ranges?.length) return [page];
    // Match the whole page once so paired brackets can span paragraphs.
    const headings = [], parts = [];
    let cursor = 0, next = 0;
    for (const [index, paragraph] of page.text.split(/\r?\n\s*\r?\n/u).entries()) {
      const start = page.text.indexOf(paragraph, cursor);
      cursor = start + paragraph.length;
      const cuts = [];
      while (next < ranges.length && ranges[next][0] < cursor) {
        const [from, to] = ranges[next++];
        cuts.push([from - start, to - start]);
      }
      const cleaned = withoutMatches(paragraph, cuts);
      if (!cleaned) continue;
      if (page.headings?.includes(index)) headings.push(parts.length);
      parts.push(cleaned);
    }
    return parts.length ? [{ ...page, text: parts.join('\n\n'), ...(page.headings && { headings }) }] : [];
  });
}
