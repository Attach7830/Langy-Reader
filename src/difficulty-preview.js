import { $, api } from './ui.js';
import { interfaceLanguage, translateUI } from './i18n.js';
import { languageName } from './settings.js';

export function difficultyPreview(request = api) {
  const panel = $('#difficulty'), graph = $('#difficulty-graph'), note = $('#difficulty-note');
  const language = $('#difficulty-language'), cursor = $('#difficulty-cursor');
  const bars = $('path', graph), marker = $('rect', graph);
  const label = $('#difficulty-location'), value = $('#difficulty-value');
  let pending, key, book, sections = [], points = [];

  function reset() {
    pending?.abort(); pending = key = book = undefined;
    sections = []; points = [];
    panel.hidden = graph.hidden = language.hidden = true;
    note.textContent = label.textContent = value.textContent = '';
    language.replaceChildren();
  }

  function inspect() {
    const index = Number(cursor.value), point = points[index], section = sections[index];
    if (!section) return;
    const width = 1000 / sections.length;
    const unit = translateUI(book.format === 'pdf' ? 'Page' : 'Section');
    const position = unit + ' ' + section.number;
    const name = book.format === 'pdf' || section.title === 'Section ' + section.number ? '' : section.title;
    label.textContent = name ? position + ' · ' + name : position;
    label.setAttribute('data-user-content', '');
    label.title = label.textContent;
    const fmt = new Intl.NumberFormat(interfaceLanguage());
    const percent = new Intl.NumberFormat(interfaceLanguage(), { style: 'percent', maximumFractionDigits: 1 });
    value.textContent = point ? fmt.format(point.unseen) + ' / ' + fmt.format(point.total) + ' · ' + percent.format(point.unseen / point.total) : '—';
    cursor.setAttribute('aria-valuetext', label.textContent + ' · ' + value.textContent);
    marker.setAttribute('x', Math.max(0, Math.min(1000 - Math.max(3, width), (index + .5) * width - Math.max(3, width) / 2)));
    marker.setAttribute('width', Math.max(3, width));
  }

  function draw() {
    points = sections.map(row => row.byLanguage.find(item => item.language === language.value));
    const first = points.findIndex(Boolean);
    if (first < 0) { reset(); return; }
    const unit = points[first].unit;
    note.textContent = unit === 'characters' ? 'Share of distinct Han characters you haven’t seen in Langy. Tap or drag to explore.'
      : unit === 'word forms' ? 'Share of distinct word forms you haven’t seen in Langy. Tap or drag to explore.'
        : 'Share of distinct base words you haven’t seen in Langy. Tap or drag to explore.';
    // One SVG path keeps even long scans lightweight. Missing data is a gap,
    // while a section with 0% unseen has a small baseline tick.
    const width = 1000 / points.length, gap = Math.min(width * .15, 6);
    const barWidth = Math.min(90, width - gap);
    bars.setAttribute('d', points.map((point, i) => {
      if (!point) return '';
      const height = Math.max(1.5, 100 * point.unseen / point.total);
      return 'M' + ((i + .5) * width - barWidth / 2) + ' 100v-' + height + 'h' + barWidth + 'v' + height + 'Z';
    }).join(''));
    cursor.max = String(points.length - 1);
    cursor.value = String(first);
    cursor.disabled = points.length < 2;
    graph.hidden = false;
    inspect();
  }

  cursor.addEventListener('input', inspect);
  language.addEventListener('change', draw);

  async function show(selected, analysis, offline) {
    if (offline || selected.l1Folder || analysis.nativeExcluded || analysis.state !== 'ready') {
      reset();
      return;
    }
    // Repeated audio polls shouldn't reload the graph or reset the selection.
    const next = JSON.stringify([selected.id, analysis.chapterVersion, analysis.vocabulary?.languages]);
    if (next === key) return;
    reset();
    key = next; book = selected;
    panel.hidden = false;
    note.textContent = 'Loading vocabulary…';
    const controller = pending = new AbortController();
    try {
      const data = await request('/api/books/' + encodeURIComponent(book.id) + '/vocabulary/difficulty', { signal: controller.signal });
      if (pending !== controller) return;
      sections = data.sections;
      const languages = new Set(sections.flatMap(row => row.byLanguage.map(item => item.language)));
      if (!languages.size) { panel.hidden = true; return; }
      language.replaceChildren(...[...languages].map(code => new Option(languageName(code), code)));
      if (languages.has(book.language)) language.value = book.language;
      language.hidden = languages.size < 2;
      draw();
    } catch {
      if (pending === controller) {
        note.textContent = 'Vocabulary could not be loaded.';
        key = undefined;
      }
    }
  }
  return { reset, show };
}
