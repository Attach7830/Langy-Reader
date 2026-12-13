// Browser module maps can retain a failed import even after connectivity
// returns. Use a new document once, preserving the requested book and format.
export async function readerModule(load, signal) {
  try { return await load(); }
  catch (error) {
    signal?.throwIfAborted();
    if (!/failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|failed to load module script|unable to preload CSS/i.test(error?.message)) throw error;
    const url = new URL(location.href);
    if (navigator.onLine && !url.searchParams.has('reader-retry') && !document.querySelector('dialog[open]')) {
      url.pathname = '/open-reader';
      url.searchParams.set('reader-retry', '1');
      location.replace(url.href);
      throw new Error('Refreshing the reader…');
    }
    throw new Error('Could not load the reader. Check your connection and reload this page.');
  }
}

export function readerModuleReady() {
  const url = new URL(location.href);
  if (!url.searchParams.has('reader-retry')) return;
  url.searchParams.delete('reader-retry');
  history.replaceState(history.state, '', url.href);
}
