export function parsePageRanges(value, total) {
  const pages = new Set();
  if (!value.trim()) return pages;
  for (const part of value.split(/[,，]/u)) {
    const match = /^\s*(\d+)(?:\s*[-–—]\s*(\d+))?\s*$/u.exec(part);
    const start = Number(match?.[1]), end = Number(match?.[2] ?? match?.[1]);
    if (!match || start < 1 || end < start || end > total) throw new Error(`Enter page numbers or ranges from 1 to ${total}, separated by commas.`);
    for (let page = start; page <= end; page++) pages.add(page);
  }
  return pages;
}

export function formatPageRanges(pages) {
  const ranges = [];
  for (const page of [...pages].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && last.end + 1 === page) last.end = page;
    else ranges.push({ start: page, end: page });
  }
  return ranges.map(({ start, end }) => start === end ? String(start) : `${start}–${end}`).join(', ');
}
