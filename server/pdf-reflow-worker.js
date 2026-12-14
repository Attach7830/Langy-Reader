import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pageLines, formatPages } from './pdf-reflow.js';

async function extract(path, options) {
  const base = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url));
  // Image OCR already has the searchable PDF in memory.
  const task = getDocument({ data: path instanceof Uint8Array ? path : new Uint8Array(await readFile(path)), isEvalSupported: false,
    standardFontDataUrl: base + 'standard_fonts/', cMapUrl: base + 'cmaps/', cMapPacked: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (!pdf.numPages || pdf.numPages > 2000) return { error: 'Choose a PDF with 1 to 2,000 pages.' };
    if (options.layout?.single?.some(n => n > pdf.numPages)) return { error: 'A single-page exception is outside the PDF.' };
    if (options.turns && options.turns.length !== pdf.numPages) return { error: 'The rotations do not match this PDF.' };
    const pages = [];
    let characters = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const rotation = (page.rotate + Number(options.turns?.[number - 1] || 0) * 90) % 360;
      const view = page.getViewport({ scale: 1, rotation });
      const { items } = await page.getTextContent();
      const runs = [];
      for (const item of items) {
        const text = item.str?.trim();
        if (!text) {
          if (item.str && runs.length) runs.at(-1).spaceAfter = true;
          continue;
        }
        characters += text.length;
        if (characters > 16_000_000) return { error: 'This PDF has too much text. Split the file into smaller books.' };
        const [a, b, , , x, y] = Util.transform(view.transform, item.transform);
        const size = Math.max(1, item.height * view.userUnit);
        const width = item.width * view.userUnit;
        const horizontal = Math.abs(a) >= Math.abs(b);
        runs.push({ text, spaceBefore: item.str.startsWith(' '), spaceAfter: item.hasEOL || item.str.endsWith(' '), x: horizontal && a < 0 ? x - width : x, y, size, width: horizontal ? width : size,
          vertical: !horizontal || item.dir === 'ttb', rtl: item.dir === 'rtl', slope: horizontal && a ? b / a : 0 });
      }
      pages.push(pageLines(runs, view.width, view.height, options.layout, number));
      page.cleanup();
      if (number % 10 === 0 || number === pdf.numPages) parentPort.postMessage({ complete: number, total: pdf.numPages });
    }
    const chapters = formatPages(pages, options);
    if (!chapters.some(page => /[\p{L}\p{N}]/u.test(page.text))) return { error: 'No readable text found. Scan image-only pages with OCR first.' };
    // Keep the existing outline and physical page references, even on spreads.
    const outline = await pdf.getOutline().catch(() => null);
    async function addMarkers(entries) {
      for (const entry of entries || []) {
        try {
          const dest = typeof entry.dest === 'string' ? await pdf.getDestination(entry.dest) : entry.dest;
          if (dest?.[0] != null) {
            const page = Number.isInteger(dest[0]) ? dest[0] : await pdf.getPageIndex(dest[0]);
            const title = entry.title?.trim().slice(0, 150);
            if (title && chapters[page]) chapters[page].markers.push({ title, from: 0 });
          }
        } catch { /* Ignore broken links in an otherwise readable outline. */ }
        await addMarkers(entry.items);
      }
    }
    await addMarkers(outline);
    if (!chapters.some(page => page.markers.length)) for (const page of chapters) page.markers.push({ title: page.title, from: 0 });
    return { chapters };
  } finally { await task.destroy(); }
}

try { parentPort.postMessage(await extract(workerData.path, workerData.options)); }
catch { parentPort.postMessage({ error: 'Unable to read the PDF text layer. Choose a readable, unlocked PDF.' }); }
