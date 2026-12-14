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
