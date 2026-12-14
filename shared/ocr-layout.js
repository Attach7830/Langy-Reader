// Source indices are 1-based. An exception still gets a full-width OCR pass.
export function imageLayout(layout, number) {
  if (!layout?.divider || layout.single.includes(number))
    return layout?.removePageNumbers ? { removePageNumbers: true } : undefined;
  return { ...layout, single: [] };
}

// Windows are [left, top, right, bottom] fractions of the orientation-correct
// image. Round outwards and use the same pixel boundaries in both scan modes.
export function windowPixels(bounds, width, height) {
  if (!bounds) return [0, 0, width, height];
  // The editor uses hundredths of a percent. Multiply the integer first
  // so 29% of 100 pixels doesn't floor to 28 through floating-point error.
  const at = (edge, size) => Math.round(edge * 10000) * size / 10000;
  const left = Math.min(width - 1, Math.floor(at(bounds[0], width)));
  const top = Math.min(height - 1, Math.floor(at(bounds[1], height)));
  return [left, top, Math.max(1, Math.ceil(at(bounds[2], width)) - left),
    Math.max(1, Math.ceil(at(bounds[3], height)) - top)];
}
