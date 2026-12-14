import { pdfEpub, pdfSections } from '../shared/pdf-epub.js';
export { pdfEpub };

// A rendered section can contain several PDF pages. Keep page-local text
// offsets for search, vocabulary, audio and switching back to the scan.
export async function pdfEdition(book, edition) {
  const groups = pdfSections(edition.pages, edition.spaceHeadings);
  const archive = await pdfEpub(book, edition, groups);
  const sections = groups.map(group => group.map(page => page.number));
  const pages = sections.flat();
  const indices = new Map();
  sections.forEach((group, i) => group.forEach(page => indices.set(page, i)));
  const pdfSource = {
    total: edition.total, pages, sections,
    contents: edition.pages.map(({ number, title }) => ({ target: number, label: title || `Page ${number}` })),
    locate(page) {
      const number = indices.has(page) ? page : pages.find(n => n >= page) ?? pages.at(-1);
      return { number, index: indices.get(number) };
    },
    pageAt(node, index) {
      const element = node?.nodeType === 1 ? node : node?.parentElement;
      return Number(element?.closest('[data-pdf-page]')?.getAttribute('data-pdf-page')) || sections[index]?.[0];
    },
    root(body, page) {
      return body.querySelector(`[data-pdf-page="${page}"]`) || body;
    },
  };
  return { archive, pdfSource };
}
