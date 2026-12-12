import { $, $$, api } from './ui.js';

export function yearReviews() {
  const banner = $('#review-feature'), dialog = $('#review-dialog'), select = $('#review-year');
  const preview = $('#review-preview'), download = $('#review-download'), note = $('#review-note');
  const archive = $$('[data-year-archive]');
  let lastCheck, loading;
  function showImage() {
    const year = select.value;
    preview.hidden = download.hidden = true;
    note.textContent = year ? 'Loading your review…' : 'Your first review will appear here on December 1.';
    if (!year) return;
    preview.alt = 'Your ' + year + ' reading year in review';
    preview.src = download.href = '/api/proficiency/reviews/'+year+'.png';
    download.download = 'Langy-'+year+'-Year-in-Review.png';
  }
  preview.onload=()=>{ note.textContent=''; preview.hidden=download.hidden=false; };
  preview.onerror=()=>{ note.textContent='Connect to Langy to load your review.'; };
  select.onchange=showImage;
  async function refresh() {
    if (loading) return loading;
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    loading=api('/api/proficiency/reviews?zone='+encodeURIComponent(zone),{process:false}).then(({years,featured})=>{
      lastCheck=new Date().toDateString();
      const previous=select.value;
      select.replaceChildren(...years.map(year=>new Option(String(year),year)));
      if (years.includes(Number(previous))) select.value=previous;
      select.hidden=years.length<2;
      banner.hidden=!featured;
      if (featured) $('#review-feature-title').textContent = 'Your '+featured+' Year in Review';
      return true;
    }).catch(()=>{ banner.hidden=true; return false; }).finally(()=>{loading=null;});
    return loading;
  }
  for (const button of [...archive,banner]) {
    if (button !== banner) button.hidden=false;
    button.addEventListener('click',async()=>{
      preview.hidden=download.hidden=select.hidden=true;
      note.textContent='Loading your reviews…';
      dialog.showModal();
      if (!await refresh()) { note.textContent='Connect to Langy to see your reviews.'; return; }
      if (button===banner) select.selectedIndex=0;
      if (dialog.open) showImage();
    });
  }
  function check() {
    if (!document.hidden && lastCheck!==new Date().toDateString()) void refresh();
  }
  document.addEventListener('visibilitychange',check);
  setInterval(check,60000);
  void refresh();
}
