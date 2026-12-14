import { $, api, message } from './ui.js';
import { canTranslateTo, preferredTranslation } from '../shared/translation-targets.js';
import { translateUI } from './i18n.js';

export function translationSettings() {
  const panel = $('#translation-connection'), enabled = $('#translation-enabled'), members = $('#translation-members');
  const url = $('#translation-url'), model = $('#translation-model'), endpoint = '/api/settings/translation';
  let config, pending, epoch = 0;
  return {
    reset() { epoch++; config = pending = null; panel.hidden = true; },
    async load() {
      if (config || pending) return;
      const visit = epoch;
      pending = api(endpoint);
      try {
        const value = await pending;
        if (visit !== epoch || value.managed) return;
        config = value;
        enabled.checked = config.enabled;
        members.checked = config.members;
        url.value = config.baseUrl;
        model.value = config.model;
        panel.hidden = false;
      } catch (error) {
        if (visit === epoch) message('#settings-error', error.message);
      } finally { if (visit === epoch) pending = null; }
    },
    async save() {
      if (!config) return;
      const body = { enabled: enabled.checked, members: members.checked, baseUrl: url.value.trim(), model: model.value.trim() };
      if (Object.keys(body).some(key => body[key] !== config[key])) {
        config = await api(endpoint, { method: 'PUT', body });
        window.dispatchEvent(new CustomEvent('langy-library-changed'));
      }
    },
  };
}

