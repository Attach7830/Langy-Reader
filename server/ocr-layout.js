import { RequestError } from './books.js';

export function scanLayout(value, total = 2000) {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RequestError(422, 'Choose a valid OCR page layout.');
  const { divider, single = [], rtl = false, removePageNumbers = false } = value;
  if (typeof rtl !== 'boolean' || typeof removePageNumbers !== 'boolean' ||
      divider !== undefined && (!Number.isInteger(divider) || divider < 10 || divider > 90))
    throw new RequestError(422, 'Choose an OCR divider between 10% and 90%.');
  if (!Array.isArray(single) || single.length > total || single.some(n => !Number.isInteger(n) || n < 1 || n > total))
    throw new RequestError(422, 'Check the single-page exceptions against the original scan numbers.');
  if (divider) return { divider, single: [...new Set(single)], rtl, removePageNumbers };
  if (removePageNumbers) return { removePageNumbers };
}
