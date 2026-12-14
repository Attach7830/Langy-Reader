import { $, api, message, toast } from './ui.js';
import { bookCover } from './book-covers.js';

export function bulkCovers({ updated, finished }) {
  const dialog = $('#bulk-cover-dialog'), form = $('#bulk-cover-form');
  const file = $('#bulk-cover-file'), url = $('#bulk-cover-url'), preview = $('#bulk-cover-preview');
  const previous = $('#bulk-cover-previous'), next = $('#bulk-cover-next'), save = $('#bulk-cover-save');
  const close = $('[data-close]',dialog), title = $('#bulk-cover-title');
  let books = [], index = 0, objectURL, pending;
  const saved = new Set();

  function controls() {
    const busy = Boolean(pending);
    file.disabled = url.disabled = close.disabled = busy;
    previous.disabled = next.disabled = busy || books.length < 2;
    save.disabled = busy || !(file.files.length || url.value.trim());
    save.textContent = busy ? 'Saving cover…' : books.length === 1 ? 'Save cover' : 'Save and next';
  }
  function releasePreview() {
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = undefined;
  }
  function show(step) {
    if (pending || !books.length) return;
    releasePreview();
    index = (index + step + books.length) % books.length;
    const book = books[index];
    file.value = url.value = '';
    message('#bulk-cover-error');
    title.textContent = book.title;
    $('#bulk-cover-author').textContent = book.author || '';
    $('#bulk-cover-position').textContent = (index + 1) + ' / ' + books.length;
    $('#bulk-cover-count').textContent = String(saved.size);
    preview.replaceChildren(bookCover(book));
    controls();
    dialog.scrollTop = 0;
    // Keep paste-and-save fast on desktop without summoning a phone keyboard.
    if (window.matchMedia?.('(pointer:fine)').matches) url.focus({preventScroll:true});
    else title.focus({preventScroll:true});
  }
  file.addEventListener('change', () => {
    if (!books.length || pending) return;
    releasePreview();
    message('#bulk-cover-error');
    const image = file.files[0];
    preview.replaceChildren(bookCover(books[index]));
    if (image) {
      url.value = '';
      if (image.size > 4 * 1024 ** 2) {
        file.value = '';
        message('#bulk-cover-error','Cover images must be at most 4 MiB.');
      } else {
        const img = document.createElement('img');
        objectURL = URL.createObjectURL(image);
        img.alt = '';
        img.src = objectURL;
        img.addEventListener('error', () => {
          if (img.src !== objectURL) return;
          releasePreview();
          preview.replaceChildren(bookCover(books[index]));
        }, {once:true});
        preview.replaceChildren(img);
      }
    }
    controls();
  });
  url.addEventListener('input', () => {
    if (url.value.trim() && file.files.length) {
      releasePreview();
      file.value = '';
      preview.replaceChildren(bookCover(books[index]));
    }
    message('#bulk-cover-error');
    controls();
  });
  previous.addEventListener('click', () => show(-1));
  next.addEventListener('click', () => show(1));
  dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (!event.repeat && books.length > 1) show(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (event.key === 'Enter' && !event.target.closest('button') && (event.target !== file || file.files.length)) {
      event.preventDefault();
      if (!event.repeat && !save.disabled) form.requestSubmit();
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!dialog.open || pending || save.disabled) return;
    const current = books[index];
    let body;
    if (file.files.length) {
      body = new FormData();
      body.set('file',file.files[0]);
    } else {
      if (!/^https:\/\//iu.test(url.value.trim())) {
        message('#bulk-cover-error','Paste a direct public HTTPS image URL.');
        return;
      }
      body = {url:url.value.trim()};
    }
    const request = pending = new AbortController();
    controls();
    message('#bulk-cover-error');
    try {
      const book = await api('/api/books/' + encodeURIComponent(current.id) + '/cover',
        {method:'POST',body,signal:request.signal});
      if (request.signal.aborted || !dialog.open) return;
      books[index] = book;
      saved.add(current.id);
      updated(book);
      pending = null;
      if (saved.size === books.length) {
        dialog.close();
        toast('Covers saved');
      } else show(1);
    } catch (error) {
      if (!request.signal.aborted) message('#bulk-cover-error',error.message);
    } finally {
      if (pending === request) { pending = null; controls(); }
    }
  });
  function reset() {
    pending?.abort();
    pending = null;
    releasePreview();
    form.reset();
    preview.replaceChildren();
    books = [];
    saved.clear();
  }
  dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open || !books.length) return;
    const count = saved.size, complete = count === books.length;
    reset();
    if (count) finished(complete);
  });
  return {
    open(targets) {
      if (!targets.length || dialog.open) return;
      books = targets.slice();
      index = 0;
      dialog.showModal();
      show(0);
    },
    dispose:reset,
  };
}
