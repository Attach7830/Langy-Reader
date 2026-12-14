import { Worker } from 'node:worker_threads';
import { RequestError } from './books.js';
import { isChapterHeading } from '../shared/epub-headings.js';

const median = (values, fallback = 0) => values.length ? values.sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] : fallback;
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
function joinText(left, right, space = true) {
  if (!left || !right) return left || right;
  return left + (space && !(cjk.test(left.at(-1)) && cjk.test(right[0])) ? ' ' : '') + right;
}

// Use coordinates in the same rotated viewport as the divider preview. Separate
// the sides before grouping lines, even when the text stream interleaves them.
export function pageLines(runs, width, height, layout, number) {
  const split = layout?.divider && !layout.single?.includes(number);
  const cut = split ? width * layout.divider / 100 : width;
  const sides = split ? [[], []] : [[]];
  for (const item of runs) sides[split && item.x + item.width / 2 >= cut ? 1 : 0].push(item);
  const groups = sides.map((items, index) => {
    if (!items.length) return [];
    const size = median(items.map(item => item.size), 10);
    const slope = median(items.map(item => item.slope).filter(s => Math.abs(s) < .15));
    const vertical = items.filter(item => item.vertical).length > items.length / 2;
    if (vertical) {
      // Preserve the embedded reading order of vertical text instead of
      // sorting its characters across columns like an ordinary horizontal page.
      return [{ text: items.reduce((text, item) => joinText(text, item.text), ''), size, y: 0, top: .5, vertical: true }];
    }
    const rows = [];
    for (const item of items) item.baseline = item.y - item.x * slope;
    items.sort((a, b) => a.baseline - b.baseline);
    for (const item of items) {
      let row = rows.at(-1);
      if (!row || item.baseline - row.y > .48 * Math.max(size, item.size)) {
        row = { y: item.baseline, items: [] };
        rows.push(row);
      }
      row.items.push(item);
    }
    const lines = [];
    const left = index ? cut : 0, right = index ? width : cut;
    for (const row of rows) {
      const rtl = row.items.filter(item => item.rtl).length > row.items.length / 2;
      row.items.sort((a, b) => rtl ? b.x - a.x : a.x - b.x);
      let text = '', last, wideGap = false;
      for (const item of row.items) {
        const gap = !last ? 0 : rtl ? last.x - item.x - item.width : item.x - last.x - last.width;
        if (gap > 4 * size) wideGap = true;
        text = joinText(text, item.text, gap > .08 * Math.min(size, item.size) || item.spaceBefore || last?.spaceAfter);
        last = item;
      }
      const top = row.y / height;
      if (layout?.removePageNumbers && (top <= .1 || top >= .9) && /^[-–—·•(\[]?\s*\d{1,5}\s*[-–—·•)\]]?$/u.test(text)) continue;
      const first = rtl ? last : row.items[0], end = rtl ? row.items[0] : last;
      const center = (first.x + end.x + end.width) / 2;
      lines.push({ text, top, wideGap, y: row.y, size: median(row.items.map(item => item.size)),
        centered: Math.abs(center - (left + right) / 2) < .09 * (right - left) && end.x + end.width - first.x < .78 * (right - left) });
    }
    return lines;
  });
  return layout?.rtl ? groups.reverse() : groups;
}

function repeatedLines(pages) {
  const candidates = new Map(), repeated = new Set();
  pages.forEach((sides, page) => {
    for (const lines of sides) for (const line of lines) {
      if (line.top < 0 || line.top > .12 || line.text.length > 120) continue;
      let key = line.text.normalize('NFKC').toLowerCase();
      if (!/^(chapter|cap[ií]tulo|chapitre|kapitel|part|parte|section|unit|unidad|unidade)\s+\d+\b/u.test(key)) {
        key = key.replace(/^\d{1,5}[\s|·–—-]+|[\s|·–—-]+\d{1,5}$/gu, '');
      }
      key = key.replace(/[^\p{L}\p{N}]/gu, '');
      if (!/\p{L}.*\p{L}/u.test(key)) continue;
      if (!candidates.has(key)) candidates.set(key, new Map());
      const bands = candidates.get(key), band = Math.round(line.top * 100);
      if (!bands.has(band)) bands.set(band, { pages: new Set(), lines: [] });
      bands.get(band).pages.add(page);
      bands.get(band).lines.push(line);
    }
  });
  for (const bands of candidates.values()) for (const [band, group] of bands) {
    const scans = new Set();
    for (let i = band - 2; i <= band + 2; i++) for (const page of bands.get(i)?.pages || []) scans.add(page);
    if (scans.size >= 3) for (const line of group.lines) repeated.add(line);
  }
  return repeated;
}

