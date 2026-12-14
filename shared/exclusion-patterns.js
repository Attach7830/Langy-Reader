// Treat punctuation as literal text, with special rules for number references.
// Keep the same small template language in the browser and the reader service.
export function normalizePatterns(patterns) {
  if (!Array.isArray(patterns) || patterns.length > 20 || patterns.some((line) =>
    typeof line !== 'string' || line.length > 100 || /[\r\n]/u.test(line))) return null;
  return [...new Set(patterns.map((line) => line.trim()).filter(Boolean))];
}

function expression(line) {
  const parts = line.split(/\bnumber\b/iu);
  const digitRun = String.raw`(?<!\p{Nd})\p{Nd}+(?!\p{Nd})`;
  // OCR can insert spaces between a reference number and its brackets.
  const source = parts.map((part, i) => {
    const literal = part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    return (i && /^[\])}】）］]/u.test(part) ? String.raw`[\p{Zs}\t]*` : '') + literal
      + (i < parts.length - 1 && /[\[({【（［]$/u.test(part) ? String.raw`[\p{Zs}\t]*` : '');
  }).join(digitRun);
  return source;
}

const pairs = new Map([['(', ')'], ['[', ']'], ['（', '）'], ['［', '］'], ['【', '】']]);
const outside = /^outside\(number\)$/iu;

// Record the number count at every opener. A matching closer discards all
// numbers inside the pair, including lists, nested citations and page ranges.
// An unmatched OCR bracket must not protect the rest of the chapter.
function outsideNumbers(text) {
  const matches = [], stack = [];
  for (const { 0: token, index } of text.matchAll(/[()[\]（）［］【】]|\p{Nd}+(?:[.,]\p{Nd}+)*/gu)) {
    if (pairs.has(token)) stack.push({ close: pairs.get(token), count: matches.length });
    else if (stack.at(-1)?.close === token) matches.length = stack.pop().count;
    else if (/^\p{Nd}/u.test(token)) matches.push([index, index + token.length]);
  }
  return matches;
}

// Work on the complete text before other cleanup can split an address into
// words or numbers. Keep punctuation outside links, including in Chinese.
export function webAddresses(text) {
  const matches = [];
  const url = /(?<![\p{Script=Latin}\p{N}_@])(?:(?:https?|ftps?):\/\/|www\.|mailto:|tel:(?=[+\d])|(?:[a-z0-9-]{1,63}\.){1,8}(?:org|com|net|edu|gov|info|io|es|pt|br|cn)(?=[/:?#\s.,;!?)]|$))[^<>\s"‘’“”«»。，、！？；：（）【】「」]*/giu;
  for (const match of text.matchAll(url)) {
    const value = match[0].replace(/[.,;:!?'…]+$/u, '');
    let from = match.index, to = from + value.length;
    for (const [left, right] of pairs) {
      if (!value.endsWith(right)) continue;
      if (value.split(right).length > value.split(left).length) to--;
    }
    if (pairs.get(text[from - 1]) === text[to] && pairs.has(text[from - 1])) { from--; to++; }
    matches.push([from, to]);
  }
  return matches;
}

export function patternMatcher(patterns, removeLinks = false) {
  if (removeLinks) {
    const match = patternMatcher(patterns);
    return text => mergeMatches([...match(text), ...webAddresses(text)]);
  }
  if (!patterns?.length) return () => [];
  const plain = patterns.some((line) => outside.test(line));
  const rules = patterns.filter((line) => !outside.test(line)).flatMap((line) => {
    if (/^\[number\]$/iu.test(line)) return [line, '［number］', '【number】'];
    if (/^\(number\)$/iu.test(line)) return [line, '（number）'];
    return [line];
  });
  if (!rules.length) return outsideNumbers;
  const regex = new RegExp(rules.map(expression).join('|'), 'gu');
  return (text) => {
    const matches = Array.from(text.matchAll(regex), (match) => [match.index, match.index + match[0].length]);
    if (!plain) return matches;
    // A custom formula like "Page number" can overlap the outside-number rule.
    return mergeMatches(matches.concat(outsideNumbers(text)));
  };
}

export function mergeMatches(matches) {
  const merged = [];
  for (const range of matches.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && range[0] < last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

// EPUB positions are UTF-16 offsets into the original section. Blanking matches
// keeps these offsets stable without creating a new speech request for each cut.
export function maskMatches(text, matches) {
  if (!matches?.length) return text;
  let start = 0;
  const parts = [];
  for (const [from, to] of matches) {
    parts.push(text.slice(start, from), ' '.repeat(to - from));
    start = to;
  }
  return parts.join('') + text.slice(start);
}

export function withoutMatches(text, matches) {
  if (!matches?.length) return text;
  const parts = [];
  let cursor = 0;
  for (let i = 0; i < matches.length; i++) {
    let [from, to] = matches[i];
    while (matches[i + 1]?.[0] === to) to = matches[++i][1];
    parts.push(text.slice(cursor, from));
    // A removed note in 小学[34]老师 must not introduce a word boundary.
    if (!/\p{Script=Han}$/u.test(text.slice(Math.max(0, from - 2), from)) ||
        !/^\p{Script=Han}/u.test(text.slice(to, to + 2))) parts.push(' ');
    cursor = to;
  }
  parts.push(text.slice(cursor));
  return parts.join('').replace(/[ \t]+/gu, ' ').replace(/ +(?=[.,!?;:，。！？、])/gu, '').trim();
}
