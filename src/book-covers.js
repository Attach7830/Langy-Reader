import { bookCovers, validCoverStyle } from '../shared/book-covers.js';
import { height, paintCover, width } from '../shared/cover-art.js';
import { element } from './ui.js';
import { coverCache } from './cover-cache.js';

const faces = {
  title: '"Instrument Serif", "Noto Sans SC", "Noto Sans TC", Georgia, serif',
  author: '600 36px "DM Sans", "Noto Sans SC", "Noto Sans TC", sans-serif',
};

async function artwork(book, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  if (!document.defaultView?.CanvasRenderingContext2D) return canvas;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  if (document.fonts) {
    await Promise.allSettled([document.fonts.load('40px ' + faces.title, book.title), document.fonts.load(faces.author, book.author || '')]);
  }
  ctx.scale(scale, scale);
  paintCover(ctx, book, faces);
  return canvas;
}

async function display(image, source) {
  if (!source) return false;
  const object = typeof source !== 'string';
  const url = object ? URL.createObjectURL(source) : source;
  try {
    image.src = url;
    if (image.decode) await image.decode();
    return true;
  } catch { return false; }
  finally { if (object) URL.revokeObjectURL(url); }
}

let visibleCovers;
const coverRequests = new WeakMap();
function loadCover(image, book, generated) {
  const load = async () => {
    for (const original of [false, true]) {
      const source = await coverCache.source(book, generated, { original });
      if (source === '' || !image.isConnected) return;
      if (await display(image, source)) return;
    }
    if (!image.isConnected) return;
    // Store a fixed PNG if this device can't retrieve either server image.
    // Never cache a stand-in against an embedded or uploaded original.
    if (generated) {
      const source = await coverCache.source(book, true, { render: async () => {
        const canvas = await artwork(book, 1);
        return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      } });
      if (source === '' || !image.isConnected || await display(image, source)) return;
    }
    image.parentElement?.classList.add('generated-cover');
    image.replaceWith(await artwork(book, .5));
  };
  if (typeof IntersectionObserver === 'undefined') { load(); return; }
  visibleCovers ||= new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting && target.isConnected) continue;
      visibleCovers.unobserve(target); const request = coverRequests.get(target); coverRequests.delete(target);
      if (target.isConnected) request?.();
    }
  }, { rootMargin: '300px' });
  coverRequests.set(image, load); visibleCovers.observe(image);
}

export function bookCover(book, { preview = false } = {}) {
  const style = validCoverStyle(book.coverStyle) ? book.coverStyle : 'auto';
  const generated = !book.thumbnailType || style !== 'auto';
  const cover = element('div', 'book-cover');
  cover.setAttribute('aria-hidden', 'true');
  cover.dataset.cover = style;
  if (generated) cover.classList.add('generated-cover');
  if (!book.id || preview && generated) {
    // Picker previews are transient. They never overwrite the saved artwork.
    void artwork({ ...book, author: book.author || (preview ? 'Author' : '') }, .25).then(canvas => cover.prepend(canvas));
  } else {
    const image = document.createElement('img'); image.alt = ''; image.decoding = 'async';
    cover.append(image);
    loadCover(image, book, generated);
  }
  return cover;
}

export function bookCoverPicker(form, host) {
  let book = {};
  const inputs = [];
  for (const [value, name] of Object.entries(bookCovers)) {
    const label = element('label', 'book-cover-option'), input = document.createElement('input');
    input.type = 'radio'; input.name = 'coverStyle'; input.value = value; input.setAttribute('aria-label', name);
    const preview = element('span', 'book-cover-preview');
    label.append(input, preview, element('span', 'book-cover-name', name)); host.append(label); inputs.push({ input, preview });
  }
  function refresh() {
    for (const { input, preview } of inputs) preview.replaceChildren(bookCover({ ...book, title: form.elements.title.value, author: form.elements.author.value, coverStyle: input.value }, { preview: true }));
  }
  form.elements.title.addEventListener('input', refresh); form.elements.author.addEventListener('input', refresh);
  return { set(value = {}) { book = value; form.elements.coverStyle.value = validCoverStyle(book.coverStyle) ? book.coverStyle : 'auto'; refresh(); }, refresh };
}
