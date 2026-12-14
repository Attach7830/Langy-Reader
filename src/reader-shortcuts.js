import { eventKey } from './settings.js';

export function coverSizeShortcut(event, layout, grid) {
  if (!['[', ']'].includes(event.key) || event.defaultPrevented || event.isComposing || event.repeat
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
      || event.target?.closest?.('input, textarea, select, [contenteditable], [role="textbox"]')) return null;
  // Start from the number actually visible in Automatic. List has no grid.
  const columns = layout === 'auto' ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : Number(layout);
  if (event.key === '[') return String(columns >= 1 && columns < 6 ? columns + 1 : 1);
  return String(columns > 1 && columns <= 6 ? columns - 1 : 6);
}

export function findShortcut(event) {
  return !event.defaultPrevented && !event.isComposing && !event.altKey && !event.shiftKey
    && Boolean(event.ctrlKey) !== Boolean(event.metaKey) && event.key?.toLowerCase() === 'f';
}

export function readingShortcut(event, settings) {
  if (event.defaultPrevented || event.target?.closest?.('input, textarea, select, [contenteditable]')) return null;
  if (event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    if (event.repeat || event.target?.ownerDocument?.getSelection?.()?.toString()) return null;
    event.preventDefault(); return event.key === 'ArrowLeft' ? 'previousSection' : 'nextSection';
  }
  if (event.shiftKey) return null;
  const key = eventKey(event), keys = settings.keys;
  if (!key || key === 'Space' && event.target?.closest?.('button, a')) return null;
  if (key === 'Space' && settings.audioEnabled) {
    event.preventDefault(); return event.repeat ? null : 'playback';
  }
  let action = Object.keys(keys).find((name) => keys[name] === key);
  if (!action) return null;
  if (event.repeat && !['previous', 'next'].includes(action)) return null;
  if (action === 'alternate') action = 'next';
  event.preventDefault(); return action;
}
