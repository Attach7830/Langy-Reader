import { readingBlock, readingText } from './reading-text.js';

function style(node, css) {
  const existing = node.getAttribute('style')?.trim().replace(/;+$/u, '');
  node.setAttribute('style', existing ? existing + ';' + css : css);
}

// A conversion may use hard breaks in place of paragraphs. Match the
// canonical space at a break inside the title, and let the gap at its end
// replace any adjacent breaks. Leave all other line breaks in the book.
function softenBreaks(left, right) {
  let node = left;
  while (node && node !== right) {
    if (node.localName?.toLowerCase() === 'br') {
      style(node, 'display:none!important');
      node.parentNode.insertBefore(node.ownerDocument.createTextNode(' '), node);
    }
    if (node.firstChild) node = node.firstChild;
    else {
      while (node && !node.nextSibling) node = node.parentNode;
      node = node?.nextSibling;
    }
  }
}

// Use an empty, decorative span so the split never introduces a word or an
// extra whitespace character into the text used by narration and lookups.
function insertGap(run, point) {
  const { node } = run;
  const offset = run.offset + point - run.start;
  const gap = node.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', 'span');
  gap.setAttribute('data-langy-title-gap', '');
  gap.setAttribute('aria-hidden', 'true');
  gap.setAttribute('style', 'display:block!important;height:1.25em!important;margin:0!important;break-before:avoid!important');
  const next = offset === node.data.length ? node.nextSibling : offset ? node.splitText(offset) : node;
  node.parentNode.insertBefore(gap, next);
}

// Apply to the reader's working document or to a copy for export. A detached
// number and the beginning of the next paragraph can form a single heading.
export function applyChapterTitle(body, title) {
  if (!title || body.hasAttribute('data-langy-title-applied')) return false;
  const { text, runs } = readingText(body);
  const { from, to } = title;
  if (text.slice(from, to) !== title.title) return false;
  const start = runs.findIndex(run => run.end > from);
  const end = runs.findIndex(run => run.end >= to);
  if (start < 0 || end < start || runs[start].start > from || runs[end].start >= to) return false;
  const blocks = new Set(runs.slice(start, end + 1).map(run => readingBlock(run.node)));
  softenBreaks(runs[start].node, runs[end].node);
  if (to === runs[end].end && runs[end + 1] && readingBlock(runs[end].node) === readingBlock(runs[end + 1].node)) {
    softenBreaks(runs[end].node, runs[end + 1].node);
  }
  body.setAttribute('data-langy-title-applied', '');
  const first = readingBlock(runs[start].node), last = readingBlock(runs[end].node);
  for (const block of blocks) {
    if (block.nodeType !== 1 || block === body) continue;
    block.setAttribute('data-langy-title', '');
    if (blocks.size > 1) {
      style(block, 'display:inline!important;margin:0!important;padding:0!important;text-indent:0!important;font:inherit!important');
      if (block !== last) style(block, 'margin-inline-end:.25em!important');
    }
  }
  const endsBlock = runs[end].end === to && (!runs[end + 1] || last !== readingBlock(runs[end + 1].node));
  if (endsBlock && blocks.size === 1 && last.nodeType === 1 && last !== body) {
    style(last, 'margin-block-end:1.25em!important;margin-bottom:1.25em!important;break-after:avoid!important');
  } else insertGap(runs[end], to);
  // Insert the end first in case both boundaries fall in the same text node.
  if (runs[start].start < from || (start && first === readingBlock(runs[start - 1].node))) insertGap(runs[start], from);
  return true;
}
