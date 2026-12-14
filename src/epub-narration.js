import { epubSectionPicker } from './epub-section-picker.js';
import { dialogTabs } from './dialog-tabs.js';
import { exclusionPatterns, foldCustomPatterns } from './exclusion-patterns.js';
import { $, api, element, message } from './ui.js';
import { translateUI } from './i18n.js';
import { cleanText } from '../shared/text-cleanup.js';
import { chapterTitleRange, markHeadingBreaks, spokenHeadings, withChapterTitle } from '../shared/epub-headings.js';
import { patternMatcher } from '../shared/exclusion-patterns.js';

export function epubNarrationEditor({ saved, editPage }) {
  const dialog = $('#epub-narration-dialog'), form = $('#epub-narration-form');
  const { section, text } = form.elements;
  const picker = epubSectionPicker(chooseSections), exclude = $('#epub-narration-exclude');
  const previous = $('#epub-prev'), next = $('#epub-next'), bookTitle = $('#epub-tools-book');
  const proof = $('.epub-proof'), previewLabel = $('#epub-preview-label'), manual = $('#epub-manual');
  const passages = $('#epub-choose-passage'), editText = $('#epub-edit-page');
  const titleEditor = $('#epub-choose-title'), setTitle = $('#epub-set-title'), autoTitle = $('#epub-auto-title');
  const summary = $('#epub-narration-selection'), reset = $('#epub-narration-reset'), save = $('#epub-narration-save');
  const cleanupButtons = form.querySelectorAll('[data-epub-cleanup]');
  const preview = $('#epub-narration-preview'), previewText = $('.epub-narration-preview-text', preview);
  const previewEmpty = $('#epub-narration-preview-empty');
  const detect = $('#epub-detect-headings'), headingPreview = $('#epub-heading-preview');
  const links = $('#epub-remove-links'), spacing = $('#epub-space-headings');
  const download = $('#epub-formatted-download'), formatActions = $('#epub-format-actions');
  let session, poll, tab, choosePassage, chooseTitle;
  const tabs = dialogTabs(dialog, name => {
    tab = name;
    choosePassage = chooseTitle = false;
    if (session) render();
  });
  const patterns = exclusionPatterns(form, () => {
    if (patterns.selective) session.cleanup = session.cleanup.filter((kind) => kind !== 'numerals');
    render();
  });
  const custom = foldCustomPatterns(form);
  // An invalid formula blocks saving across tabs, so keep the reason visible.
  $('.epub-messages', form).prepend($('.exclusion-patterns .form-error', form));

  function controls() {
    if (!session) return;
    const ready = Boolean(session.revision && !session.saving && !session.stale);
    const chosen = session.keys.size, cleanup = session.cleanup;
    const entireBook = chosen === session.sections.length;
    picker.enable(ready, chosen);
    spacing.disabled = links.disabled = detect.disabled = !ready;
    formatActions.hidden = !spacing.checked && !links.checked && !patterns.values.length;
    download.disabled = chooseTitle || !ready || session.downloading || !patterns.valid || Boolean(patterns.values.length && !chosen);
    reset.disabled = !ready || entireBook && !session.exclusions.length && !cleanup.length && patterns.valid
      && !patterns.values.length && !detect.checked && !links.checked && !spacing.checked && !Object.keys(session.chapterTitles).length;
    section.disabled = !ready || !chosen;
    patterns.enable(!section.disabled);
    save.disabled = chooseTitle || section.disabled || !patterns.valid;
    proof.hidden = !chosen;
    previous.disabled = section.disabled || section.selectedIndex <= 0;
    next.disabled = section.disabled || section.selectedIndex >= section.options.length - 1;
    passages.disabled = section.disabled || session.loading;
    text.disabled = !ready || !chosen || !session.section || session.loading;
    editText.disabled = text.disabled || session.downloading;
    titleEditor.disabled = text.disabled;
    if (chooseTitle) {
      const range = titleRange();
      setTitle.disabled = text.disabled || !range;
      autoTitle.hidden = !session.chapterTitles[session.section?.key];
      autoTitle.disabled = text.disabled;
      $('#epub-title-sample').textContent = range?.title || (text.selectionEnd
        ? translateUI('Select a chapter title of up to 200 characters.') : '');
    }
    exclude.disabled = text.disabled || text.selectionStart === text.selectionEnd;
    for (const button of summary.querySelectorAll('button')) button.disabled = text.disabled;
    for (const button of cleanupButtons) {
      const allNumbers = button.dataset.epubCleanup === 'numerals';
      button.disabled = !ready || !chosen || (allNumbers && patterns.selective && !cleanup.includes('numerals'));
      button.setAttribute('aria-pressed', String(cleanup.includes(button.dataset.epubCleanup)));
    }
  }

  function titleRange() {
    if (!session.section) return null;
    const { selectionStart: from, selectionEnd: to } = text;
    return chapterTitleRange(session.section.text, from === to ? 0 : from, to);
  }
  const labeledSections = () => session.sections.map(item => ({
    key: item.key, title: session.chapterTitles[item.key]?.title || item.title,
  }));

  function render() {
    const { exclusions, cleanup } = session;
    const audio = tab === 'audio';
    editText.hidden = session.book.format !== 'pdf' || !editPage || audio || chooseTitle;
    preview.hidden = choosePassage || chooseTitle;
    manual.hidden = !choosePassage && !chooseTitle;
    titleEditor.hidden = tab !== 'format';
    titleEditor.setAttribute('aria-expanded', String(chooseTitle));
    titleEditor.textContent = chooseTitle ? 'Cancel' : 'Set chapter title';
    $('#epub-title-hint').hidden = $('#epub-title-actions').hidden = !chooseTitle;
    exclude.hidden = !choosePassage;
    passages.hidden = !audio;
    passages.setAttribute('aria-expanded', String(choosePassage));
    passages.textContent = choosePassage ? 'Done' : 'Exclude passages';
    previewLabel.textContent = choosePassage || chooseTitle ? 'Section text' : audio ? 'Narration text' : 'EPUB preview';
    const rows = [];
    for (const [index, range] of exclusions.entries()) {
      if (range.key !== session.section?.key) continue;
      const item = element('li', 'epub-narration-range');
      const excerpt = element('div', 'field-note', range.preview);
      excerpt.setAttribute('data-user-content', ''); excerpt.dir = 'auto';
      const button = element('button', 'button quiet small', 'Restore passage');
      button.type = 'button';
      button.addEventListener('click', () => { exclusions.splice(index, 1); render(); text.focus({ preventScroll: true }); });
      item.append(excerpt, button);
      rows.push(item);
    }
    summary.replaceChildren(...rows);
    summary.hidden = !choosePassage || !rows.length;
    const source = session.section?.text || '';
    const candidates = withChapterTitle(session.section?.headings, session.chapterTitles[session.section?.key]);
    const laidOut = spacing.checked && !chooseTitle ? markHeadingBreaks(source, candidates) : source;
    if (text.value !== laidOut) {
      const { selectionStart, selectionEnd, scrollTop } = text;
      text.value = laidOut;
      text.setSelectionRange(selectionStart, selectionEnd);
      text.scrollTop = scrollTop;
    }
    headingPreview.hidden = !session.section || !(audio ? detect.checked : tab === 'format' && spacing.checked);
    if (!headingPreview.hidden) {
      // Spacing follows printed headings even when a title is excluded from audio.
      const headings = !audio
        ? candidates.map(({ from, to }) => ({ title: source.slice(from, to).replace(/\s+/gu, ' ') }))
        : spokenHeadings(candidates, source, patternMatcher(patterns.values, links.checked)(source), cleanup,
          (from, to) => !exclusions.some(cut => cut.key === session.section.key && cut.from < to && cut.to > from));
      const list = $('ol', headingPreview);
      list.replaceChildren(...headings.map(item => element('li', '', item.title)));
      list.hidden = !headings.length;
      $('p', headingPreview).hidden = Boolean(headings.length);
      $('small', headingPreview).textContent = String(headings.length);
    }
    const cuts = audio ? exclusions.filter(range => range.key === session.section?.key).map(({ from, to }) => [from, to]) : [];
    const spaced = audio ? detect.checked : spacing.checked;
    const filtered = patterns.preview(source, audio && links.checked, spaced ? candidates : undefined, cuts);
    const cleaned = cleanText(filtered, audio ? cleanup : []).split('\n').map(line => line.replace(/\s+/gu, ' ').trim())
      .filter(Boolean).join(spaced ? '\n\n' : '\n');
    previewEmpty.hidden = !session.section || Boolean(cleaned);
    previewText.textContent = cleaned;
    controls();
  }

  function showSection(content) {
    chooseTitle = false;
    session.section = content;
    preview.scrollTop = 0;
    text.value = content?.text || '';
    text.setSelectionRange(0, 0); text.scrollTop = 0;
    render();
  }

  function chooseSections(keys) {
    session.keys = new Set(keys);
    picker.update(session.keys);
    const available = labeledSections().filter(({ key }) => session.keys.has(key));
    const key = available.find((item) => item.key === section.value)?.key
      || available.find((item) => item.key === session.section?.key)?.key || available[0]?.key;
    section.replaceChildren(...available.map(({ key, title }) => {
      const option = new Option(title, key);
      option.setAttribute('data-user-content', '');
      return option;
    }));
    if (key) section.value = key;
    if (!key || key === session.section?.key) {
      session.request++;
      session.loading = false; clearTimeout(poll);
      message('#epub-narration-status'); message('#epub-narration-error');
      if (key) render();
      else showSection(null);
    } else {
      showSection(null);
      void load(key);
    }
  }

  async function load(key) {
    const editor = session;
    const request = ++editor.request, current = () => editor === session && request === editor.request;
    clearTimeout(poll);
    editor.loading = true; controls();
    message('#epub-narration-error'); message('#epub-narration-status', 'Loading EPUB text…');
    try {
      const query = key ? '?' + new URLSearchParams({ key }) : '';
      const data = await api(editor.path + query, { signal: editor.controller.signal });
      if (!current()) return;
      if (data.state === 'error') throw new Error(data.error);
      if (data.state !== 'ready') { poll = setTimeout(() => void load(key), 1200); return; }
      if (editor.revision && editor.revision !== data.revision) {
        editor.stale = true;
        throw new Error('The text or settings changed. Reopen the editor to work with the current version.');
      }
      message('#epub-narration-status');
      if (!editor.revision) {
        const { sectionKeys, exclusions, cleanup = [] } = data.selection;
        detect.checked = Boolean(data.selection.detectHeadings);
        spacing.checked = Boolean(data.selection.spaceHeadings);
        links.checked = Boolean(data.selection.removeLinks);
        patterns.set(data.selection.patterns);
        editor.revision = data.revision; editor.exclusions = exclusions; editor.cleanup = cleanup;
        editor.sections = editor.book.format === 'pdf' ? data.sections.map(({ key, title }) => ({
          key, title: /^Page \d+$/u.test(title) ? translateUI('Page') + ' ' + key.slice(4) : title,
        })) : data.sections;
        editor.chapterTitles = data.selection.chapterTitles || {};
        picker.list(labeledSections());
        custom.open = patterns.custom;
        message('#epub-narration-note', data.outdated ? 'The EPUB text changed. Choose sections and exclusions again.' : '');
        // New books use all sections. Never assume the same for a stale selection.
        editor.section = data.section;
        chooseSections(sectionKeys ?? (data.outdated ? [] : editor.sections.map(item => item.key)));
        editor.initial = JSON.stringify(selection());
      } else showSection(data.section);
    } catch (error) {
      if (current()) {
        section.value = editor.section?.key || key || '';
        message('#epub-narration-status'); message('#epub-narration-error', error.message);
      }
    } finally { if (current()) { editor.loading = false; controls(); } }
  }

  titleEditor.addEventListener('click', () => {
    chooseTitle = !chooseTitle;
    render();
    if (!chooseTitle) return;
    const current = session.section;
    const range = session.chapterTitles[current.key] || current.headings?.[0];
    text.focus({ preventScroll: true });
    text.setSelectionRange(range?.from || 0, range?.to || 0);
    controls();
  });
  function applyTitle(range) {
    const key = session.section.key;
    if (range) {
      session.chapterTitles[key] = range;
      spacing.checked = true;
    } else delete session.chapterTitles[key];
    chooseTitle = false;
    picker.list(labeledSections());
    chooseSections(session.keys);
    preview.scrollTop = 0;
    titleEditor.focus({ preventScroll: true });
  }
  setTitle.addEventListener('click', () => {
    const range = titleRange();
    if (range) applyTitle(range);
  });
  autoTitle.addEventListener('click', () => applyTitle(null));
  text.addEventListener('keydown', event => {
    if (!chooseTitle || event.key !== 'Enter') return;
    event.preventDefault();
    setTitle.click();
  });
  passages.addEventListener('click', () => {
    choosePassage = !choosePassage;
    render();
    if (choosePassage) text.focus({ preventScroll: true });
  });
  for (const [button, step] of [[previous, -1], [next, 1]]) {
    button.addEventListener('click', () => {
      section.selectedIndex += step;
      void load(section.value);
    });
  }
  for (const input of [detect, links, spacing]) input.addEventListener('change', render);
  section.addEventListener('change', () => void load(section.value));
  text.addEventListener('select', controls);
  text.addEventListener('selectionchange', controls);
  text.addEventListener('click', controls);
  text.addEventListener('pointerup', controls);
  text.addEventListener('keyup', controls);
  exclude.addEventListener('click', () => {
    const from = text.selectionStart, to = text.selectionEnd;
    if (to <= from) return;
    session.exclusions.push({ key: session.section.key, from, to, preview: session.section.text.slice(from, Math.min(to, from + 140)).trim() });
    text.setSelectionRange(to, to);
    render();
  });
  for (const button of cleanupButtons) {
    button.addEventListener('click', () => {
      const kind = button.dataset.epubCleanup;
      const cleanup = new Set(session.cleanup);
      if (!cleanup.delete(kind)) cleanup.add(kind);
      session.cleanup = [...cleanup];
      render();
    });
  }
  reset.addEventListener('click', () => {
    session.exclusions = []; session.cleanup = []; patterns.set(); spacing.checked = links.checked = detect.checked = false;
    custom.open = headingPreview.open = chooseTitle = choosePassage = false;
    session.chapterTitles = {};
    picker.list(labeledSections());
    picker.expand(false);
    chooseSections(session.sections.map(({ key }) => key));
    save.focus({ preventScroll: true });
  });
  download.addEventListener('click', async () => {
    const editor = session;
    const options = { ...readingOptions(),
      titles: new Map(editor.sections.map(item => [item.key, item.title])) };
    editor.downloading = true; controls();
    message('#epub-narration-error');
    try {
      const { downloadFormattedEpub } = await import('./epub-format.js');
      await downloadFormattedEpub(editor.book, options, editor.controller.signal);
    } catch (error) {
      if (editor === session) message('#epub-narration-error', error.message);
    } finally {
      editor.downloading = false;
      if (editor === session) controls();
    }
  });
  function readingOptions() {
    const allSelected = session.keys.size === session.sections.length;
    return {
      removeLinks: links.checked, spaceHeadings: spacing.checked,
      ...((session.book.chapterTitles || Object.keys(session.chapterTitles).length) && {
        chapterTitles: spacing.checked && Object.keys(session.chapterTitles).length ? session.chapterTitles : undefined,
      }),
      epubPatterns: patterns.values.length ? {
        patterns: patterns.values, ...(!allSelected ? { sectionKeys: [...session.keys] } : {}),
      } : undefined,
    };
  }
  function selection() {
    const { keys, exclusions, cleanup, revision } = session;
    return {
      revision, sectionKeys: [...keys], cleanup,
      ...(detect.checked ? { detectHeadings: true } : {}),
      ...(spacing.checked ? { spaceHeadings: true } : {}),
      ...(Object.keys(session.chapterTitles).length && { chapterTitles: session.chapterTitles }),
      ...(links.checked ? { removeLinks: true } : {}),
      ...(patterns.values.length ? { patterns: patterns.values } : {}),
      exclusions: exclusions.filter(({ key }) => keys.has(key)).map(({ key, from, to }) => ({ key, from, to })),
    };
  }
  editText.addEventListener('click', () => {
    if (editText.hidden || editText.disabled) return;
    const { book, section, initial } = session;
    if (initial !== JSON.stringify(selection()) && !window.confirm(translateUI('Discard unsaved EPUB settings and edit this page?'))) return;
    dialog.close();
    editPage(book, Number(section.key.slice(4)));
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const editor = session;
    editor.saving = true; controls(); message('#epub-narration-error');
    try {
      await api(editor.path, { method: 'PUT', signal: editor.controller.signal, body: selection() });
      if (editor === session && dialog.open) {
        const options = readingOptions();
        dialog.close();
        saved(editor.book, options, editor.fromAudio);
      }
    } catch (error) { if (editor === session) message('#epub-narration-error', error.message); }
    finally { if (editor === session) { editor.saving = false; controls(); } }
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    clearTimeout(poll); session?.controller.abort(); session = undefined;
  });
  return { open(book, { fromAudio = false } = {}) {
    if (dialog.open) return;
    $('#epub-edition-note').hidden = book.format !== 'pdf';
    bookTitle.textContent = bookTitle.title = book.title || '';
    session = { book, fromAudio, path: `/api/books/${encodeURIComponent(book.id)}/epub-narration`, controller: new AbortController(),
      request: 0, keys: new Set(), sections: [], exclusions: [], cleanup: [], chapterTitles: {} };
    $('#epub-count').textContent = '';
    picker.expand(false);
    $('.epub-controls', form).scrollTop = 0;
    section.replaceChildren(); text.value = ''; summary.replaceChildren(); summary.hidden = true;
    spacing.checked = links.checked = detect.checked = false; headingPreview.hidden = true;
    patterns.set(); custom.open = headingPreview.open = false;
    preview.scrollTop = 0;
    tabs.select(fromAudio ? 'audio' : 'format');
    message('#epub-narration-note'); dialog.showModal(); void load();
  } };
}
