// Optional device media controls. Unsupported browser actions must not affect the reader.
export function deviceMediaControls(actions, { toggle } = {}) {
  const session = navigator.mediaSession;
  const view = globalThis.window;
  const nativeActions = { toggle, play: actions.play, pause: actions.pause, forward: actions.seekforward, rewind: actions.seekbackward };
  const nativeConnected = () => view?.document.getElementById('android-app-controls')?.hasAttribute('data-native-media');
  let attached = false, metadataKey = '', current, lastNative;
  function attach(handlers) {
    for (const [name, handler] of Object.entries(actions)) {
      try { session.setActionHandler(name, handlers ? handler : null); }
      catch { /* The browser may support only some media actions. */ }
    }
    attached = handlers;
  }
  function clearBrowser() {
    if (!session) return;
    if (attached) attach(false);
    metadataKey = '';
    try {
      session.metadata = null;
      session.playbackState = 'none';
      session.setPositionState?.();
    } catch { /* Position-state reporting is optional. */ }
  }
  function publishNative() {
    const data = current?.recording ? 'media:state:' + JSON.stringify({
      recording: current.recording, playing: !current.paused, title: current.title, author: current.author || '',
    }) : 'media:clear';
    // Native playback state only changes on transport or source changes.
    if (data === lastNative) return;
    lastNative = data;
    view.dispatchEvent(new view.CustomEvent('langy-native-media-state', { detail: data }));
  }
  function clear() {
    current = undefined;
    if (nativeConnected()) publishNative();
    clearBrowser();
  }
  function update(snapshot) {
    const { active, title, author, chapter, duration, position, rate, paused } = snapshot;
    if (!active || !Number.isFinite(duration) || duration <= 0) { clear(); return; }
    current = snapshot;
    if (nativeConnected()) {
      if (attached) clearBrowser();
      publishNative();
      return;
    }
    if (!session) return;
    if (!attached) attach(true);
    const key = JSON.stringify([title, author, chapter]);
    try {
      if (key !== metadataKey && typeof MediaMetadata === 'function') {
        session.metadata = new MediaMetadata({ title, artist: author || 'Langy Reader', album: chapter || '' });
        metadataKey = key;
      }
      session.playbackState = paused ? 'paused' : 'playing';
      session.setPositionState?.({ duration, playbackRate: rate, position: Math.max(0, Math.min(duration, position)) });
    } catch { /* Device controls remain optional if a browser rejects metadata. */ }
  }
  view?.addEventListener('langy-native-media-ready', () => {
    lastNative = undefined;
    if (current) update(current);
  });
  view?.addEventListener('langy-native-media-action', ({ detail }) => {
    if (nativeConnected() && current?.recording && current.recording === detail?.recording && Object.hasOwn(nativeActions, detail.command)) {
      nativeActions[detail.command]?.();
    }
  });
  return { update, clear };
}
