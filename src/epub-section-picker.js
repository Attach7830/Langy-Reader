import { $, element } from './ui.js';

// The book-wide selection is independent of the one section being previewed.
export function epubSectionPicker(choose) {
  const button = $('#epub-scope'), count = $('#epub-count'), panel = $('#epub-sections');
  const controls = $('#epub-narration-section-tools'), list = $('#epub-checklist');
  const search = $('#epub-section-search'), empty = $('#epub-no-results');
  const all = $('#epub-narration-all'), done = $('#epub-section-done');
  let boxes = [], anchor;

  function expand(open) {
    panel.hidden = !open;
    controls.hidden = open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      search.value = '';
      filter();
    }
  }
  function filter() {
    const query = search.value.toLocaleLowerCase().trim();
    let visible = 0;
    for (const row of list.children) {
      row.hidden = !row.textContent.toLocaleLowerCase().includes(query);
      if (!row.hidden) visible++;
    }
    empty.hidden = visible > 0;
    list.scrollTop = 0;
    anchor = undefined;
  }
  button.addEventListener('click', () => expand(panel.hidden));
  done.addEventListener('click', () => { expand(false); button.focus(); });
  search.addEventListener('input', filter);
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter') event.preventDefault();
  });
  all.addEventListener('change', () => {
    anchor = undefined;
    choose(all.checked ? boxes.map(box => box.value) : []);
  });
  list.addEventListener('click', event => {
    const box = event.target;
    if (box.type !== 'checkbox') return;
    const index = boxes.indexOf(box);
    if (event.shiftKey && anchor !== undefined) {
      for (let i = Math.min(anchor, index); i <= Math.max(anchor, index); i++) {
        if (!boxes[i].parentElement.hidden) boxes[i].checked = box.checked;
      }
    } else anchor = index;
    choose(boxes.filter(item => item.checked).map(item => item.value));
  });

  return {
    expand,
    list(sections) {
      if (boxes.length === sections.length && sections.every(({ key, title }, i) =>
        boxes[i].value === key && boxes[i].parentElement.textContent === title)) return;
      const rows = sections.map(({ key, title }) => {
        const row = element('label'), name = element('span', '', title);
        name.dir = 'auto';
        name.setAttribute('data-user-content', '');
        const box = element('input');
        box.type = 'checkbox'; box.value = key;
        row.append(box, name);
        return row;
      });
      list.replaceChildren(...rows);
      boxes = rows.map(row => row.firstChild);
    },
    update(keys) {
      for (const box of boxes) box.checked = keys.has(box.value);
      all.checked = Boolean(boxes.length && boxes.length === keys.size);
      all.indeterminate = Boolean(keys.size && !all.checked);
      count.textContent = boxes.length ? keys.size + ' / ' + boxes.length : '';
    },
    enable(ready, chosen) {
      list.disabled = search.disabled = all.disabled = !ready;
      button.disabled = done.disabled = !ready || !chosen;
      if (ready && !chosen && panel.hidden) expand(true);
    },
  };
}
