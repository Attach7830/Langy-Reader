import { normalizePatterns, patternMatcher, maskMatches } from '../shared/exclusion-patterns.js';
import { createHash, randomUUID } from 'node:crypto';
import { textWords } from '../shared/reading-text.js';
import { cleanupPatterns, cleanText } from '../shared/text-cleanup.js';
import { RequestError } from './books.js';
import { chapterHeadingCandidates, chapterTitleRange, ocrHeadingCandidates } from '../shared/epub-headings.js';

const empty = { start: null, end: null, exclusions: [] };
const hasLocations = ({ sectionKeys, start, end, exclusions, chapterTitles }) => Boolean(sectionKeys || start || end || exclusions.length || chapterTitles);
const sourceOf = (sections) => createHash('sha256').update(JSON.stringify(sections.map(({ key, digest }) => [key, digest]))).digest('hex');

function between(sections, start, end) {
  const first = start ? sections.findIndex(({ key }) => key === start.key) : 0;
  const last = end ? sections.findIndex(({ key }) => key === end.key) + 1 : sections.length;
  return sections.slice(first, last);
}

export function includesWord(ranges, word) {
  if (ranges == null) return true;
  let low = 0, high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle][0] <= word.from) low = middle + 1; else high = middle;
  }
  return low > 0 && word.to <= ranges[low - 1][1];
}

function keptRanges(text, start, end, exclusions, cleanup) {
  const ranges = [];
  let next = start;
  for (const { from, to } of exclusions) {
    if (from >= end) break;
    if (to <= next) continue;
    if (from > next) ranges.push([next, from]);
    next = Math.max(next, to);
  }
  if (next < end) ranges.push([next, end]);
  return ranges.filter(([from, to]) => /[\p{L}\p{N}]/u.test(cleanText(text.slice(from, to), cleanup)));
}

