// Absolute change from the start of a pinch keeps a steady hand from cycling
// repeatedly. Stop at both ends instead of jumping from tiny to large covers.
export function pinchLayout(columns, ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const steps = Math.trunc(Math.log(ratio) / Math.log(1.17));
  if (!steps) return null;
  return String(Math.min(8, Math.max(3, columns - steps)));
}

export function libraryPinch(grid, save) {
  const doc = grid.ownerDocument, screen = doc.getElementById('library-screen');
  const header = doc.getElementById('library-header');
  let enabled = false, gesture;
  function allowed() {
    return enabled && !screen.hidden && doc.body.dataset.auth === 'ready' && !doc.querySelector('dialog[open]');
  }
  const span = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  function finish(commit) {
    if (!gesture) return;
    const { original, preview } = gesture;
    gesture = null;
    grid.dataset.layout = original;
    if (commit && preview && preview !== original && allowed()) save(preview);
  }
  function touch(event) {
    const points = event.touches;
    if (event.type === 'touchcancel' || !allowed()) return finish(false);
    if (points.length < 2) return finish(event.type === 'touchend');
    if (event.cancelable) event.preventDefault();
    if (points.length !== 2) return finish(false);
    if (event.type === 'touchstart') {
      const original = grid.dataset.layout || 'auto';
      const columns = original === 'auto' ? doc.defaultView.getComputedStyle(grid).gridTemplateColumns.split(' ').length
        : original === 'list' ? 3 : Number(original);
      const start = span(points);
      if (start > 0 && Number.isFinite(columns)) gesture = { original, start, columns: Math.max(3, Math.min(8, columns)) };
    } else if (gesture && event.type === 'touchmove') {
      gesture.preview = pinchLayout(gesture.columns, span(points) / gesture.start);
      grid.dataset.layout = gesture.preview || gesture.original;
    }
  }
  // The Android WebView adds its native controls after the page starts. No
  // non-passive listeners are installed for mobile browsers or a normal PWA.
  return function setEnabled(value) {
    if (enabled === value) return;
    enabled = value;
    finish(false);
    for (const surface of [screen, header]) {
      surface?.toggleAttribute('data-cover-pinch', enabled);
    }
    for (const name of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      if (enabled) doc.addEventListener(name, touch, { passive: false, capture: true });
      else doc.removeEventListener(name, touch, true);
    }
  };
}
