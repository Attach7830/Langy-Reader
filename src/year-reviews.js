import { $, $$, api, element } from './ui.js';
import { accountHeaders } from './auth.js';
import { interfaceLanguage, translateUI } from './i18n.js';
import { readingDuration } from '../shared/profile-calendar.js';
import { languageLabel } from './languages.js';

export function yearReviews({ safeMode = false } = {}) {
  const update = $('#review-update');
  const banner = $('#review-feature'), dialog = $('#review-dialog'), select = $('#review-year');
  const preview = $('#review-preview'), download = $('#review-download'), note = $('#review-note');
  const archive = $$('[data-year-archive]');
  const early = $('#review-early');
  const breakdown = $('#review-languages'), rows = $('#review-rows');
  const retry = $('#review-retry');
  let lastCheck, loading, previewYear, version, request, imageURL;

  function resetReview() {
    request?.abort();
    preview.onload = preview.onerror = null;
    if (imageURL) URL.revokeObjectURL(imageURL);
    imageURL = undefined;
    preview.removeAttribute('src');
    download.removeAttribute('href');
    retry.hidden = true;
    breakdown.hidden = true;
    breakdown.open = false;
    rows.replaceChildren();
  }
  dialog.addEventListener('close', resetReview);
  async function loadBreakdown(controller) {
    // The text and image come from the same saved edition.
    try {
      const { languages } = await api('/api/proficiency/reviews/'+select.value+'/languages',
        { signal:controller.signal, process:false });
      if (controller.signal.aborted || !languages?.length) return;
      for (const { language, days, books, milliseconds, fresh } of languages) {
        const group = element('section'), list = element('dl');
        group.append(element('h3', '', languageLabel(language,interfaceLanguage())), list);
        for (const [label, value] of [['active days',days], ['books explored',books],
          ['tracked time',readingDuration(milliseconds)], [language==='zh'?'new characters':'new lemmas',fresh]]) {
          list.append(element('dt','',label), element('dd','',value.toLocaleString(interfaceLanguage())));
        }
        rows.append(group);
      }
      breakdown.hidden = false;
    } catch { /* The downloaded image is still usable if text is unavailable. */ }
  }
  async function showImage() {
    resetReview();
    const year = select.value, isPreview = Number(year) === previewYear;
    early.hidden = !isPreview;
    update.hidden = !isPreview || safeMode;
    preview.hidden = download.hidden = true;
    note.textContent = year ? 'Loading your review…' : 'Your first review will appear here on December 1.';
    if (!year) return;
    const controller = request = new AbortController();
    const { signal } = controller;
    void loadBreakdown(controller);
    const fail = (message, status) => {
      if (signal.aborted) return;
      note.textContent = translateUI(message) + (status ? ' (HTTP ' + status + ')' : '');
      retry.hidden = false;
    };
    try {
      const path = '/api/proficiency/reviews/' + year + '.png';
      const response = await fetch(path + (isPreview && version ? '?v=' + encodeURIComponent(version) : ''), {
        signal, cache: 'no-store', headers: accountHeaders(),
      });
      if (signal.aborted) return;
      if (!response.ok) {
        const message = [401,409].includes(response.status) ? 'Sign in again to see this review.'
          : response.status === 404 ? 'The saved review for this year is unavailable.' : 'The server could not load the review image.';
        return fail(message, response.status);
      }
      const blob = await response.blob();
      if (signal.aborted) return;
      if (!blob.type.startsWith('image/')) return fail('The server did not return a review image.');
      preview.alt = translateUI('Year in Review') + ' ' + year;
      download.download = 'Langy-'+year+'-Year-in-Review'+(isPreview ? '-Preview' : '')+'.png';
      preview.onload = () => {
        if (signal.aborted || !dialog.open) return;
        note.textContent = '';
        preview.hidden = download.hidden = false;
      };
      preview.onerror = () => fail('The saved review image could not be displayed.');
      imageURL = URL.createObjectURL(blob);
      download.href = preview.src = imageURL;
    } catch { fail('The review image could not be loaded. Check your connection and try again.'); }
  }
  retry.addEventListener('click', showImage);
  select.onchange=showImage;
  update.addEventListener('click', async () => {
    if (update.disabled || Number(select.value) !== previewYear) return;
    update.disabled = true;
    note.textContent = 'Updating preview…';
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const result = await api('/api/proficiency/reviews/preview', { method:'POST', body:{ zone }, process:false });
      previewYear = result.featured;
      version = result.version;
      banner.hidden = !previewYear;
      if (dialog.open) showImage();
    } catch (error) { note.textContent = error.message; }
    finally { update.disabled = false; }
  });
  async function refresh() {
    if (loading) return loading;
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    loading=api('/api/proficiency/reviews?zone='+encodeURIComponent(zone),{process:false}).then(({years,featured,version: savedVersion})=>{
      version = savedVersion;
      lastCheck=new Date().toDateString();
      const previous=select.value;
      select.replaceChildren(...years.map(year=>new Option(String(year),year)));
      if (years.includes(Number(previous))) select.value=previous;
      select.hidden=years.length<2;
      previewYear=featured;
      banner.hidden=!featured;
      if (featured) $('#review-feature-title').textContent = 'Your ' + featured + ' Year in Review';
      return true;
    }).catch(()=>{ banner.hidden=true; return false; }).finally(()=>{loading=null;});
    return loading;
  }
  for (const button of [...archive,banner]) {
    if (button !== banner) button.hidden=false;
    button.addEventListener('click',async()=>{
      resetReview();
      update.hidden=early.hidden=preview.hidden=download.hidden=select.hidden=true;
      note.textContent='Loading your reviews…';
      dialog.showModal();
      if (!await refresh()) { note.textContent='Your list of saved reviews could not be loaded.'; return; }
      if (button===banner) select.selectedIndex=0;
      if (dialog.open) showImage();
    });
  }
  async function check() {
    if (document.hidden || loading || lastCheck===new Date().toDateString()) return;
    if (await refresh() && dialog.open) showImage();
  }
  document.addEventListener('visibilitychange',check);
  setInterval(check,60000);
  void refresh();
}
