import { compareVocabularyDensity } from './vocabulary-ranking.js';
import { compareSeries } from './book-series.js';

const alphabetical = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' });

export function compareLibraryBooks(a, b, sort = 'recent') {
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
