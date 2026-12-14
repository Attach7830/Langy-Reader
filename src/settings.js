import { defaults, migrateLibraryLayout, shortcutDefaults } from '../shared/reader-preferences.js';
import { languageLabel } from './languages.js';
export { defaults } from '../shared/reader-preferences.js';

export const modes = {
  translation: 'English translation',
  definition: 'Definition',
  synonyms: 'Dictionary synonyms',
  off: 'Off',
};

export const themes = {
  paper: { name: 'Paper', ink: '#2d2e28', background: '#fffdf8' },
  sepia: { name: 'Sepia', ink: '#3c2f22', background: '#f7ead1' },
  dark: { name: 'Dark', ink: '#eee9dd', background: '#262a28' },
  dusk: { name: 'Dusk', ink: '#e7e8f4', background: '#24283b' },
  midnight: { name: 'Midnight', ink: '#dedfe2', background: '#08090b' },
};

const darkTheme = theme => ['dark', 'dusk', 'midnight'].includes(theme);

// Remember the alternate palette locally. The active theme syncs with the account as usual.
export function libraryThemeToggle(button, change) {
  let current;
  button.addEventListener('click', () => {
    const dark = darkTheme(current);
    const saved = read(dark ? 'langy-light-theme' : 'langy-dark-theme');
    change(Object.hasOwn(themes, saved) && darkTheme(saved) !== dark ? saved : dark ? 'paper' : 'dark');
  });
  return theme => {
    if (current === theme) return;
    current = theme;
    const dark = darkTheme(theme);
    write(dark ? 'langy-dark-theme' : 'langy-light-theme', theme);
    button.toggleAttribute('data-dark', dark);
    button.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    button.setAttribute('aria-label', button.title);
  };
}

export const fonts = {
  spectral: { name: 'Spectral', stack: "'Spectral', Georgia, serif" },
  georgia: { name: 'Georgia', stack: 'Georgia, serif' },
  sans: { name: 'DM Sans', stack: "'DM Sans', Arial, sans-serif" },
  mono: { name: 'Monospace', stack: "'Courier New', monospace" },
  chinese: { name: 'Noto Sans Chinese', stack: "'Noto Sans SC', 'Noto Sans TC', sans-serif" },
};

export const shortcuts = {
  previous: 'Previous page',
  next: 'Next page',
  alternate: 'Next page (alternate)',
  fullscreen: 'Full screen',
  summary: 'Toggle page summary',
  playback: 'Play or pause narration',
  audioToolbar: 'Show or hide audio toolbar',
  pinyin: 'Show or hide pinyin',
  sentenceTranslation: 'Sentence translations',
  returnLocation: 'Back to previous location',
  rewindAudio: 'Rewind audio 10 seconds',
  forwardAudio: 'Fast forward audio 10 seconds',
  bookmarks: 'Open bookmarks',
  bookmarkSelection: 'Bookmark selection',
  explainSelection: 'Explain phrase',
};

function read(key, defaultValue) {
  try { return JSON.parse(localStorage.getItem(key)) ?? defaultValue; }
  catch { return defaultValue; }
}

function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* Reading still works in browsers that disable local storage. */ }
}

export function getSettings() {
  const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const saved = migrateLibraryLayout(object(read('langy-settings-v1', {})));
  return { ...defaults, ...saved, keys: shortcutDefaults(saved.keys), audioRecordings: { ...object(saved.audioRecordings) } };
}

const listeners = new Set();
export function subscribeSettings(listener) { listeners.add(listener); return () => listeners.delete(listener); }
export function saveSettings(settings, { notify = true } = {}) {
  const previous = getSettings();
  const updated = { ...previous, ...settings, keys: { ...previous.keys, ...settings.keys } };
  write('langy-settings-v1', updated);
  if (notify) for (const listener of listeners) listener(updated, previous);
  return updated;
}
export const getProgress = () => read('langy-progress-v1', {});
export const saveProgress = (progress) => write('langy-progress-v1', progress);

export function syncDeviceId() {
  const saved = read('langy-sync-device-v1', null);
  if (typeof saved === 'string' && saved.length > 0 && saved.length <= 160) return saved;
  const id = crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join('-');
  write('langy-sync-device-v1', id);
  return id;
}

const labels = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
export function keyLabel(key) { return labels[key] || (key ? key.length === 1 ? key.toUpperCase() : key : 'Unassigned'); }

export function eventKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return '';
  if (event.key === ' ') return 'Space';
  if (/^[\p{L}\p{N}\[\],./;'-]$/u.test(event.key)) return event.key.toLowerCase();
  if (/^(Arrow(Left|Right|Up|Down)|PageUp|PageDown|Home|End)$/.test(event.key)) return event.key;
  return '';
}

export function languageName(language) {
  try { return languageLabel(language); }
  catch { return language; }
}

export function updateAppearance(settings) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.background = settings.background;
  root.dataset.readingWidth = settings.width;
  root.dataset.pdfNight = String(settings.pdfNight);
}
