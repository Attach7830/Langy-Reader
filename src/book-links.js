const decoded = (value) => { try { return decodeURIComponent(value); } catch { return value; } };
const archiveOrigin = 'https://epub.invalid/';
export function epubLinkTarget(href, section, spine) {
  try {
    const base = new URL(section.url || section.href, archiveOrigin), link = new URL(href, base);
    if (link.origin !== new URL(archiveOrigin).origin || /^[a-z]+:|^\/\//iu.test(href)) return null;
    const destination = spine.find((item) => decoded(new URL(item.url || item.href, archiveOrigin).pathname) === decoded(link.pathname));
    return destination ? { index: destination.index, fragment: decoded(link.hash.slice(1)) } : null;
  } catch { return null; }
}

// Keep IDs, child nodes and element positions for bookmarks and the outline.
// A span also lets the word picker handle a former link as ordinary text.
export function removeBookLinks(body) {
  let count = 0;
  for (const node of body.querySelectorAll('a,area')) {
    const xlink = 'http://www.w3.org/1999/xlink';
    if (!node.hasAttribute('href') && !node.hasAttributeNS(xlink, 'href') && !node.hasAttribute('xlink:href')) continue;
    count++;
    if (node.namespaceURI === 'http://www.w3.org/2000/svg') {
      node.removeAttribute('href');
      node.removeAttributeNS(xlink, 'href');
      node.removeAttribute('xlink:href');
      node.removeAttribute('role');
      node.removeAttribute('tabindex');
      node.removeAttribute('onclick');
      continue;
    }
    const label = node.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', 'span');
    for (const attr of node.attributes) {
      if (!/^on/iu.test(attr.localName) && !['href', 'xlink:href', 'target', 'rel', 'download', 'role', 'tabindex', 'ping'].includes(attr.localName.toLowerCase())) {
        label.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
      }
    }
    label.append(...node.childNodes);
    node.replaceWith(label);
  }
  return count;
}

export function bindBookLinks(doc, { section, spine, follow, error = () => {} }) {
  const clicked = (event) => {
    const anchor = event.target?.closest?.('a[href]');
    if (!anchor || event.defaultPrevented || event.button > 0) return;
    const href = anchor.getAttribute('href');
    if (!href) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (/^[a-z]+:|^\/\//iu.test(href)) return;
    const target = epubLinkTarget(href, section, spine);
    if (!target) return error(new Error('This book link has no readable destination.'));
    Promise.resolve(follow(target)).catch(error);
  };
  doc.addEventListener('click', clicked, true);
  return () => doc.removeEventListener('click', clicked, true);
}

export function pdfLinkLayer(annotations, viewport, follow) {
  const layer = document.createElement('div'); layer.className = 'pdf-links';
  for (const annotation of annotations) {
    if (annotation.subtype !== 'Link' && annotation.annotationType !== 2) continue;
    const { rect } = annotation;
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) continue;
    const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]);
    const [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]);
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
    const link = document.createElement('a'); link.className = 'pdf-book-link';
    link.style.cssText = `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px`;
    link.setAttribute('aria-label', annotation.contentsObj?.str || 'Follow book link');
    if (annotation.dest != null) {
      link.href = '#book-link';
      link.addEventListener('click', (event) => { event.preventDefault(); void follow(annotation.dest); });
    } else {
      try {
        const url = new URL(annotation.url);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
        link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      } catch { continue; }
    }
    layer.append(link);
  }
  return layer;
}
