import { $ } from './ui.js';
import { normalizePatterns, patternMatcher, withoutMatches } from '../shared/exclusion-patterns.js';

export function exclusionPatterns(form, changed) {
  const host = $('.exclusion-patterns', form);
  host.replaceChildren(document.importNode($('#exclusion-pattern-tools').content, true));
  const field = $('textarea', host), count = $('.pattern-count', host), error = $('.form-error', host);
  const presets = host.querySelectorAll('button');
  let patterns = [], match = patternMatcher([]);
  function read() {
    const values = normalizePatterns(field.value.split('\n').filter((line) => line.trim()));
    error.hidden = Boolean(values);
    patterns = values || [];
    match = patternMatcher(patterns);
    for (const button of presets) button.setAttribute('aria-pressed', String(patterns.includes(button.textContent)));
  }
  field.addEventListener('input', () => { read(); changed(); });
  for (const button of presets) button.addEventListener('click', () => {
    const choice = button.textContent;
    field.value = (patterns.includes(choice) ? patterns.filter((value) => value !== choice) : [...patterns, choice]).join('\n');
    read(); changed();
  });
  return {
    set(values = []) { field.value = values.join('\n'); read(); count.hidden = true; },
    enable(ready) {
      field.disabled = !ready;
      for (const button of presets) button.disabled = !ready || !error.hidden;
    },
    matches(text) { return match(text); },
    get valid() { return error.hidden; },
    get values() { return patterns; },
    preview(text) {
      const matches = match(text);
      count.hidden = !patterns.length;
      $('span', count).textContent = String(matches.length);
      return withoutMatches(text, matches);
    },
  };
}
