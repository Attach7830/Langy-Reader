import { $, $$, api } from './ui.js';
import { translateUI } from './i18n.js';

const base = '/api/playback';
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
const post = (path, body, options) => api(base + path, { method: 'POST', body, process: false, ...options });
function deviceKind() {
  if (/Mobile|iPhone/iu.test(navigator.userAgent)) return 'phone';
  if (/iPad|Android/iu.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return 'tablet';
  return 'computer';
}

// A receiver lives only for this recording on this tab. Start it after local
// playback, so opening a book never makes a silent player take over the list.
export function playbackReceiver(perform, request = post) {
  let current, last, suspended = false;
  function close() {
    if (!current) return;
    const { controller, identity, retry } = current;
    current = null;
    clearTimeout(retry);
    controller.abort();
    void request('/leave', identity, { keepalive: true }).catch(() => {});
  }
  function state(target) {
    const { paused, duration, position, rate } = last;
    return { ...target.identity, sequence: ++target.sequence, paused, duration, position, rate };
  }
  async function listen(target) {
    let ack;
    while (current === target) {
      try {
        const { command } = await request('/listen', { ...state(target), ack }, {
          signal: AbortSignal.any([target.controller.signal, AbortSignal.timeout(30_000)]),
        });
        if (current !== target) return;
        ack = undefined;
        if (command) {
          let ok = false;
          try { ok = await perform(command.action); } catch { /* report to the remote */ }
          ack = { id: command.id, ok };
        }
      } catch (error) {
        if (current !== target || [401, 403, 404].includes(error.status)) return;
        target.retry = setTimeout(() => void listen(target), 4000);
        return;
      }
    }
  }
  function update(next, force = false) {
    const previous = last;
    last = next;
    if (!next?.active || !next.recording || !next.bookId || suspended) return close();
    if (current && next.recording !== current.recording) close();
    if (!current) {
      if (next.paused) return;
      current = { recording: next.recording, sequence: 0, controller: new AbortController(),
        identity: { id: token(), secret: token(), bookId: next.bookId, device: deviceKind() } };
      void listen(current);
    } else if (force || next.paused !== previous.paused || next.rate !== previous.rate) {
      void request('/state', state(current), { signal: current.controller.signal }).catch(() => {});
    }
  }
  window.addEventListener('pagehide', () => { suspended = true; close(); });
  window.addEventListener('pageshow', () => { suspended = false; update(last); });
  window.addEventListener('langy-signing-out', () => { suspended = true; close(); });
  return { update, clear: () => update(null), get id() { return current?.identity.id; } };
}

const deviceNames = { phone: 'Phone', tablet: 'Tablet', computer: 'Computer' };
const clock = time => {
  const seconds = Math.floor(time);
  const pad = n => String(n).padStart(2, '0');
  return (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
};

export function playbackDialog(receiver) {
  const dialog = $('#playback-remote'), selector = $('#remote-player'), panel = $('#remote-panel');
  const message = $('#remote-message'), toggle = $('#remote-toggle'), buttons = $$('button[data-transport]', dialog);
  let players = [], timer, epoch = 0, busy = false;
  function render() {
    const player = players.find(p => p.id === selector.value);
    selector.hidden = players.length < 2;
    panel.hidden = !player;
    selector.disabled = busy;
    if (!player) return;
    $('#remote-title').textContent = player.title;
    $('#remote-device').textContent = translateUI(deviceNames[player.device]);
    $('#remote-time').textContent = clock(player.position) + ' / ' + clock(player.duration);
    $('#remote-progress').max = player.duration;
    $('#remote-progress').value = player.position;
    toggle.dataset.transport = player.paused ? 'play' : 'pause';
    toggle.setAttribute('aria-label', player.paused ? 'Play narration' : 'Pause narration');
    for (const button of buttons) button.disabled = busy;
  }
  function feedback(text) {
    message.hidden = !text;
    message.textContent = text;
  }
  async function refresh() {
    if (!dialog.open || busy) return;
    const version = ++epoch;
    clearTimeout(timer);
    try {
      const data = await api(base, { process: false, signal: AbortSignal.timeout(6000) });
      if (version !== epoch || !dialog.open) return;
      players = data.players.filter(player => player.id !== receiver.id);
      const selected = players.some(p => p.id === selector.value) ? selector.value :
        (players.find(p => !p.paused) || players[0])?.id;
      const labels = players.map(p => translateUI(deviceNames[p.device]) + ' · ' + p.title + ' · ' + p.id.slice(0, 4));
      if (players.length !== selector.length || players.some((p, i) => selector[i].value !== p.id || selector[i].text !== labels[i])) {
        selector.replaceChildren(...players.map((p, i) => new Option(labels[i], p.id)));
      }
      if (selected) selector.value = selected;
      feedback(players.length ? '' : 'Start an audiobook on another device signed in to this account.');
    } catch {
      if (version !== epoch) return;
      players = [];
      feedback('Could not reach the player. Retrying…');
    }
    if (version === epoch && dialog.open) {
      render();
      timer = setTimeout(refresh, 2500);
    }
  }
  async function control(action) {
    const id = selector.value;
    if (busy || !id || !dialog.open) return;
    const version = ++epoch;
    clearTimeout(timer);
    busy = true;
    render();
    try {
      const { ok, player } = await post('/control', { id, action }, { signal: AbortSignal.timeout(8000) });
      if (version !== epoch) return;
      players = players.map(p => p.id === id ? player : p);
      feedback(ok ? '' : 'Check playback on the listening device.');
    } catch {
      if (version === epoch) feedback('Could not reach the player. Retrying…');
    } finally {
      if (version === epoch && dialog.open) {
        busy = false;
        render();
        timer = setTimeout(refresh, 2500);
      }
    }
  }
  for (const opener of $$('[data-open-remote]')) {
    opener.hidden = false;
    opener.addEventListener('click', () => {
      const menu = opener.closest('details');
      if (menu) menu.open = false;
      panel.hidden = selector.hidden = true;
      feedback('Connecting…');
      dialog.showModal();
      void refresh();
    });
  }
  selector.addEventListener('change', render);
  for (const button of buttons) button.addEventListener('click', () => void control(button.dataset.transport));
  dialog.addEventListener('close', () => { ++epoch; busy = false; clearTimeout(timer); players = []; });
}