function sectionBlocks(lines) {
  const size = median(lines.map(line => line.size), 10);
  const pitch = median(lines.slice(1).map((line, i) => line.y - lines[i].y)
    .filter(gap => gap >= .75 * size && gap < 1.9 * size), size * 1.22);
  const blocks = [];
  let previous;
  for (const line of lines) {
    const gap = previous ? line.y - previous.y : Infinity;
    const newStyle = previous && Math.max(previous.size, line.size) >= 1.18 * size &&
      Math.max(previous.size, line.size) > 1.23 * Math.min(previous.size, line.size);
    if (gap > 1.43 * pitch || newStyle || line.repeated || previous?.repeated || line.chapter || previous?.chapter) blocks.push([]);
    blocks.at(-1).push(line);
    previous = line;
  }
  return blocks.map((block, index) => {
    const text = block.reduce((s, line) => joinText(s, line.text), '');
    const first = block[0], next = blocks[index + 1]?.[0];
    const large = median(block.map(line => line.size)) >= 1.15 * size;
    const upper = /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
    const numeral = /^(?:[IVXLCDM]{1,8}|\d{1,3})[.)]?$/u.test(text) && first.centered && first.top < .8;
    const isolated = next && next.y - block.at(-1).y > 1.43 * pitch;
    // A gap on both sides can identify a wrapped subheading even in an
    // invisible OCR layer where boldface and the original font are lost.
    const heading = first.chapter || !first.repeated && !first.vertical && block.length <= 3 && text.length <= 180 &&
      !block.some(line => line.wideGap) &&
      (numeral || (/\p{L}/u.test(text) && !/[.,;，。；、…-]$/u.test(text) &&
        (large || upper || (isolated && (first.centered || first.top < .85)))));
    return { text, heading, separate: heading || first.running };
  });
}

export function formatPages(pages, { headerMode, sectionHeadings, chapterBreaks }) {
  const running = sectionHeadings || chapterBreaks || headerMode === 'remove' || headerMode === 'separate' ? repeatedLines(pages) : new Set();
  return pages.map((sides, index) => {
    const parts = [], headings = [];
    const canRemove = headerMode === 'remove' && sides.some(lines => lines.some(line => !running.has(line)));
    for (const side of sides) {
      const lines = side.filter(line => !canRemove || !running.has(line));
      for (const line of lines) {
        line.repeated = running.has(line);
        line.running = line.repeated && headerMode === 'separate';
        // Catch chapter labels before line joining erases their boundaries.
        // Standalone counters near a margin are more likely to be folios.
        line.chapter = chapterBreaks && !line.repeated && !line.vertical && !line.wideGap
          && isChapterHeading(line.text, Boolean(line.centered && line.top > .1 && line.top < .8));
      }
      let paragraph = '';
      const flush = () => { if (paragraph) parts.push(paragraph); paragraph = ''; };
      const blocks = sectionHeadings ? sectionBlocks(lines) : lines.map(line => ({
        text: line.text, heading: line.chapter, separate: line.running || line.chapter,
      }));
      for (const block of blocks) {
        if (block.separate) {
          flush();
          if (block.heading) headings.push(parts.length);
          parts.push(block.text);
        } else paragraph = joinText(paragraph, block.text);
      }
      flush();
    }
    return { key: 'pdf:' + (index + 1), title: 'Page ' + (index + 1), text: parts.join('\n\n'), headings, markers: [] };
  });
}

export function reflowPDF(path, options, signal, progress) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pdf-reflow-worker.js', import.meta.url), { workerData: { path, options } });
    const abort = () => finish(signal.reason);
    const timer = setTimeout(() => finish(new RequestError(504, 'PDF layout processing timed out.')), 600000);
    let done = false;
    function finish(error, chapters) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      void worker.terminate();
      if (error) reject(error); else resolve(chapters);
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.on('message', result => {
      if (result.complete) progress?.(result);
      else if (result.error) finish(new RequestError(422, result.error));
      else finish(null, result.chapters);
    });
    worker.on('error', () => finish(new RequestError(502, 'PDF layout processing failed.')));
    worker.on('exit', () => finish(new RequestError(502, 'PDF layout processing stopped.')));
  });
}
