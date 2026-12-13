import { isPdfTextBookmark, selectionLabel } from '../shared/bookmark-targets.js';

export function bookmarkFilename(title) {
  // Leave room for the suffix even on filesystems with a 255-byte component limit.
  const clean = title.toWellFormed().replace(/[\p{Cc}\p{Bidi_Control}<>:"/\\|?*]/gu, ' ').replace(/\s+/gu, ' ').trim();
  const name = [...clean].slice(0, 57).join('').replace(/^[. ]+|[. ]+$/gu, '');
  return 'Langy - ' + (name || 'Book') + ' - Bookmarks.txt';
}

function location(target) {
  if (isPdfTextBookmark(target)) return 'Page ' + target.key.slice(4) + ' · text offset ' + target.from;
  if (typeof target === 'number') return 'Page ' + target;
  return 'EPUB location: ' + target;
}

// Keep the same order as the reader's bookmark list. An edited label and the
// original passage can both be useful, but a truncated preview is redundant.
export function bookmarkText(book, entries) {
  const lines = [book.title];
  if (book.author) lines.push(book.author);
  lines.push('Bookmarks: ' + entries.length);
  for (const [index, entry] of entries.entries()) {
    const { label, excerpt, note, target, created } = entry;
    lines.push('', '--- ' + (index + 1) + ' ---', location(target), 'Saved: ' + new Date(created).toISOString());
    if (!excerpt || label !== selectionLabel(excerpt)) lines.push('Label: ' + label);
    if (excerpt) lines.push('', 'Passage:', excerpt);
    if (note) lines.push('', 'Note:', note);
  }
  return lines.join('\n') + '\n';
}
