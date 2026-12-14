import { exportEpub } from '../shared/epub-export.js';
import { filterEpubPages } from '../shared/epub-patterns.js';
import { pdfEpub, applyPageTitles } from '../shared/pdf-epub.js';
import { accountHeaders } from './auth.js';
import { removeBookLinks } from './book-links.js';
import { spaceChapterHeadings } from './epub-outline.js';

export function formatEpub(bytes, options, signal) {
  return exportEpub(bytes, options, {
    parser: new DOMParser(), serializer: new XMLSerializer(), signal,
    format(body, spacing, title) {
      const links = options.removeLinks && removeBookLinks(body);
      const headings = spacing && spaceChapterHeadings(body, title);
      return links || headings;
    },
  });
}

export async function downloadFormattedEpub(book, options, signal) {
  const pdf = book.format === 'pdf';
  const response = await fetch('/api/books/'+encodeURIComponent(book.id)+(pdf ? '/epub-text?edit=1' : '/file'),{ signal, headers:accountHeaders() });
  if (!response.ok) throw new Error('Could not load the original EPUB.');
  // PDF pages are already plain text. Build directly from the saved edition
  // so unsaved spacing choices also work without fetching the original PDF.
  let bytes;
  if (pdf) {
    const edition = await response.json();
    const pages = filterEpubPages(applyPageTitles(edition.pages, options.chapterTitles), options.epubPatterns);
    if (!pages.length) throw new Error('Keep some readable text for audio and analysis.');
    bytes = await pdfEpub(book, { pages, spaceHeadings: options.spaceHeadings });
  } else bytes = await formatEpub(await response.arrayBuffer(),options,signal);
  signal.throwIfAborted();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes],{type:'application/epub+zip'}));
  link.download = (book.title || 'Langy').replace(/[\\/:*?"<>|]/gu, '-') + ' - Langy.epub';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),60000);
}
