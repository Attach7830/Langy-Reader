import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePatterns, patternMatcher, maskMatches, withoutMatches } from '../shared/exclusion-patterns.js';

test('number patterns retain ordinary numbers and treat delimiters literally', () => {
  const source = 'In 2026, 12 people [12] read [ ３２ ] and [٦] examples (5) [1–3] [ref].';
  const match = patternMatcher(['[number]']);
  assert.deepEqual(match(source).map(([a, b]) => source.slice(a, b)), ['[12]', '[ ３２ ]', '[٦]']);
  assert.equal(withoutMatches(source, match(source)), 'In 2026, 12 people read and examples (5) [1–3] [ref].');
  assert.equal(maskMatches(source, match(source)).indexOf('examples'), source.indexOf('examples'));
  const custom = patternMatcher(['[number–number]', '(number)', '【number】', '.*', 'p. number']);
  const text = 'See [3–10] (5) 【12】 .* p. 123 and keep 42.';
  assert.equal(withoutMatches(text, custom(text)), 'See and keep 42.');
  assert.deepEqual(match('[12.3] [word] [4a] 12 (12) []'), []);
  assert.deepEqual(match('x[4][5]y'), [[1, 4], [4, 7]]);
});

test('patterns are bounded, deduplicated and cleared without changing unfiltered text', () => {
  assert.deepEqual(normalizePatterns([' [number] ', '', '[number]']), ['[number]']);
  for (const input of [null, ['x'.repeat(101)], ['a\nb'], [123], Array(21).fill('x')]) assert.equal(normalizePatterns(input), null);
  assert.equal(withoutMatches('  12 [12]  ', []), '  12 [12]  ');
});
