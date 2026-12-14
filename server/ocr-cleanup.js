// A second guard for models that echo scan debris or change just one letter.
// Look for several independent OCR artifacts in an isolated line. A new
// language, an unusual name, a footnote digit or a sentence fragment alone
// says nothing about whether the text is readable.
function damagedLine(line, language) {
  if (!line || line.length > 140 || /[\r\n]/u.test(line)) return false;
  const words = line.split(/\s+/u);
  const broken = words.filter(word => /[\uFFFD\u25A1]/u.test(word)).length;
  if (broken >= 3 && broken * 2 >= words.length) return true;
  if (!/^(?:es|pt)(?:-|$)/iu.test(language) || words.length < 5
      || !/^\p{Ll}[\p{L}\p{M} ]+\p{Ll}\d{1,4}$/u.test(line)) return false;
  // Bleed-through can look like words with a page number stuck on the end.
  // Require both erratic capitalization and a separate malformed word.
  return / \p{Lu}\p{Ll}/u.test(line) && words.some(word =>
    /^[a-z]{3,}[jqv]$/u.test(word) || /^[bcdfghjklmnpqrstvwxyz]{4,}$/u.test(word));
}

export function withoutScanDebris(text, language) {
  const blocks = text.split(/(\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*)/u);
  if (blocks.length < 3) return text;
  for (let i = blocks.length - 1; i >= 0; i -= 2) {
    if (damagedLine(blocks[i].trim(), language)) blocks.splice(i ? i - 1 : 0, 2);
  }
  const kept = blocks.join('');
  return /[\p{L}\p{N}]/u.test(kept) ? kept : text;
}

// Context is read-only. An overlap here would duplicate the neighboring
// page in both the EPUB and the narration.
export function copiesOCRContext(input, output, before, after) {
  const plain = value => value.trim().replace(/\s+/gu, ' ');
  const original = plain(input), changed = plain(output);
  return [plain(before).slice(-24), plain(after).slice(0, 24)].some(edge =>
    edge.length >= 12 && !original.includes(edge) && changed.includes(edge));
}
