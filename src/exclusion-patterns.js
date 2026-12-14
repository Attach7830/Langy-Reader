import { $, element } from './ui.js';
import { normalizePatterns, patternMatcher, withoutMatches, mergeMatches } from '../shared/exclusion-patterns.js';
import { markHeadingBreaks } from '../shared/epub-headings.js';

export function foldCustomPatterns(form) {
  const custom = element('details', 'setting-fold');
  const formulas = $('.exclusion-patterns label.field', form);
  const hint = $('.exclusion-patterns .pattern-hint', form);
  formulas.before(custom);
  custom.append(element('summary', '', 'Custom patterns'), formulas, hint);
  return custom;
}

export function exclusionPatterns(form, changed) {
  const host = $('.exclusion-patterns', form);
  host.replaceChildren(document.importNode($('#exclusion-pattern-tools').content, true));
  const field = $('textarea', host), count = $('.pattern-count', host), error = $('.form-error', host);
  const samples = $('.pattern-samples', host), choices = [...host.querySelectorAll('input')];
  let patterns = [], match = patternMatcher([]);
  function read() {
    const values = normalizePatterns(field.value.split('\n').filter((line) => line.trim()));
    error.hidden = Boolean(values);
    patterns = values || [];
    match = patternMatcher(patterns);
    for (const choice of choices) choice.checked = patterns.some((line) => line.toLowerCase() === choice.value);
  }
  field.addEventListener('input', () => { read(); changed(); });
  for (const choice of choices) choice.addEventListener('change', () => {
    const lines = patterns.filter((line) => line.toLowerCase() !== choice.value);
    if (choice.checked) lines.push(choice.value);
    field.value = lines.join('\n');
    read(); changed();
  });
  return {
    set(values = []) { field.value = values.join('\n'); read(); count.hidden = samples.hidden = true; },
    enable(ready) {
      field.disabled = !ready;
      for (const choice of choices) choice.disabled = !ready || !error.hidden || (!choice.checked && patterns.length >= 20);
    },
    get selective() { return choices.some((choice) => choice.checked); },
    cleanupRanges(text) {
      // PDF symbol cleanup edits the transcript. Keep reference delimiters so
      // the outside-number rule still recognizes the unselected references.
      return this.selective ? patternMatcher([...patterns, '(number)', '[number]'])(text) : match(text);
    },
    get custom() { return patterns.some(line => !choices.some(input => input.value === line.toLowerCase())); },
    get valid() { return error.hidden; },
    get values() { return patterns; },
    preview(text, removeLinks = false, headings, passages = []) {
      const matches = match(text);
      count.hidden = !patterns.length;
      $('span', count).textContent = String(matches.length);
      samples.hidden = !matches.length;
      samples.replaceChildren(...matches.slice(0, 5).map(([from, to]) => {
        const sample = document.createElement('del');
        sample.textContent = text.slice(from, to);
        return sample;
      }));
      const cuts = removeLinks ? patternMatcher(patterns, true)(text) : matches;
      const ranges = passages.length ? mergeMatches(cuts.concat(passages)) : cuts;
      const formatted = headings ? markHeadingBreaks(text, headings) : text;
      const title = headings?.find(heading => heading.manual);
      if (!title) return withoutMatches(formatted, ranges);
      // A selected heading can end between two characters without a space.
      // Cut each part in source coordinates before introducing newlines.
      const piece = (a, b) => withoutMatches(formatted.slice(a, b), ranges.filter(([from, to]) => from < b && to > a)
        .map(([from, to]) => [Math.max(0, from - a), Math.min(b, to) - a])).trim();
      return [piece(0, title.from), piece(title.from, title.to).replace(/\s+/gu, ' '), piece(title.to, text.length)]
        .filter(Boolean).join('\n');
    },
  };
}