export function translationPanel(dialog, refresh, { readLink, openSource, setSentences }) {
  const tab = $('#learning-tab-translations'), status = $('#translation-status'), target = $('#translation-target');
  const options = $('#translation-options'), audio = $('#translation-audio'), sample = $('#translation-sample');
  const link = $('#translation-open'), start = $('#translation-start'), preview = $('#translation-preview');
  const copy = $('#translation-copy-start'), read = $('#translation-read'), original = $('#translation-source');
  const busy = job => ['queued', 'running', 'importing'].includes(job?.state);
  let book, data, names, loaded, endpoint, controller, timer;
  function stop() {
    clearTimeout(timer);
    controller?.abort();
  }
  function progress(job) {
    if (!job) return '';
    const label = job.state === 'queued' ? 'Queued' : busy(job) ? 'In progress' : 'Completed';
    return [names.of(job.target), job.error || translateUI(label), job.complete + ' / ' + job.total].join(' · ');
  }
  function selection(resetAudio = false) {
    const { jobs, sentenceTranslations, languages } = data;
    const current = sentenceTranslations.find(item => item.target === target.value);
    const job = jobs.find(item => item.target === target.value);
    const canReuse = Boolean(!current && job?.output);
    $('#translation-reuse').hidden = !canReuse;
    $('#sentence-status').textContent = progress(current);
    $('#translation-copy-status').textContent = progress(job);
    link.hidden = !job?.output;
    if (job?.output) link.href = '#read/' + encodeURIComponent(job.output);
    else link.removeAttribute('href');
    read.hidden = !current || (current.state === 'error' && !current.complete);
    read.href = readLink(book) + '/sentences' + (sentenceTranslations.length > 1 ? '/' + encodeURIComponent(target.value) : '');
    start.disabled = !data.enabled || busy(current) || !target.value ||
      (!languages.includes(target.value) && target.value !== data.native) || !canTranslateTo(book, target.value);
    start.hidden = busy(current);
    start.classList.toggle('primary', read.hidden);
    start.classList.toggle('secondary', !read.hidden);
    start.textContent = translateUI(current?.state === 'error' ? 'Retry' : current?.state === 'ready'
      ? 'Refresh sentence translations' : canReuse ? 'Link existing translation' : 'Generate translation');
    if (resetAudio) audio.checked = Boolean(job?.audio && busy(job));
    copy.disabled = preview.disabled = !data.enabled || busy(job) || !languages.includes(target.value) || target.value === data.source;
    audio.disabled = copy.disabled || !['en','es','pt','zh','fr','it','hi','ja'].includes(target.value.split('-')[0]);
    if (audio.disabled) audio.checked = false;
  }
  function render(result) {
    const { enabled, languages, native } = result;
    const sentenceTranslations = result.sentenceTranslations ?? [result.sentences].filter(Boolean);
    const jobs = result.jobs ?? [result.job].filter(Boolean);
    const finished = jobs.some(job => job.output && data?.jobs.some(old => old.id === job.id && busy(old)));
    const first = !data;
    data = { ...result, sentenceTranslations, jobs };
    original.hidden = !data.original;
    $('#translation-setup').hidden = enabled;
    options.hidden = !enabled && !sentenceTranslations.length && !jobs.length;
    $('#translation-copy').hidden = !enabled && !jobs.length;
    $('#sentence-options').hidden = Boolean(book.l1Folder);
    $('#sentence-limited').hidden = !book.l1Folder;
    const selected = target.value;
    const saved = [...sentenceTranslations, ...jobs];
    const codes = [...new Set([...(enabled ? [...languages, native].filter(code => canTranslateTo(book, code)) : []),
      ...saved.map(item => item.target)])];
    names = new Intl.DisplayNames(document.documentElement.lang || 'en', { type: 'language' });
    const choices = codes.map(code => {
      const job = saved.find(item => item.target === code);
      const state = !job ? '' : job.state === 'ready' ? ' ✓' : ' · ' + translateUI(job.state === 'error' ? 'Retry' : 'In progress');
      const option = new Option(names.of(code) + state, code);
      option.dataset.userContent = '';
      return option;
    });
    if (choices.length !== target.options.length || choices.some((choice, i) =>
      choice.value !== target.options[i].value || choice.text !== target.options[i].text)) target.replaceChildren(...choices);
    target.value = [selected, native, preferredTranslation(saved, native)?.target, 'en'].find(code => codes.includes(code)) || codes[0] || '';
    target.disabled = !codes.length;
    if (first) $('#translation-copy').open = jobs.some(job => job.target === target.value && busy(job));
    setSentences(book.id, preferredTranslation(sentenceTranslations, native), sentenceTranslations);
    if (finished) void refresh().catch(() => {});
    selection(first);
  }
  async function request(action = '') {
    stop();
    controller = new AbortController();
    const { signal } = controller;
    const posting = Boolean(action);
    if (posting || !data) status.textContent = translateUI('Loading…');
    options.inert = posting;
    try {
      const sentences = action === 'sentences';
      const url = endpoint + (sentences ? 'sentence-translations' : action === 'preview' ? 'translation/preview' : 'translation');
      const body = action === 'epub' ? { target: target.value, mode: 'epub', autoAudiobook: audio.checked } : { target: target.value };
      const result = await api(url, posting ? { signal, method: 'POST', body } : { signal });
      if (signal.aborted) return;
      status.textContent = '';
      if (action === 'preview') {
        $('#translation-original').textContent = result.original;
        $('#translation-result').textContent = result.translated;
        sample.hidden = false;
      } else if (sentences) {
        render({ ...data, sentenceTranslations: [result, ...data.sentenceTranslations.filter(item => item.target !== result.target)] });
        window.dispatchEvent(new CustomEvent('langy-processes-changed'));
      } else render(result);
    } catch (error) {
      if (!signal.aborted) { loaded = false; status.textContent = error.message; }
    } finally {
      if (!signal.aborted) {
        options.inert = false;
        if (data?.jobs.some(busy) || data?.sentenceTranslations.some(busy)) timer = setTimeout(() => void request(), 2000);
      }
    }
  }
  target.addEventListener('change', () => { sample.hidden = true; selection(true); });
  preview.addEventListener('click', () => void request('preview'));
  start.addEventListener('click', () => void request('sentences'));
  copy.addEventListener('click', () => void request('epub'));
  original.addEventListener('click', () => openSource(data.original));
  for (const anchor of [read, link]) anchor.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open) stop(); });
  return {
    load() {
      if (tab.hidden || loaded) return;
      loaded = true;
      void request();
    },
    show(current, available) {
      stop();
      book = current;
      endpoint = '/api/books/' + encodeURIComponent(book.id) + '/';
      tab.hidden = !available;
      loaded = false;
      data = null;
      target.replaceChildren();
      audio.checked = false;
      sample.hidden = link.hidden = original.hidden = options.hidden = $('#translation-setup').hidden = true;
      status.textContent = '';
    },
  };
}
