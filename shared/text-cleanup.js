export const cleanupPatterns = Object.freeze({
  latin: /(?=\p{Letter})\p{Script=Latin}\p{Mark}*/gu,
  numerals: /\p{Number}\p{Mark}*/gu,
  symbols: /(?![.,!?;:'"¡¿‘’“”«»…。、，！？；：「」『』–—-])[\p{Punctuation}\p{Symbol}]\p{Mark}*/gu,
});

export function cleanText(value, cleanup = []) {
  for (const kind of cleanup) value = value.replace(cleanupPatterns[kind], '');
  return value;
}
