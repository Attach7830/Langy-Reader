(() => {
  window.__langyFullscreenCleanup?.();
  let port, previous, controls, edges, edgeColor = '';
  const token = '__LANGY_FULLSCREEN_TOKEN__';
  function sync() {
    if (!port) return;
    const color = document.documentElement.dataset.readerEdge || '';
    if (color !== edgeColor) {
      edgeColor = color;
      port.postMessage('edge:' + (/^#[0-9a-f]{6}$/i.test(color) ? color : 'default'));
    }
    const state = document.fullscreenElement || document.documentElement.classList.contains('focus-mode') ? 'enter' : 'exit';
    if (previous !== state) { previous = state; port.postMessage(state); }
  }
  function sendMediaState(event) {
    const data = event.detail;
    if (typeof data === 'string' && (data === 'media:clear' || data.startsWith('media:state:'))) port?.postMessage(data);
  }
  const observer = new MutationObserver(sync);
  function connect(event) {
    if (event.data !== token || !event.ports?.length) return;
    window.removeEventListener('message', connect);
    port = event.ports[0];
    port.onmessage = ({ data }) => {
      if (typeof data !== 'string') return;
      const action = /^media:(toggle|play|pause|forward|rewind):(.+)$/u.exec(data);
      if (action) window.dispatchEvent(new CustomEvent('langy-native-media-action', { detail: { command: action[1], recording: action[2] } }));
    };
    window.addEventListener('langy-native-media-state', sendMediaState);
    // Keep the phone/tablet reading surface flush even on older servers.
    // Native window insets still protect the system bars and display cutouts.
    edges = document.createElement('style'); edges.id = 'android-reader-edges';
    edges.textContent = `@media (max-width: 620px), (pointer: coarse) {
      .reading-main { padding: 0 !important; }
      .viewer:not(.pdf-viewer) { width: 100% !important; border-radius: 0 !important; box-shadow: none !important; }
    }`;
    document.head.append(edges);
    const settings = document.querySelector('[data-settings-panel="devices"]') || document.querySelector('#settings .modal-body');
    if (settings) {
      controls = document.createElement('fieldset'); controls.className = 'form-stack'; controls.id = 'android-app-controls';
      controls.dataset.nativeMedia = 'true';
      const title = document.createElement('legend'); title.textContent = 'Android app'; controls.append(title);
      for (const [label, command] of [['Server connection', 'connection'], ['Reload app', 'reload']]) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'button secondary'; button.textContent = label;
        button.addEventListener('click', () => port?.postMessage(command)); controls.append(button);
      }
      settings.append(controls);
    }
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-reader-edge'] });
    document.addEventListener('fullscreenchange', sync);
    sync();
    window.dispatchEvent(new Event('langy-native-media-ready'));
  }
  window.addEventListener('message', connect);
  window.__langyFullscreenCleanup = () => {
    window.removeEventListener('message', connect); document.removeEventListener('fullscreenchange', sync);
    window.removeEventListener('langy-native-media-state', sendMediaState);
    observer.disconnect(); controls?.remove(); edges?.remove(); port?.close();
  };
})();
