// Source indices are 1-based. An exception still gets a full-width OCR pass.
export function imageLayout(layout, number) {
  if (!layout?.divider || layout.single.includes(number))
    return layout?.removePageNumbers ? { removePageNumbers: true } : undefined;
  return { ...layout, single: [] };
}
