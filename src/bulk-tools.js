import { $, $$ } from './ui.js';
import { exclusionPatterns, foldCustomPatterns } from './exclusion-patterns.js';
import { canTranslateTo, translationLanguages } from '../shared/translation-targets.js';

export const bulkTools = [['translate', 'Generate translation'], ['epub', 'EPUB tools'], ['audio', 'Generate audiobook'], ['resync', 'Re-sync audiobooks']];

export function bulkToolFields({ nativeLanguage, editableEpub, chooseAction, validate }) {
  const target = $('#bulk-translation-target'), replace = $('#bulk-replace-audio');
  const panels = { translate: $('#bulk-translation-fields'), epub: $('#bulk-epub-fields'), audio: $('#bulk-audio-fields'), resync: $('#bulk-resync-fields') };
  const flags = $$('[data-revision]', panels.epub), mode = $('#bulk-pattern-mode');
  const patternFields = $('.exclusion-patterns', panels.epub);
  const patterns = exclusionPatterns(panels.epub, () => { patterns.enable(true); validate(); });
  const custom = foldCustomPatterns(panels.epub);
  for (const flag of flags) {
    flag.replaceChildren(new Option('Keep current', ''), new Option('On', 'on'), new Option('Off', 'off'));
    flag.addEventListener('change', validate);
  }
  target.addEventListener('change', chooseAction);
  mode.addEventListener('change', () => {
    patternFields.hidden = !['add', 'replace'].includes(mode.value);
    custom.open = !patternFields.hidden;
    patterns.enable(!patternFields.hidden);
    validate();
  });

  function settings() {
    const changes = {};
    for (const flag of flags) if (flag.value) changes[flag.dataset.revision] = flag.value === 'on';
    if (mode.value === 'clear') changes.patterns = [];
    else if (mode.value) changes[mode.value === 'add' ? 'addPatterns' : 'patterns'] = patterns.values;
    return changes;
  }
  return {
    reset(books) {
      const native = nativeLanguage();
      const codes = [...new Set([...translationLanguages, native])].filter(code => code &&
        books.some(book => !book.l1Folder && canTranslateTo(book, code)));
      const names = new Intl.DisplayNames(document.documentElement.lang || 'en', { type: 'language' });
      target.replaceChildren(...codes.map(code => {
        const option = new Option(names.of(code), code);
        option.dataset.userContent = '';
        return option;
      }));
      if (codes.includes(native)) target.value = native;
      replace.checked = false;
      for (const flag of flags) flag.value = '';
      custom.open = $(':scope > details', panels.epub).open = false;
      mode.value = '';
      patterns.set();
      patternFields.hidden = true;
    },
    select(action, books) {
      for (const [name, panel] of Object.entries(panels)) panel.hidden = panel.disabled = name !== action;
      if (action === 'translate') return books.filter(book => !book.l1Folder && canTranslateTo(book, target.value));
      if (action === 'epub') return books.filter(editableEpub);
      return books;
    },
    valid(action) {
      if (action === 'translate') return Boolean(target.value);
      if (action !== 'epub') return true;
      return Object.keys(settings()).length > 0 && (patternFields.hidden || (patterns.valid && patterns.values.length > 0));
    },
    payload(action) {
      if (action === 'translate') return { target: target.value };
      if (action === 'epub') return { settings: settings() };
      if (action === 'audio') return { replace: replace.checked };
      return {};
    },
  };
}
