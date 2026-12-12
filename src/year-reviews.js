import { $, $$, api, element } from './ui.js';
import { readingDuration } from '../shared/profile-calendar.js';
import { languageLabel } from './languages.js';

export function yearReviews({ safeMode = false } = {}) {
  const update = $('#review-update');
  const banner = $('#review-feature'), dialog = $('#review-dialog'), select = $('#review-year');
  const preview = $('#review-preview'), download = $('#review-download'), note = $('#review-note');
  const archive = $$('[data-year-archive]');
  const early = $('#review-early');
  const breakdown = $('#review-languages'), rows = $('#review-rows');
  let lastCheck, loading, previewYear, version, request;

  function resetBreakdown() {
    request?.abort();
    breakdown.hidden = true;
    breakdown.open = false;
    rows.replaceChildren();
  }
  dialog.addEventListener('close', resetBreakdown);
  async function loadBreakdown() {
    // The text and image come from the same saved edition.
    const controller = request = new AbortController();
    try {
      const { languages } = await api('/api/proficiency/reviews/'+select.value+'/languages',
        { signal:controller.signal, process:false });
      if (controller.signal.aborted || !languages?.length) return;
      for (const { language, days, books, milliseconds, fresh } of languages) {
        const group = element('section'), list = element('dl');
        group.append(element('h3', '', languageLabel(language)), list);
        for (const [label, value] of [['active days',days], ['books explored',books],
          ['tracked time',readingDuration(milliseconds)], [language==='zh'?'new characters':'new lemmas',fresh]]) {
          list.append(element('dt','',label), element('dd','',value.toLocaleString()));
        }
        rows.append(group);
      }
      breakdown.hidden = false;
    } catch { /* The downloaded image is still usable if text is unavailable. */ }
  }
  function showImage() {
    resetBreakdown();
    const year = select.value, isPreview = Number(year) === previewYear;
    early.hidden = !isPreview;
    update.hidden = !isPreview || safeMode;
    preview.hidden = download.hidden = true;
    note.textContent = year ? 'Loading your review…' : 'Your first review will appear here on December 1.';
    if (!year) return;
    preview.alt = 'Your ' + year + ' reading year in review';
    download.href = '/api/proficiency/reviews/'+year+'.png';
    preview.src = download.href + (isPreview && version ? '?v=' + encodeURIComponent(version) : '');
    download.download = 'Langy-'+year+'-Year-in-Review'+(isPreview ? '-Preview' : '')+'.png';
  }
  preview.onload=()=>{
    if (!dialog.open) return;
    note.textContent='';
    preview.hidden=download.hidden=false;
    void loadBreakdown();
  };
  preview.onerror=()=>{ note.textContent='Connect to Langy to load your review.'; };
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
      if (featured) $('#review-feature-title').textContent = 'Your '+featured+' Year in Review';
      return true;
    }).catch(()=>{ banner.hidden=true; return false; }).finally(()=>{loading=null;});
    return loading;
  }
  for (const button of [...archive,banner]) {
    if (button !== banner) button.hidden=false;
    button.addEventListener('click',async()=>{
      update.hidden=early.hidden=preview.hidden=download.hidden=select.hidden=true;
      note.textContent='Loading your reviews…';
      dialog.showModal();
      if (!await refresh()) { note.textContent='Connect to Langy to see your reviews.'; return; }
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
