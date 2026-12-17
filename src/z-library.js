import { getSettings } from './settings.js';

// Only store a public site origin. Account links can contain login tokens.
export function zLibraryOrigin(value) {
  if (typeof value !== 'string' || !/^https:\/\/[^/?#@\\\s]+\/?$/iu.test(value.trim())) return '';
  try {
    const url = new URL(value.trim());
    return url.origin;
  } catch { return ''; }
}

export function zLibraryLink(query = '') {
  const origin = zLibraryOrigin(getSettings().zLibrarySite);
  if (!origin) return null;
  const link = document.createElement('a');
  link.className = 'button secondary small';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = query ? 'Search Z-Library' : 'Open Z-Library';
  link.href = query ? origin + '/s/' + encodeURIComponent(query) : origin;
  link.title = new URL(origin).hostname;
  return link;
}
