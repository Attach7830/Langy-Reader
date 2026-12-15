// The text layer of a scan may flatten line endings to spaces. Only target
// an attached hyphen followed by whitespace, never a regular in-word hyphen,
// a spaced dash, a numeric range, or a paragraph break.
const split = /(?<![\p{L}\p{N}-])(\p{L}[\p{Ll}\p{M}]{1,39})[-\u2010](?:[\p{Zs}\t]+|[\p{Zs}\t]*\r?\n[\p{Zs}\t]*)(?=(\p{Ll}[\p{Ll}\p{M}]{1,39})(?![\p{L}\p{N}]))/gu;

export function repairSplitWords(text, language, lookup) {
  const spanishOrPortuguese = /^(?:es|pt)(?:-|$)/iu.test(language);
  const known = word => language && lookup?.({ language, word })?.senses?.length;
  return text
    .replace(/(?<=\p{L})\u00ad[\p{Zs}\t]*(?:\r?\n[\p{Zs}\t]*)?(?=\p{Ll})/gu, '')
    .replace(split, (prefix, left, right) => {
      if (/^(?:and|or|und|oder|ou|et|ni)$/u.test(right)) return prefix;
      const compound = left + '-' + right;
      if (known(compound) || text.includes(compound)) return left + '-';
      if (known(left + right)) return left;
      // Dictionaries miss inflected words. In Spanish and Portuguese a
      // syllable on each side is a useful fallback for review suggestions.
      // Keep the hyphen in paired adjectives and coordinated prefixes.
      if (spanishOrPortuguese && /[aeiouáéíóúüãõâêôà]/iu.test(left) && /[aeiouáéíóúüãõâêôà]/iu.test(right)) {
        if (/(?:[íáéóú].{1,3}[oa]|franco|hispano|anglo|luso)$/iu.test(left) && right.length > 3) return left + '-';
        return left;
      }
      return prefix;
    });
}

// A blank line can split a noun phrase, especially inside a scanned spread.
const articles = {
  es: /\S\s+(?:el|la|los|las|un|una|unos|unas|del|al)$/iu,
  pt: /\S\s+(?:o|a|os|as|um|uma|uns|umas|do|da|dos|das|no|na|nos|nas|ao|aos)$/iu,
  en: /\S\s+(?:the|a|an)$/iu,
};

export function isOcrContinuation(left, right, language) {
  const code = language?.split('-')[0];
  return Object.hasOwn(articles, code) && articles[code].test(left.trimEnd()) && /^\p{Ll}/u.test(right.trimStart());
}

// Keep UTF-16 offsets stable for the saved pairs, even for CRLF or a run
// of empty lines. Intl.Segmenter otherwise ends a sentence at each newline.
export function ocrSentenceText(text, language, headings = []) {
  if (/^(?:zh|cmn)(?:-|$)/iu.test(language)) {
    // A scan can split a line of dialogue anywhere, including between
    // a demonstrative and its classifier. Don't bridge titles or stops.
    let paragraph = 0, start = 0, inQuote = false;
    return text.replace(/\r?\n(?:[ \t]*\r?\n)*/gu, (gap, at) => {
      const before = paragraph;
      const blankLine = gap.indexOf('\n') !== gap.lastIndexOf('\n');
      if (blankLine) paragraph++;
      const left = text.slice(start, at).trimEnd();
      start = at + gap.length;
      const right = text.slice(start).trimStart();
      for (const char of left) {
        if (/[“「『]/u.test(char)) inQuote = true;
        if (/[”」』]/u.test(char)) inQuote = false;
      }
      if (!headings.includes(before) && !headings.includes(paragraph)
        && (!blankLine || inQuote) && /[\p{Script=Han}，、“「『]$/u.test(left)
        && /^\p{Script=Han}/u.test(right)) return ' '.repeat(gap.length);
      inQuote = false;
      return gap;
    });
  }
  const parts = text.split(/(\r?\n\s*\r?\n)/u);
  for (let i = 1; i < parts.length; i += 2) {
    const index = (i - 1) / 2;
    if (!headings.includes(index) && !headings.includes(index + 1) && isOcrContinuation(parts[i-1], parts[i+1], language))
      parts[i] = ' '.repeat(parts[i].length);
  }
  return parts.join('');
}
