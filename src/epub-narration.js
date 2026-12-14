import { exclusionPatterns } from './exclusion-patterns.js';
import { $, api, element, message } from './ui.js';
import { translateUI } from './i18n.js';
import { cleanText } from '../shared/text-cleanup.js';
import { markHeadingBreaks, spokenHeadings } from '../shared/epub-headings.js';
import { patternMatcher } from '../shared/exclusion-patterns.js';

export function epubNarrationEditor({ saved, editPage }) {
  const dialog = $('#epub-narration-dialog'), form = $('#epub-narration-form');
  const { included, section, text } = form.elements;
  const tools = $('#epub-narration-section-tools'), all = $('#epub-narration-all'), exclude = $('#epub-narration-exclude');
  const summary = $('#epub-narration-selection'), reset = $('#epub-narration-reset'), save = $('#epub-narration-save');
  const cleanupButtons = form.querySelectorAll('[data-epub-cleanup]');
  const preview = $('#epub-narration-preview'), previewText = $('.epub-narration-preview-text', preview);
  const previewEmpty = $('#epub-narration-preview-empty');
  const detect = $('#epub-detect-headings'), headingPreview = $('#epub-heading-preview');
  const links = $('#epub-remove-links'), spacing = $('#epub-space-headings');
  const download = $('#epub-formatted-download'), formatActions = $('#epub-format-actions');
  const headingNote = $('#epub-audio-heading-note'), linkNote = $('#epub-remove-links-note');
  const editText = $('#epub-edit-page'), patternNote = $('#epub-pattern-note');
  const patterns = exclusionPatterns(form, () => {
    if (patterns.selective) session.cleanup = session.cleanup.filter((kind) => kind !== 'numerals');
    render();
  });
  let session, poll, listedBook, listedSections;
  // Keep the existing options visible during revalidation. They stay disabled
  // until the server confirms the latest selection and source revision.
  function listSections(book, sections) {
    if (listedBook === book.id && listedSections?.length === sections.length
        && sections.every(({key,title}, i) => listedSections[i].key === key && listedSections[i].title === title)) return;
    listedBook = book.id;
    listedSections = sections;
    included.size = Math.max(2, Math.min(6, sections.length));
    included.replaceChildren(...sections.map(({key,title}) => new Option(title, key)));
  }

  function controls() {
    if (!session) return;
    const ready = Boolean(session?.revision && !session.saving && !session.stale);
    const chosen = session?.keys.size || 0, cleanup = session?.cleanup || [];
    const entireBook = chosen === session?.sections.length;
    included.disabled = !ready;
    all.disabled = !ready || entireBook;
    spacing.disabled = links.disabled = detect.disabled = !ready;
    formatActions.hidden = !spacing.checked && !links.checked && !patterns.values.length;
    download.disabled = !ready || session.downloading || !patterns.valid || Boolean(patterns.values.length && !chosen);
    patternNote.hidden = !patterns.values.length;
    headingNote.hidden = !detect.checked;
    linkNote.hidden = !links.checked;
    reset.disabled = !ready || entireBook && !session.exclusions.length && !cleanup.length && !patterns.values.length && !detect.checked && !links.checked && !spacing.checked;
    section.disabled = !ready || !chosen;
    patterns.enable(!section.disabled);
    save.disabled = section.disabled || !patterns.valid;
    tools.hidden = !chosen;
    text.disabled = !ready || !chosen || !session.section || session.loading;
    editText.disabled = text.disabled || session.downloading;
    exclude.disabled = text.disabled || text.selectionStart === text.selectionEnd;
    for (const button of summary.querySelectorAll('button')) button.disabled = text.disabled;
    for (const button of cleanupButtons) {
      const allNumbers = button.dataset.epubCleanup === 'numerals';
      button.disabled = !ready || !chosen || (allNumbers && patterns.selective && !cleanup.includes('numerals'));
      button.setAttribute('aria-pressed', String(cleanup.includes(button.dataset.epubCleanup)));
    }
  }

  function render() {
    const { exclusions, cleanup } = session;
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
    summary.hidden = !rows.length;
    const source = session.section?.text || '';
    const laidOut = spacing.checked ? markHeadingBreaks(source, session.section?.headings) : source;
    if (text.value !== laidOut) {
      const { selectionStart, selectionEnd, scrollTop } = text;
      text.value = laidOut;
      text.setSelectionRange(selectionStart, selectionEnd);
      text.scrollTop = scrollTop;
    }
    headingPreview.hidden = !(detect.checked || spacing.checked) || !session.section;
    if (!headingPreview.hidden) {
      // Spacing follows printed headings even when a title is excluded from audio.
      const headings = spacing.checked
        ? (session.section.headings || []).map(({ from, to }) => ({ title: source.slice(from, to) }))
        : spokenHeadings(session.section.headings, source, patternMatcher(patterns.values, links.checked)(source), cleanup,
          (from, to) => !exclusions.some(cut => cut.key === session.section.key && cut.from < to && cut.to > from));
      const list = $('ol', headingPreview);
      list.replaceChildren(...headings.map(item => element('li', '', item.title)));
      list.hidden = !headings.length;
      $('details p', headingPreview).hidden = Boolean(headings.length);
    }
    const filtered = patterns.preview(source, links.checked, spacing.checked ? session.section?.headings : undefined);
    preview.hidden = !session.section || !cleanup.length && !patterns.values.length && !links.checked && !spacing.checked;
    if (!preview.hidden) {
      const cleaned = cleanText(filtered, cleanup).split('\n').map(line => line.replace(/\s+/gu, ' ').trim())
        .filter(Boolean).join(spacing.checked ? '\n\n' : ' ');
      previewEmpty.hidden = /[\p{L}\p{N}]/u.test(cleaned);
      previewText.textContent = previewEmpty.hidden ? cleaned : '';
      previewText.hidden = !previewEmpty.hidden;
    }
    controls();
  }

  function showSection(content) {
    session.section = content;
    text.value = content?.text || '';
    text.setSelectionRange(0, 0); text.scrollTop = 0;
    render();
  }

  function chooseSections(keys) {
    session.keys = new Set(keys);
    for (const option of included.options) {
      const selected = session.keys.has(option.value);
      if (option.selected !== selected) option.selected = selected;
    }
    const available = session.sections.filter(({ key }) => session.keys.has(key));
    const key = available.find((item) => item.key === section.value)?.key
      || available.find((item) => item.key === session.section?.key)?.key || available[0]?.key;
    section.replaceChildren(...available.map(({ key, title }) => new Option(title, key)));
    if (key) section.value = key;
    if (key && session.section?.key !== key) {
      showSection(null);
      void load(key);
    } else if (!key) {
      session.request++;
      session.loading = false; clearTimeout(poll);
      message('#epub-narration-status'); message('#epub-narration-error');
      showSection(null);
    } else render();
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
        listSections(editor.book, editor.sections);
        message('#epub-narration-note', data.outdated ? 'The EPUB text changed. Choose sections and exclusions again.' : '');
        showSection(data.section);
        chooseSections(sectionKeys ?? []);
        editor.initial = JSON.stringify(selection());
      } else showSection(data.section);
    } catch (error) {
      if (current()) {
        section.value = editor.section?.key || key || '';
        message('#epub-narration-status'); message('#epub-narration-error', error.message);
      }
    } finally { if (current()) { editor.loading = false; controls(); } }
  }

  included.addEventListener('change', () => chooseSections(Array.from(included.selectedOptions, (option) => option.value)));
  all.addEventListener('click', () => chooseSections(session.sections.map(({ key }) => key)));
  for (const input of [detect, links, spacing]) input.addEventListener('change', () => {
    if (input.checked && !session.keys.size) chooseSections(session.sections.map(({ key }) => key));
    else render();
  });
  section.addEventListener('change', () => void load(section.value));
  text.addEventListener('select', controls);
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
        dialog.close();
        saved(editor.book, readingOptions());
      }
    } catch (error) { if (editor === session) message('#epub-narration-error', error.message); }
    finally { if (editor === session) { editor.saving = false; controls(); } }
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    clearTimeout(poll); session?.controller.abort(); session = undefined;
  });
  return { open(book) {
    if (dialog.open) return;
    $('#epub-edition-note').hidden = book.format !== 'pdf';
    editText.hidden = book.format !== 'pdf' || !editPage;
    session = { book, path: `/api/books/${encodeURIComponent(book.id)}/epub-narration`, controller: new AbortController(),
      request: 0, keys: new Set(), sections: [], exclusions: [], cleanup: [] };
    if (listedBook !== book.id) listSections(book, []);
    section.replaceChildren(); text.value = ''; summary.replaceChildren(); summary.hidden = true;
    spacing.checked = links.checked = detect.checked = false; headingPreview.hidden = true;
    patterns.set(); preview.open = false; preview.hidden = true; previewText.textContent = '';
    message('#epub-narration-note'); controls(); dialog.showModal(); void load();
  } };
}
