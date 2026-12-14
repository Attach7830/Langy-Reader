import { compareVocabularyDensity } from './vocabulary-ranking.js';
import { compareSeries } from './book-series.js';

const alphabetical = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' });

// Counts are already deduplicated per target language by vocabularySummary.
// A surface-form inventory cannot stand in for a distinct lemma count.
export function distinctVocabulary(analysis) {
  if (analysis?.state !== 'ready' || analysis.nativeExcluded) return null;
  const vocabulary = analysis.vocabulary;
  const groups = vocabulary?.byLanguage ?? [vocabulary || {
    count: analysis.lemmaCount, unit: analysis.method === 'word forms' ? 'word forms' : 'lemmas',
  }];
  if (!groups.length || groups.some(item => !['lemmas', 'characters'].includes(item.unit)
    || !Number.isSafeInteger(item.count) || item.count < 0)) return null;
  return groups.reduce((sum, item) => sum + item.count, 0);
}

export function compareLibraryBooks(a, b, sort = 'recent') {
  if (sort === 'distinct') {
    const left = distinctVocabulary(a.learning), right = distinctVocabulary(b.learning);
    if (left !== right) return (left ?? Infinity) - (right ?? Infinity);
  }
  if (sort === 'author' || sort === 'author-desc') {
    const left = a.author?.trim() || '', right = b.author?.trim() || '';
    if (Boolean(left) !== Boolean(right)) return left ? -1 : 1;
    const order = alphabetical.compare(left, right);
    if (order) return sort === 'author' ? order : -order;
    const title = alphabetical.compare(a.title || '', b.title || '');
    if (title) return title;
  }
  if (sort === 'series') { const order = compareSeries(a, b); if (order) return order; }
  const pinned = Number(Boolean(b.starredAt)) - Number(Boolean(a.starredAt));
  if (pinned) return pinned;
  if (['familiar', 'known'].includes(sort)) {
    const demand = compareVocabularyDensity(a.familiarity, b.familiarity, sort === 'known');
    if (demand) return demand;
  }
  return (b.starredAt || b.addedAt) - (a.starredAt || a.addedAt) || a.id.localeCompare(b.id);
}
