import { accountSession } from './auth.js';

export function setEpubDownload(link, book, offline) {
  const original = book?.format === 'epub';
  link.hidden = Boolean(offline || (!original && !book?.epubRevision));
  if (link.hidden) {
    link.removeAttribute('href');
    return;
  }
  const account = accountSession()?.user?.id;
  link.href = '/api/books/' + encodeURIComponent(book.id) + '/download.epub' + (account ? '?account=' + encodeURIComponent(account) : '');
  link.download = '';
  const label = original ? 'Download EPUB' : 'Download simplified EPUB';
  if (link.classList.contains('icon-button')) link.setAttribute('aria-label', label);
  else (link.querySelector('span') || link).textContent = label;
}