export function epubNarration(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS epub_narration (
    book TEXT PRIMARY KEY REFERENCES analyses(book) ON DELETE CASCADE,
    source TEXT NOT NULL, revision TEXT NOT NULL, selection TEXT NOT NULL
  ) STRICT`);
  const stored = db.prepare('SELECT source,revision,selection FROM epub_narration WHERE book=?');
  const textRevision = db.prepare('SELECT revision FROM epub_narration WHERE book=?');
  const text = db.prepare('SELECT text FROM chapters WHERE book=? AND key=?');
  const structure = db.prepare('SELECT speechBlocks FROM chapters WHERE book=? AND key=?');
  // The selection editor needs all source sections, even excluded ones. A
  // vocabulary update or a change to the selection leaves this list intact.
  db.exec(`CREATE TABLE IF NOT EXISTS epub_sections (
    book TEXT PRIMARY KEY REFERENCES analyses(book) ON DELETE CASCADE, json TEXT NOT NULL
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS epub_sections_insert AFTER INSERT ON chapters BEGIN DELETE FROM epub_sections WHERE book=new.book; END;
  CREATE TRIGGER IF NOT EXISTS epub_sections_delete AFTER DELETE ON chapters BEGIN DELETE FROM epub_sections WHERE book=old.book; END;
  CREATE TRIGGER IF NOT EXISTS epub_sections_edit AFTER UPDATE OF key,ordinal,title,digest,text ON chapters
    BEGIN DELETE FROM epub_sections WHERE book=old.book; END;`);
  const cached = db.prepare('SELECT json FROM epub_sections WHERE book=?');
  const save = db.prepare('INSERT OR REPLACE INTO epub_sections VALUES(?,?)');
  function chapters(book) {
    const list = cached.get(book.id);
    if (list) return JSON.parse(list.json);
    const sections = db.prepare('SELECT key,title,digest,has_spoken_text(text) AS narratable FROM chapters WHERE book=? ORDER BY ordinal').all(book.id);
    if (sections.length) save.run(book.id, JSON.stringify(sections));
    return sections;
  }
  function revision(source, row) {
    const options = row ? JSON.parse(row.selection) : {};
    return source + ':' + (row?.revision || '') + (options.detectHeadings ? ':headings' : '') + (options.spaceHeadings ? ':space' : '')
      + (options.chapterTitles ? ':titles:' + createHash('sha256').update(JSON.stringify(options.chapterTitles)).digest('hex') : '');
  }

  // The simplified EPUB omits blank or manually skipped PDF pages. Its
  // selections still use the original pdf:N keys, never renumbered indices.
  const editableSections = (book, all) => book.format === 'pdf' ? all.filter(section => section.narratable) : all;
  function get(book, key) {
    const all = chapters(book), row = stored.get(book.id), source = sourceOf(all);
    const sections = editableSections(book, all);
    const saved = row ? JSON.parse(row.selection) : empty;
    const outdated = Boolean(row && row.source !== source && hasLocations(saved));
    const { start, end, sectionKeys, exclusions } = outdated ? empty : saved;
    const included = sectionKeys ?? ((row || book.format === 'pdf') && !outdated ? between(sections, start, end).map((section) => section.key) : null);
    const chosen = included ? new Set(included) : null;
    const current = key === undefined ? sections.find((section) => section.narratable && (!chosen || chosen.has(section.key))) || sections[0]
      : sections.find((section) => section.key === key);
    if (!current) throw new RequestError(422, 'Choose a readable section of this EPUB.');
    const content = new Map();
    const read = (key) => {
      if (!content.has(key)) content.set(key, text.get(book.id, key).text);
      return content.get(key);
    };
    const headings = book.format === 'pdf' ? ocrHeadingCandidates(read(current.key))
      : chapterHeadingCandidates(read(current.key), JSON.parse(structure.get(book.id, current.key).speechBlocks || '[]'), current.title);
    // Present saved audiobook boundaries as editable exclusions in their sections.
    const cuts = exclusions.filter((range) => !chosen || chosen.has(range.key));
    if (start?.offset > 0) cuts.push({ key: start.key, from: 0, to: start.offset });
    if (end && end.offset < read(end.key).length) cuts.push({ key: end.key, from: end.offset, to: read(end.key).length });
    return {
      state: 'ready', revision: revision(source, row), outdated,
      selection: {
        sectionKeys: included,
        exclusions: cuts.map((range) => ({ ...range, preview: read(range.key).slice(range.from, Math.min(range.to, range.from + 140)).trim() })),
        ...(saved.patterns?.length ? { patterns: saved.patterns } : {}),
        ...(saved.cleanup?.length ? { cleanup: saved.cleanup } : {}),
        ...(saved.detectHeadings ? { detectHeadings: true } : {}),
        ...(saved.spaceHeadings ? { spaceHeadings: true } : {}),
        ...(!outdated && saved.chapterTitles && { chapterTitles: saved.chapterTitles }),
        ...(saved.removeLinks ? { removeLinks: true } : {}),
      },
      sections: sections.map(({ key, title }) => ({ key, title })),
      section: { key: current.key, text: read(current.key), headings },
    };
  }

  function plan(book, sections, selection, onlyKey) {
    const keys = selection.sectionKeys && new Set(selection.sectionKeys);
    const exclusions = Map.groupBy(selection.exclusions, ({ key }) => key);
    const cleanup = selection.cleanup || [], match = patternMatcher(selection.patterns, selection.removeLinks);
    const included = new Map();
    for (const section of between(sections, selection.start, selection.end)) {
      if (onlyKey !== undefined && section.key !== onlyKey) continue;
      if (!section.narratable || keys && !keys.has(section.key)) continue;
      const first = selection.start?.key === section.key ? selection.start.offset : 0;
      const last = selection.end?.key === section.key ? selection.end.offset : null;
      const cuts = exclusions.get(section.key) || [];
      if (!first && last == null && !cuts.length && !cleanup.length && !selection.patterns?.length && !selection.removeLinks) { included.set(section.key, {}); continue; }
      const source = text.get(book.id, section.key).text;
      const masks = match(source);
      const value = maskMatches(source, masks);
      const ranges = keptRanges(value, first, last ?? value.length, cuts, cleanup);
      if (!ranges.length) continue;
      included.set(section.key, {
        ranges: ranges.length === 1 && ranges[0][0] === 0 && ranges[0][1] === value.length ? null : ranges,
        ...(masks.length ? { masks } : {}),
        cleanup: cleanup.filter((kind) => ranges.some(([from, to]) => value.slice(from, to).search(cleanupPatterns[kind]) !== -1)),
      });
    }
    return included;
  }

  function normalize(book, sections, body) {
    if (!body || !Array.isArray(body.exclusions)) throw new RequestError(422, 'Choose valid audiobook boundaries and exclusions.');
    if (body.detectHeadings !== undefined && typeof body.detectHeadings !== 'boolean')
      throw new RequestError(422, 'Choose whether to detect chapter headings.');
    if (body.spaceHeadings !== undefined && typeof body.spaceHeadings !== 'boolean')
      throw new RequestError(422, 'Choose whether to space chapter headings.');
    if (body.removeLinks !== undefined && typeof body.removeLinks !== 'boolean')
      throw new RequestError(422, 'Choose whether to remove hyperlinks.');
    const patterns = normalizePatterns(body.patterns ?? []);
    if (!patterns) throw new RequestError(422, 'Use up to 20 exclusion patterns of 100 characters each.');
    const { cleanup: requested = [] } = body;
    if (!Array.isArray(requested) || requested.some((kind) => typeof kind !== 'string' || !Object.hasOwn(cleanupPatterns, kind))) {
      throw new RequestError(422, 'Choose valid audiobook cleanup options.');
    }
    const cleanup = Object.keys(cleanupPatterns).filter((kind) => requested.includes(kind));
    const byKey = new Map(sections.map(({ key }, index) => [key, index])), cache = new Map();
    const requestedTitles = body.chapterTitles ?? {};
    if (typeof requestedTitles !== 'object' || Array.isArray(requestedTitles) || Object.keys(requestedTitles).some(key => !byKey.has(key)))
      throw new RequestError(422, 'Choose a valid location in the EPUB.');
    const chapterTitles = {};
    for (const { key } of sections) {
      if (!Object.hasOwn(requestedTitles, key)) continue;
      const range = requestedTitles[key];
      const heading = chapterTitleRange(text.get(book.id, key).text, range?.from, range?.to);
      if (!heading) throw new RequestError(422, 'Select a chapter title of up to 200 characters.');
      chapterTitles[key] = heading;
    }
    const { sectionKeys: requestedKeys = null } = body;
    if (requestedKeys != null && (!Array.isArray(requestedKeys) || !requestedKeys.length || requestedKeys.some((key) => !byKey.has(key)))) {
      throw new RequestError(422, 'Choose at least one section to include.');
    }
    const chosen = requestedKeys && new Set(requestedKeys);
    const sectionKeys = chosen && sections.filter(({ key }) => chosen.has(key)).map(({ key }) => key);
    function offset(key, value, end) {
      if (!byKey.has(key) || !Number.isSafeInteger(value) || value < 0) throw new RequestError(422, 'Choose a valid location in the EPUB.');
      if (!cache.has(key)) {
        const { text: source } = text.get(book.id, key);
        cache.set(key, { source, words: textWords(source, book.language) });
      }
      const { source, words } = cache.get(key);
      if (value > source.length) throw new RequestError(422, 'Choose a valid location in the EPUB.');
      let low = 0, high = words.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (words[middle].from < value) low = middle + 1; else high = middle;
      }
      const word = words[low - 1];
      if (word && word.to > value) return end ? word.to : word.from;
      return /[\uDC00-\uDFFF]/u.test(source[value] || '') ? value + (end ? 1 : -1) : value;
    }
    const point = (value, end) => value === null ? null : { key: value?.key, offset: offset(value?.key, value?.offset, end) };
    const start = point(body.start ?? null, false), end = point(body.end ?? null, true);
    if (chosen && (start || end)) throw new RequestError(422, 'Select text to exclude within the included sections.');
    if (start && end && (byKey.get(start.key) > byKey.get(end.key) || start.key === end.key && start.offset >= end.offset)) {
      throw new RequestError(422, 'Set the audiobook start before its end.');
    }
    const cuts = body.exclusions.map((entry) => {
      const { key, from, to } = entry || {};
      if (chosen && !chosen.has(key)) throw new RequestError(422, 'Exclusions must come from included sections.');
      if (!(from < to)) throw new RequestError(422, 'Select some text to exclude.');
      return { key, from: offset(key, from, false), to: offset(key, to, true) };
    }).sort((a, b) => byKey.get(a.key) - byKey.get(b.key) || a.from - b.from);
    const exclusions = [];
    for (const cut of cuts) {
      const previous = exclusions.at(-1);
      if (previous?.key === cut.key && cut.from <= previous.to) previous.to = Math.max(previous.to, cut.to);
      else exclusions.push(cut);
    }
    return { start, end, exclusions, ...(sectionKeys && sectionKeys.length !== sections.length ? { sectionKeys } : {}),
      ...(patterns.length ? { patterns } : {}), ...(cleanup.length ? { cleanup } : {}),
      ...(Object.keys(chapterTitles).length && { chapterTitles }),
      ...(body.detectHeadings ? { detectHeadings: true } : {}), ...(body.removeLinks ? { removeLinks: true } : {}),
      ...(body.spaceHeadings ? { spaceHeadings: true } : {}) };
  }

  return {
    get,
    readerOptions(book) {
      const row = stored.get(book.id);
      if (!row) return {};
      const { removeLinks, spaceHeadings, patterns, sectionKeys, start, end, chapterTitles } = JSON.parse(row.selection);
      const options = { ...(removeLinks ? { removeLinks: true } : {}), ...(spaceHeadings ? { spaceHeadings: true } : {}) };
      if (spaceHeadings && chapterTitles && row.source === sourceOf(chapters(book))) options.chapterTitles = chapterTitles;
      if (patterns?.length) {
        // Never apply a saved subset to different pages after a re-import.
        const sections = (sectionKeys || start || end) && chapters(book);
        if (sections && row.source !== sourceOf(sections)) return options;
        const keys = sectionKeys || (sections && between(sections, start, end).map(section => section.key));
        options.epubPatterns = { patterns, ...(keys ? { sectionKeys: keys } : {}) };
      }
      return options;
    },
    analysisRevision: (book) => textRevision.get(book.id)?.revision || '',
    // Manual corrections preserve page IDs. Only carry offsets across when
    // their own page is unchanged. Otherwise the editor asks for review.
    reconcilePageEdits(book, before) {
      const row = stored.get(book.id);
      if (!row || row.source !== sourceOf(before)) return;
      const selection = JSON.parse(row.selection);
      if (!hasLocations(selection)) return;
      const after = chapters(book);
      const pages = new Map(after.map(page => [page.key, page]));
      if (selection.sectionKeys?.some(key => !pages.get(key)?.narratable)) return;
      const old = new Map(before.map(page => [page.key, page.digest]));
      const titles = Object.keys(selection.chapterTitles || {}).map(key => ({ key }));
      for (const point of [selection.start, selection.end, ...selection.exclusions, ...titles]) {
        if (point && (!pages.has(point.key) || old.get(point.key) !== pages.get(point.key).digest)) return;
      }
      db.prepare('UPDATE epub_narration SET source=? WHERE book=?').run(sourceOf(after), book.id);
    },
    *outdatedAnalyses() {
      const rows = db.prepare(`SELECT n.book,n.source,n.selection FROM epub_narration n JOIN analyses a ON a.book=n.book
        WHERE a.state='ready' AND a.textVersion=1`).all();
      for (const row of rows) {
        if (hasLocations(JSON.parse(row.selection)) && row.source !== sourceOf(chapters({ id: row.book }))) yield row.book;
      }
    },
    applySettings(book, changes) {
      // Only portable options may cross book boundaries. Never take chapter
      // IDs, text ranges, or a revision from another book in the selection.
      const options = ['spaceHeadings', 'removeLinks', 'detectHeadings', ...Object.keys(cleanupPatterns)];
      if (!changes || !Object.keys(changes).length || Object.keys(changes).some(key =>
        !options.includes(key) && !['patterns', 'addPatterns'].includes(key)) ||
        changes.patterns !== undefined && changes.addPatterns !== undefined)
        throw new RequestError(422, 'Choose valid audiobook cleanup options.');
      const sections = chapters(book), row = stored.get(book.id), source = sourceOf(sections);
      const saved = row ? JSON.parse(row.selection) : empty;
      if (row && row.source !== source && hasLocations(saved))
        throw new RequestError(409, 'The EPUB text changed. Choose sections and exclusions again.');
      const body = { ...saved, revision: revision(source, row) };
      const cleanup = new Set(saved.cleanup);
      for (const key of options) {
        if (!Object.hasOwn(changes, key)) continue;
        if (typeof changes[key] !== 'boolean') throw new RequestError(422, 'Choose valid audiobook cleanup options.');
        if (!Object.hasOwn(cleanupPatterns, key)) body[key] = changes[key];
        else if (changes[key]) cleanup.add(key);
        else cleanup.delete(key);
      }
      body.cleanup = [...cleanup];
      if (changes.patterns !== undefined || changes.addPatterns !== undefined) {
        const patterns = normalizePatterns(changes.patterns ?? changes.addPatterns);
        if (!patterns) throw new RequestError(422, 'Use up to 20 exclusion patterns of 100 characters each.');
        body.patterns = changes.addPatterns ? [...new Set([...(saved.patterns || []), ...patterns])] : patterns;
      }
      this.save(book, body, false);
    },
    save(book, body, returnPreview = true) {
      const sections = chapters(book), row = stored.get(book.id), source = sourceOf(sections);
      if (body?.revision !== revision(source, row)) throw new RequestError(409, 'This EPUB or its audiobook settings changed. Reopen the editor.');
      const selection = normalize(book, editableSections(book, sections), body);
      if (!plan(book, sections, selection).size) throw new RequestError(422, 'Keep some readable text for audio and analysis.');
      const value = JSON.stringify(selection);
      if (row?.source !== source || row.selection !== value) {
        // Only text edits should invalidate vocabulary analysis and the chapter list.
        const previous = row ? JSON.parse(row.selection) : empty;
        const spokenText = ({ detectHeadings, spaceHeadings, chapterTitles, ...content }) => JSON.stringify(content);
        const unchanged = (!row || row.source === source) && spokenText(selection) === spokenText(previous);
        const textRevision = unchanged ? row?.revision || '' : randomUUID();
        db.prepare(`INSERT INTO epub_narration(book,source,revision,selection) VALUES(?,?,?,?) ON CONFLICT(book) DO UPDATE SET
          source=excluded.source,revision=excluded.revision,selection=excluded.selection`).run(book.id, source, textRevision, value);
      }
      if (returnPreview) return get(book);
    },
    forBook(book, sections, { reportOutdated = false, onlyKey } = {}) {
      const row = stored.get(book.id);
      if (!row) return null;
      const { spaceHeadings, chapterTitles, ...selection } = JSON.parse(row.selection);
      if (selection.detectHeadings && chapterTitles) selection.chapterTitles = chapterTitles;
      const hasOffsets = hasLocations(selection);
      if (!hasOffsets && !selection.cleanup?.length && !selection.patterns?.length && !selection.detectHeadings && !selection.removeLinks) return null;
      sections ||= chapters(book);
      if (hasOffsets && row.source !== sourceOf(sections)) {
        const error = 'The EPUB text changed. Open Choose audiobook text to review and save the selection.';
        if (reportOutdated) return { error, included: new Map() };
        throw new RequestError(409, error);
      }
      const included = plan(book, sections, selection, onlyKey);
      for (const [key, title] of Object.entries(selection.chapterTitles || {})) {
        if (included.has(key)) included.get(key).chapterTitle = title;
      }
      return { key: JSON.stringify(selection), included, detectHeadings: selection.detectHeadings };
    },
  };
}
