// Android reads data-reader-edge on every screen. Only an open book needs
// the expanded viewport and the matching safe-area layout.
export function readerBackground(screen) {
  const doc = screen.ownerDocument, root = doc.documentElement;
  const viewport = doc.querySelector('meta[name="viewport"]');
  const theme = doc.querySelector('meta[name="theme-color"]');
  const originalViewport = viewport.content, originalColor = theme.content;
  const mobile = doc.defaultView.matchMedia('(pointer: coarse), (max-width: 620px)');
  let enabled = true;
  function sync() {
    const tint = enabled && mobile.matches;
    const fill = tint && !screen.hidden;
    const color = tint ? doc.defaultView.getComputedStyle(root).getPropertyValue('--surface').trim() : '';
    if (!color) delete root.dataset.readerEdge;
    else if (root.dataset.readerEdge !== color) root.dataset.readerEdge = color;
    root.toggleAttribute('data-reader-fill', fill);
    const fit = fill ? originalViewport + ', viewport-fit=cover' : originalViewport;
    if (viewport.content !== fit) viewport.content = fit;
    if (theme.content !== (color || originalColor)) theme.content = color || originalColor;
  }
  mobile.addEventListener('change', sync);
  return (value) => { enabled = value; sync(); };
}
