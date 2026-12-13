// Small touchscreens can switch the primary pointer to fine after a mouse
// event. Keep the phone's size separate even across that switch.
let touched = false;
export function noteTouchPinch() { touched = true; }
export const touchReader = () => typeof matchMedia === 'function' &&
  (matchMedia('(pointer: coarse)').matches ||
    ((touched || globalThis.navigator?.maxTouchPoints > 0) && matchMedia('(max-width: 600px)').matches));
export const readingFontSize = (settings, touch = touchReader()) => touch && Number.isFinite(settings.touchSize) ? settings.touchSize : settings.size;
export const readingPreferences = (settings, touch = touchReader()) => ({ ...settings, size: readingFontSize(settings, touch) });
export const fontSizeChange = (value, touch = touchReader()) => ({ [touch ? 'touchSize' : 'size']: Math.max(13, Math.min(40, Math.round(value))) });
