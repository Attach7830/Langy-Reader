// Treat punctuation as literal text. Only the word "number" is a placeholder.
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
    return (i && /^[\])}】）］]/u.test(part) ? '[ \\t]*' : '') + literal
      + (i < parts.length - 1 && /[\[({【（［]$/u.test(part) ? '[ \\t]*' : '');
  }).join(digitRun);
  return source;
}

export function patternMatcher(patterns) {
  if (!patterns?.length) return () => [];
  const regex = new RegExp(patterns.map(expression).join('|'), 'gu');
  return (text) => Array.from(text.matchAll(regex), (match) => [match.index, match.index + match[0].length]);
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
  return maskMatches(text, matches).replace(/[ \t]+/gu, ' ').replace(/ +(?=[.,!?;:，。！？、])/gu, '').trim();
}
