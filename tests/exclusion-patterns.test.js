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

test('clean previews join Han text across notes while retaining printed spaces and heading breaks', () => {
  const text = '2 车老师\n\n第二天[33]，来了一个小学[34]老师。甲[2][3]乙 甲 [4]乙';
  const ranges = patternMatcher(['[number]'])(text);
  assert.equal(withoutMatches(text, ranges), '2 车老师\n\n第二天，来了一个小学老师。甲乙 甲 乙');
  assert.equal(maskMatches(text, ranges).length, text.length);
});

test('patterns are bounded, deduplicated and cleared without changing unfiltered text', () => {
  assert.deepEqual(normalizePatterns([' [number] ', '', '[number]']), ['[number]']);
  for (const input of [null, ['x'.repeat(101)], ['a\nb'], [123], Array(21).fill('x')]) assert.equal(normalizePatterns(input), null);
  assert.equal(withoutMatches('  12 [12]  ', []), '  12 [12]  ');
});

test('all eight combinations of numeric references and ordinary numbers work independently', () => {
  const rules = ['(number)', '[number]', 'outside(number)'];
  const source = 'One (12) two [12] three 12.';
  for (let flags = 0; flags < 8; flags++) {
    const match = patternMatcher(rules.filter((_, i) => flags & (1 << i)));
    const expected = ['One', !(flags & 1) && '(12)', 'two', !(flags & 2) && '[12]', 'three', !(flags & 4) && '12'].filter(Boolean).join(' ') + '.';
    assert.equal(withoutMatches(source, match(source)), expected);
  }
});

test('outside numbers respect nested citations, OCR spacing, Unicode and overlapping formulas', () => {
  const source = 'Page 12 of 35 (see [4] and 8) [2–3] 【５】 （ ６ ） ［ ٤ ］ 14.5 and 20,000.';
  const onlyOutside = patternMatcher(['outside(number)']);
  assert.deepEqual(onlyOutside(source).map(([a,b]) => source.slice(a,b)), ['12','35','14.5','20,000']);
  const mixed = patternMatcher(['outside(number)', 'Page number of number', '[number]', '(number)', '[number–number]']);
  assert.equal(withoutMatches(source, mixed(source)), '(see and 8) and.');
  assert.equal(withoutMatches('[orphan 12 (3) and 4', onlyOutside('[orphan 12 (3) and 4')), '[orphan (3) and');
  assert.deepEqual(patternMatcher(['outside(number)'])('Read ٢ 【4】 and （5）.'), [[5,6]]);
});
