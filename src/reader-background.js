// Extend the page color into the safe area. The text and touch targets stay inset.
export function readerBackground(screen) {
  const doc = screen.ownerDocument, root = doc.documentElement;
  const viewport = doc.querySelector('meta[name="viewport"]');
  const theme = doc.querySelector('meta[name="theme-color"]');
  const originalViewport = viewport.content, originalColor = theme.content;
  const mobile = doc.defaultView.matchMedia('(pointer: coarse), (max-width: 620px)');
  let enabled = true;
  function sync() {
    const fill = enabled && mobile.matches && !screen.hidden;
    const color = fill ? doc.defaultView.getComputedStyle(root).getPropertyValue('--surface').trim() : '';
    if (color) root.dataset.readerEdge = color;
    else delete root.dataset.readerEdge;
    const fit = fill ? originalViewport + ', viewport-fit=cover' : originalViewport;
    if (viewport.content !== fit) viewport.content = fit;
    theme.content = color || originalColor;
  }
  mobile.addEventListener('change', sync);
  return (value) => { enabled = value; sync(); };
}
