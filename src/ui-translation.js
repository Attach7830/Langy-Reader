import { $, api, message } from './ui.js';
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

export function translationPanel(dialog, refresh) {
  const tab = $('#learning-tab-translations'), status = $('#translation-status'), target = $('#translation-target');
  const options = $('#translation-options'), audio = $('#translation-audio'), sample = $('#translation-sample');
  const link = $('#translation-open'), start = $('#translation-start'), preview = $('#translation-preview');
  const sentenceStart = $('#sentence-start'), sentenceOptions = $('#sentence-options');
  let names, limited, loaded;
  let endpoint, controller, timer, last;
  function stop() {
    clearTimeout(timer);
    controller?.abort();
  }
  function updateAudio() {
    audio.disabled = !['en','es','pt','zh','fr','it','hi','ja'].includes(target.value.split('-')[0]);
    if (audio.disabled) audio.checked = false;
  }
  function render({ enabled, source, languages, job, native, sentences }) {
    const pending = ['queued', 'running'].includes(sentences?.state);
    sentenceOptions.hidden = limited || !enabled;
    sentenceStart.disabled = !native || pending;
    sentenceStart.textContent = translateUI(sentences?.state === 'error' ? 'Retry' : sentences?.state === 'ready'
      ? 'Refresh sentence translations' : 'Save sentence translations');
    $('#sentence-status').textContent = !native ? translateUI('Set your native language in Settings → Language help.')
      : [new Intl.DisplayNames(document.documentElement.lang || 'en', { type: 'language' }).of(native),
        sentences?.error || (sentences && translateUI(pending ? 'In progress' : 'Completed')),
        sentences && sentences.complete + ' / ' + sentences.total].filter(Boolean).join(' · ');
    const busy = job && ['queued','running','importing'].includes(job.state);
    $('#translation-setup').hidden = enabled;
    options.hidden = !enabled;
    options.inert = Boolean(busy);
    if (!target.options.length) {
      names = new Intl.DisplayNames(document.documentElement.lang || 'en', { type: 'language' });
      target.replaceChildren(...languages.filter(code => code !== source).map(code => new Option(names.of(code), code)));
      if (job) { target.value = job.target; audio.checked = job.audio; }
      updateAudio();
    }
    link.hidden = !job?.output;
    if (job?.output) {
      link.href = '#read/' + encodeURIComponent(job.output);
      if (last && last !== 'ready') void refresh().catch(() => {});
    }
    last = job?.state;
    status.textContent = job?.error || (job ? [names.of(job.target), translateUI(job.state === 'queued' ? 'Queued' : busy ? 'In progress' : 'Completed'),
      job.complete + ' / ' + job.total].join(' · ') : '');
    if (busy || pending) timer = setTimeout(() => void request(), 2000);
  }
  async function request(action = '') {
    stop();
    controller = new AbortController();
    const { signal } = controller;
    const body = { target: target.value, autoAudiobook: audio.checked };
    options.inert = true;
    if (action || !last) status.textContent = translateUI('Loading…');
    try {
      const result = await api(endpoint + (action === 'preview' ? '/preview' : ''),
        action ? { signal, method: 'POST', body } : { signal });
      if (signal.aborted) return;
      if (action === 'preview') {
        $('#translation-original').textContent = result.original;
        $('#translation-result').textContent = result.translated;
        sample.hidden = false;
        options.inert = false;
        status.textContent = '';
      } else render(result);
    } catch (error) {
      if (!signal.aborted) { loaded = false; options.inert = false; status.textContent = error.message; }
    }
  }
  sentenceStart.addEventListener('click', async () => {
    stop();
    sentenceStart.disabled = true;
    controller = new AbortController();
    const { signal } = controller;
    try {
      await api(endpoint.replace(/translation$/, 'sentence-translations'), { signal, method: 'POST', body: {} });
      if (!signal.aborted) { void refresh().catch(() => {}); void request(); }
    } catch (error) {
      if (!signal.aborted) { sentenceStart.disabled = false; $('#sentence-status').textContent = error.message; }
    }
  });
  target.addEventListener('change', () => { sample.hidden = true; updateAudio(); });
  preview.addEventListener('click', () => void request('preview'));
  start.addEventListener('click', () => void request('start'));
  link.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', stop);
  return {
    load() {
      if (tab.hidden || loaded) return;
      loaded = true;
      void request();
    },
    show(book, available) {
      stop();
      endpoint = '/api/books/' + encodeURIComponent(book.id) + '/translation';
      limited = book.l1Folder;
      sentenceOptions.hidden = true;
      tab.hidden = !available;
      loaded = false;
      target.replaceChildren();
      audio.checked = false;
      sample.hidden = link.hidden = options.hidden = $('#translation-setup').hidden = true;
      status.textContent = '';
      last = null;
    },
  };
}
