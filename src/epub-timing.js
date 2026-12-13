import { $, $$, api, element, message } from './ui.js';
import { audioSyncTime as clock } from './audio-sync-time.js';

function wordAtTime(words, time) {
  let low = 0, high = words.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (words[mid][2] <= time) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

export function adjustEpubTiming({ saved }) {
  const field = (name) => $('#epub-timing-' + name);
  const dialog = field('dialog'), form = field('form'), section = form.elements.section;
  const text = field('text'), audio = field('audio'), jump = field('jump'), save = field('save');
  const play = field('play'), preview = field('preview'), slider = field('seek'), speed = field('speed');
  const points = field('points'), reset = field('reset'), undo = field('undo'), follow = field('follow');
  const nudges = $$('[data-epub-nudge]', form);
  let editor, frame, pressed;

  function selectedWord() { return editor?.section?.words[editor.selected]; }
  function previewReady() {
    return Boolean(editor?.section && audio.readyState > 0 && audio.getAttribute('src') === editor.url);
  }
  function controls() {
    const word = selectedWord(), pending = editor?.pending, hasSection = Boolean(editor?.section);
    const ready = previewReady() && !pending;
    field('controls').hidden = field('player').hidden = !hasSection;
    recording.disabled = Boolean(pending);
    section.disabled = !hasSection || pending;
    text.inert = Boolean(pending);
    for (const button of [play, preview, slider, speed, follow, ...nudges]) button.disabled = !ready;
    jump.disabled = save.disabled = !ready || !word;
    undo.disabled = !hasSection || pending || !editor.history.length;
    reset.disabled = !hasSection || pending || !editor.section.points.length;
    for (const button of points.querySelectorAll('button:not([data-unavailable])')) button.disabled = Boolean(pending);
    field('word').textContent = word ? editor.section.text.slice(word[0], word[1]) : '';
    field('word-time').textContent = word ? clock(word[2] - editor.section.start) : '';
  }
  function reveal(index) {
    const node = editor.buttons[index];
    if (!node) return;
    const box = text.getBoundingClientRect(), word = node.getBoundingClientRect();
    if (word.top < box.top + 5 || word.bottom > box.bottom - 5)
      text.scrollTop += word.top - box.top - (box.height - word.height) / 2;
  }
  function select(index) {
    if (editor.selected >= 0) {
      const previous = editor.buttons[editor.selected];
      previous.setAttribute('aria-pressed', 'false'); previous.tabIndex = -1;
    }
    editor.selected = index;
    editor.buttons[index].setAttribute('aria-pressed', 'true');
    editor.buttons[index].tabIndex = 0;
    controls();
  }
  function renderText() {
    const { words, text: source } = editor.section;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    editor.buttons = words.map(([from, to], index) => {
      const button = element('button', '', source.slice(from, to));
      button.type = 'button'; button.dataset.index = index;
      button.tabIndex = -1; button.setAttribute('aria-pressed', 'false');
      fragment.append(source.slice(cursor, from), button);
      cursor = to;
      return button;
    });
    fragment.append(source.slice(cursor));
    text.replaceChildren(fragment);
    text.scrollTop = 0;
  }
  function seek(time) {
    if (!previewReady() || !Number.isFinite(time)) return;
    const { start, end } = editor.section;
    audio.currentTime = Math.max(start, Math.min(audio.duration, end - .001, time));
    updatePlayhead();
  }
  function stop(restore = false) {
    const mark = editor.preview;
    editor.preview = undefined;
    audio.pause();
    if (restore && mark != null) seek(mark);
  }
  function updatePlayhead() {
    if (!previewReady()) return;
    const { words, start, end } = editor.section;
    const time = audio.currentTime;
    if (editor.preview != null && (time >= Math.min(end, editor.preview + 1.5) || audio.ended)) return stop(true);
    if (!audio.paused && time >= end) { stop(); seek(end); return; }
    slider.value = time - start;
    const label = clock(Math.max(0, Math.min(time, end) - start));
    if (field('playhead').textContent !== label) field('playhead').textContent = label;
    const index = wordAtTime(words, time);
    if (index !== editor.playing) {
      editor.buttons[editor.playing]?.removeAttribute('aria-current');
      editor.playing = index;
      editor.buttons[index]?.setAttribute('aria-current', 'true');
      if (editor.follow) reveal(index);
    }
  }
  function tick() {
    updatePlayhead();
    if (editor && !audio.paused) frame = requestAnimationFrame(tick);
  }
  async function startPlayback() {
    const current = editor;
    try { await audio.play(); }
    catch (error) {
      if (editor === current && error.name !== 'AbortError') {
        stop(true); message('#epub-timing-error', error.message);
      }
    }
  }
  function renderPoints() {
    const { points: values, needsReview, words } = editor.section;
    const indices = new Map(words.map(([from], index) => [from, index]));
    for (const button of editor.marked) button.removeAttribute('data-saved');
    editor.marked = [];
    points.replaceChildren(...values.map(({ from, time }) => {
      const row = element('li', 'timing-row'), index = indices.get(from);
      const button = editor.buttons[index];
      if (button) { button.dataset.saved = ''; editor.marked.push(button); }
      const excerpt = element('button', 'button quiet', (button?.textContent || '…') + ' · ' + clock(time - editor.section.start));
      excerpt.setAttribute('data-user-content', ''); excerpt.dir = 'auto'; excerpt.type = 'button';
      if (!button) { excerpt.disabled = true; excerpt.dataset.unavailable = ''; }
      excerpt.addEventListener('click', () => {
        stop(); select(index); seek(time); reveal(index); field('saved').open = false;
      });
      const remove = element('button', 'button quiet', 'Remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove sync point at ' + clock(time - editor.section.start));
      remove.addEventListener('click', () => void savePoints(values.filter((point) => point.from !== from)));
      row.append(excerpt, remove);
      return row;
    }));
    field('saved').hidden = !values.length;
    field('count').textContent = '(' + values.length + ')';
    if (needsReview) field('saved').open = true;
    message('#epub-timing-review', needsReview ? 'The section was synced again. Review its saved points or restore automatic timing.' : '');
    controls(); updatePlayhead();
  }

  async function load(key, position = {}) {
    const current = editor;
    if (!current || current.pending) return;
    current.pending = true; controls();
    message('#epub-timing-error'); message('#epub-timing-status', 'Loading section timing…');
    try {
      const query = key ? '?' + new URLSearchParams({ key }) : '';
      const data = await api(current.path + query, { signal: current.controller.signal });
      if (current !== editor) return;
      Object.assign(current, data, { selected: -1, playing: -1, history: [], marked: [], follow: true });
      section.replaceChildren(...data.sections.map(({ key: value, title }) => new Option(title, value)));
      section.value = data.section.key;
      const { words, start, end } = data.section;
      const index = words.findIndex(([from, to]) => from <= position.from && position.from < to);
      const time = position.time >= start && position.time < end ? position.time : words[index]?.[2] ?? start;
      slider.max = end - start; slider.value = time - start;
      field('end').textContent = clock(end - start);
      field('playhead').textContent = clock(time - start);
      field('saved').open = false;
      renderText();
      select(index >= 0 ? index : Math.max(0, wordAtTime(words, time)));
      if (audio.getAttribute('src') !== data.url || !previewReady()) {
        current.previewTime = time;
        audio.src = data.url;
      } else seek(time);
      message('#epub-timing-status');
      renderPoints(); reveal(current.selected);
    } catch (error) {
      if (current !== editor) return;
      if (!current.section && key && [409, 422].includes(error.status)) {
        current.pending = false;
        return await load();
      }
      section.value = current.section?.key ?? '';
      message('#epub-timing-status'); message('#epub-timing-error', error.message);
    } finally { if (current === editor) { current.pending = false; controls(); } }
  }

  async function savePoints(values, undoing = false) {
    const current = editor;
    if (!current?.section || current.pending) return;
    stop(true);
    const previous = current.section.points;
    current.pending = true; controls();
    message('#epub-timing-error'); message('#epub-timing-status', 'Saving audio sync…');
    try {
      const data = await api(current.path, { method: 'PUT', body: {
        revision: current.revision, key: current.section.key, points: values,
      } });
      if (current === editor) {
        if (undoing) current.history.pop();
        else if (data.revision !== current.revision && !current.section.needsReview) current.history.push(previous);
        Object.assign(current, data); renderPoints();
        message('#epub-timing-status', values.length ? 'Audio sync saved.' : 'Automatic timing restored for this section.');
      }
      saved(current.book);
    } catch (error) {
      if (current === editor) { message('#epub-timing-status'); message('#epub-timing-error', error.message); }
    } finally { if (current === editor) { current.pending = false; controls(); } }
  }

  section.addEventListener('change', () => { stop(); void load(section.value); });
  for (const type of ['wheel', 'touchmove']) text.addEventListener(type, () => { editor.follow = false; }, { passive: true });
  text.addEventListener('pointerdown', (event) => {
    // Use the contact time, not the later click. A scroll never commits a selection.
    pressed = { target: event.target, time: audio.currentTime };
  });
  text.addEventListener('pointercancel', () => { pressed = undefined; });
  text.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target || !editor || editor.pending) return;
    const time = event.detail && pressed?.target === target ? pressed.time : audio.currentTime;
    pressed = undefined;
    stop(); editor.follow = false; select(Number(target.dataset.index)); seek(time);
    message('#epub-timing-status'); message('#epub-timing-error');
  });
  text.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const index = editor.selected + (event.key === 'ArrowRight' ? 1 : -1);
    if (editor.buttons[index]) { stop(); select(index); editor.buttons[index].focus(); }
  });
  audio.addEventListener('loadedmetadata', () => {
    if (!previewReady()) return;
    audio.playbackRate = Number(speed.value);
    seek(editor.previewTime ?? editor.section.start);
    editor.previewTime = undefined; controls();
  });
  audio.addEventListener('play', () => {
    play.textContent = 'Pause'; cancelAnimationFrame(frame); tick();
  });
  audio.addEventListener('pause', () => {
    play.textContent = 'Play'; cancelAnimationFrame(frame); updatePlayhead();
  });
  audio.addEventListener('timeupdate', updatePlayhead);
  audio.addEventListener('error', () => { if (dialog.open) message('#epub-timing-error', 'The audiobook preview could not be loaded.'); });
  speed.addEventListener('change', () => { audio.playbackRate = Number(speed.value); });
  play.addEventListener('click', () => {
    if (!audio.paused) return stop(true);
    if (audio.currentTime >= editor.section.end - .001) seek(editor.section.start);
    editor.follow = true; reveal(editor.playing);
    void startPlayback();
  });
  preview.addEventListener('click', () => {
    if (editor.preview != null) return stop(true);
    editor.preview = audio.currentTime;
    editor.follow = false; reveal(editor.selected);
    seek(editor.preview - 1.5); void startPlayback();
  });
  slider.addEventListener('input', () => {
    stop(); editor.follow = true; seek(editor.section.start + Number(slider.value));
  });
  follow.addEventListener('click', () => { editor.follow = true; reveal(Math.max(0, editor.playing)); });
  jump.addEventListener('click', () => { stop(); seek(selectedWord()[2]); reveal(editor.selected); });
  for (const button of nudges) button.addEventListener('click', () => {
    stop(true); seek(audio.currentTime + Number(button.dataset.epubNudge));
  });
  undo.addEventListener('click', () => void savePoints(editor.history.at(-1), true));
  reset.addEventListener('click', () => void savePoints([]));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const word = selectedWord();
    if (!word || save.disabled) return;
    const { start, end, points: values } = editor.section, time = editor.preview ?? audio.currentTime;
    if (time < start || time >= end) return message('#epub-timing-error', 'Move the playhead to a time within this section’s audio.');
    void savePoints([...values.filter(({ from }) => from !== word[0]), { from: word[0], time }]);
  });
  const recording = field('recording'), uploads = field('uploads');
  function openRecording(id, position = {}) {
    if (editor.pending) return;
    if (editor.section) stop();
    editor.section = undefined;
    editor.path = editor.base + '/' + encodeURIComponent(id);
    void load(position.key, position);
  }
  recording.addEventListener('change', () => openRecording(recording.value));
  async function findRecordings(current, preferred, position) {
    const signal = current.controller.signal;
    message('#epub-timing-status', 'Loading recordings…');
    message('#epub-timing-error');
    try {
      const data = await api(current.base, { signal });
      if (current !== editor) return;
      const { recordings, uploads: files = [] } = data;
      uploads.replaceChildren(); uploads.hidden = true;
      if (recordings.length) {
        const selected = recordings.find(item => item.id === preferred) || recordings[0];
        recording.replaceChildren(...recordings.map(({ name, created, duration, id }) =>
          new Option((name || new Date(created).toLocaleString()) + ' · ' + Math.ceil(duration / 60) + ' min', id)));
        recording.value = selected.id;
        recording.hidden = recordings.length === 1 && (!preferred || preferred === selected.id);
        // The reader's clock and section offsets only belong to that recording.
        openRecording(selected.id, selected.id === preferred ? position : {});
        return;
      }
      const working = data.pending || files.some(file => ['queued', 'syncing', 'assembling'].includes(file.state));
      message('#epub-timing-status', working ? 'Preparing audio and word timings…' : files.length
        ? 'Sync your existing recording with this EPUB before adjusting individual words.'
        : data.hasAudio ? 'The existing audio does not match this edition. Check the recording in Analysis & audio.'
        : 'No complete recording found. Add an audiobook in Analysis & audio.');
      if (working) {
        current.poll = setTimeout(() => void findRecordings(current, preferred, position), 4000);
        return;
      }
      uploads.hidden = !files.length;
      for (const file of files) {
        const label = element('span', '', file.name);
        label.dir = 'auto'; label.dataset.userContent = '';
        const sync = element('button', 'button secondary', 'Sync with book');
        sync.type = 'button';
        sync.addEventListener('click', async () => {
          uploads.inert = true;
          try {
            await api('/api/books/' + encodeURIComponent(current.book.id) + '/recordings/' + encodeURIComponent(file.id) + '/sync', { method: 'POST', body: {} });
            if (current === editor) void findRecordings(current, file.id, {});
          } catch (error) {
            if (current === editor) message('#epub-timing-error', error.message);
          } finally { uploads.inert = false; }
        });
        uploads.append(label, sync);
      }
    } catch (error) {
      if (current === editor) { message('#epub-timing-status'); message('#epub-timing-error', error.message); }
    }
  }
  function clearEditor() {
    cancelAnimationFrame(frame); pressed = undefined; text.replaceChildren(); points.replaceChildren();
    clearTimeout(editor?.poll);
    editor?.controller.abort(); editor = undefined;
    recording.hidden = uploads.hidden = true;
    if (audio.hasAttribute('src')) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
  }
  dialog.addEventListener('close', () => { if (!dialog.open) clearEditor(); });
  return { open(book, active, position = {}) {
    if (dialog.open) return;
    clearEditor(); controls();
    dialog.showModal();
    editor = { book, base: '/api/books/' + encodeURIComponent(book.id) + '/epub-timing', controller: new AbortController() };
    const key = active?.segments?.some(({ key }) => key === position.key) ? position.key : undefined;
    void findRecordings(editor, active?.id, key ? position : {});
  } };
}
