import { $, api, element, message } from './ui.js';
import { languageLabel } from './languages.js';
import { baseLanguage } from '../shared/language.js';
import { activityIn, periodBounds } from '../shared/profile-calendar.js';
import { readingDuration } from './ui-reading-time.js';
import { compactHistory, comprehensionLevels } from '../shared/proficiency.js';
import { interfaceLanguage, loadInterfaceLanguage, translateUI } from './i18n.js';
import { profileCalendar } from './reading-calendar.js';
import { proficiencyChart } from './proficiency-chart.js';

const format = (value) => new Intl.NumberFormat(interfaceLanguage(), { maximumFractionDigits: 1 }).format(value);
export function proficiencyPage({ preferences }) {
  const calendar = $('#period-date'), buttons = [...document.querySelectorAll('[data-period]')];
  const showCalendar = profileCalendar();
  let period = 'all';
  const today = () => result?.today || new Date().toISOString().slice(0,10);
  function shift(step) {
    const bounds = periodBounds(period,calendar.value || today(),step);
    if (bounds.start <= today() && bounds.start >= '0001-01-01') calendar.value = bounds.end > today() ? today() : bounds.start;
    renderChart();
  }
  $('#period-prev').onclick=()=>shift(-1);
  $('#period-next').onclick=()=>shift(1);
  $('#period-now').onclick=()=>{ calendar.value=today(); renderChart(); };
  calendar.onchange=()=>{ if (!calendar.value || !calendar.validity.valid) calendar.value=today(); renderChart(); };
  for (const button of buttons) button.onclick=()=>{ period=button.dataset.period; renderChart(); };
  const preferenceKey = () => JSON.stringify([preferences().nativeLanguage,preferences().readingLanguages]);
  let clearChart, preferenceRevision, active = false, epoch = 0, result, controller, saving = false, timer;
  const language = $('#proficiency-language'), metric = $('#proficiency-metric'), form = $('#proficiency-form');
  const tabs = [...document.querySelectorAll('.profile-tabs button')];
  function selectTab(current) {
    for (const tab of tabs) {
      tab.setAttribute('aria-pressed', String(tab === current));
      document.getElementById(tab.getAttribute('aria-controls')).hidden = tab !== current;
    }
  }
  for (const tab of tabs) tab.addEventListener('click', () => selectTab(tab));
  for (const id of ['reading','listening']) $('#proficiency-' + id).replaceChildren(...comprehensionLevels.map((level) => new Option(level.label, level.value)));
  const native = () => baseLanguage(preferences().nativeLanguage, '');
  const allowed = () => (result?.languages || []).filter((item) => baseLanguage(item.language, '') !== native());
  function renderChoices(preserveInputs = false) {
    const previous = language.value, choices = allowed();
    language.replaceChildren(...choices.map(item => new Option(languageLabel(item.language,interfaceLanguage()), item.language)));
    if (choices.some((item) => item.language === previous)) language.value = previous;
    $('#proficiency-content').hidden = !choices.length; $('#proficiency-empty').hidden = Boolean(choices.length);
    render(preserveInputs && language.value === previous);
  }
  function render(preserveInputs = false) {
    const data = allowed().find((item) => item.language === language.value); if (!data) return;
    $('#proficiency-language-title').textContent = languageLabel(data.language,interfaceLanguage());
    $('#proficiency-known-label').textContent = data.unit === 'characters' ? 'Likely familiar Han characters' : 'Likely familiar lemmas';
    $('#proficiency-seen').textContent = format(data.seen); $('#proficiency-seen-unit').textContent = data.unit === 'characters' ? 'Han characters encountered' : 'lemmas encountered';
    $('#proficiency-known').textContent = format(data.likelyKnown); $('#proficiency-hours').textContent = format(data.totalHours);
    $('#proficiency-books').textContent = format(data.books); $('#proficiency-authors').textContent = `${format(data.authors)} identifiable authors in your current library`;
    $('#proficiency-threshold').textContent = translateUI('A word counts as likely familiar after {limit} exposures. This is an estimate of exposure.')
      .replace('{limit}',format(result.threshold));
    $('#proficiency-hours-detail').textContent = `${format(data.trackedHours)} ${translateUI('active reading hours in Langy')} + ${format(data.outsideHours)} ${translateUI('estimated hours outside Langy.')}`;
    for (const kind of ['reading','listening']) {
      const estimate = data[kind + 'Estimate']; $('#proficiency-' + kind + '-range').textContent = estimate.range || 'Not estimated yet';
      $('#proficiency-' + kind + '-basis').textContent = estimate.range ? [kind === 'reading' ? 'Tentative reading range' : 'Tentative listening range', estimate.evidence].join(' · ') : 'Choose a comprehension check below to estimate a broad range.';
    }
    $('#proficiency-familiarity').hidden = data.familiarEncounterPercent == null;
    $('#proficiency-familiarity-meter').value = data.familiarEncounterPercent || 0;
    $('#proficiency-familiarity-caption').textContent = `${format(data.familiarEncounterPercent || 0)}% of logged encounters involve vocabulary above your exposure threshold. Frequent vocabulary contributes more to this measure. It estimates familiarity in your recorded reading, rather than comprehension.`;
    $('#proficiency-exposure-note').textContent = translateUI('{count} recorded encounters · {read} while reading · {marked} from books marked as read')
      .replace('{count}',format(data.exposures)).replace('{read}',format(data.trackedExposures)).replace('{marked}',format(data.completionExposures));
    if (!preserveInputs) {
      $('#proficiency-input-hours').value = data.outsideHours; $('#proficiency-reading').value = data.readingCheck; $('#proficiency-listening').value = data.listeningCheck;
    }
    renderChart();
  }
  function renderChart() {
    const data=allowed().find(item=>item.language===language.value);
    if (!data) return;
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.period===period));
    $('#period-browser').hidden = period==='all';
    calendar.max=today();
    if (!calendar.value || calendar.value>today()) calendar.value=today();
    const bounds = period==='all' ? {start:'',end:'9999-12-31'} : periodBounds(period,calendar.value);
    showCalendar(data.activity || [],today(),period === 'all' ? null : calendar.value);
    const totals=activityIn(data.activity || [],bounds);
    if (period!=='all') {
      $('#period-prev').disabled=bounds.start<='0001-01-01';
      $('#period-next').disabled=bounds.end>today();
      const date = new Intl.DateTimeFormat(interfaceLanguage(),{dateStyle:'medium',timeZone:'UTC'});
      $('#period-heading').textContent = date.formatRange(new Date(bounds.start),new Date(Date.parse(bounds.end)-86400000));
      const values = [[totals.days,'active days'],[totals.books,'books explored'],[totals.fresh,data.unit==='characters'?'new characters':'new lemmas'],[readingDuration(totals.milliseconds),'tracked time']];
      $('#period-totals').replaceChildren(...values.map(([value,title])=>{
        const item=element('div'); item.append(element('strong','',String(value)),element('span','',title)); return item;
      }));
    }
    const kind = metric.value, hours = kind === 'hours';
    const points = (kind==='fresh' || kind==='time' ? totals.rows.map(row=>({date:row.date,value:kind==='time'?row.ms/60000:row.fresh})) : kind === 'seen' ? data.history.seen.map((point) => ({ date: point.date, value: point.seen })) : data.history.observations.filter((point) => hours || point.threshold === result.threshold).map((point) => ({ date: point.date, value: point[hours ? 'hours' : 'known'] }))).filter(point=>point.date>=bounds.start && point.date<bounds.end);
    const label = kind==='fresh' ? 'New vocabulary per day' : kind==='time' ? 'Reading minutes per day' : hours ? 'Input hours' : kind === 'known' ? `Likely familiar ${data.unit === 'characters' ? 'Han characters' : 'lemmas'}` : `Encountered ${data.unit === 'characters' ? 'Han characters' : 'lemmas'}`;
    $('#proficiency-chart-label').textContent = label; clearChart?.(); if (points.length) clearChart=proficiencyChart($('#proficiency-chart'),compactHistory(points),{label:translateUI(label),locale:interfaceLanguage(),hours:hours || kind==='time'});
    else { clearChart=undefined; $('#proficiency-chart').replaceChildren(element('p','field-note','No observations for this measure in this period.')); }
    $('#proficiency-chart-note').textContent = kind==='fresh' || kind==='time' ? 'Daily totals for recorded activity dates.'
      : kind === 'seen' ? 'Vocabulary history uses recorded first encounters, including books you marked read. Lines connect actual records.'
      : hours ? 'Hours include time tracked in Langy and your estimate of time spent elsewhere.'
      : 'Only observations using your current exposure threshold are shown.';
    const table = $('#proficiency-history'); table.replaceChildren(...points.slice().reverse().map((point) => { const row = document.createElement('tr'); row.append(element('td', '', point.date), element('td', '', format(point.value))); return row; }));
  }
  language.addEventListener('change', () => { message('#proficiency-status'); render(); }); metric.addEventListener('change', renderChart);
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); if (saving || !result || !allowed().some((item) => item.language === language.value) || !form.reportValidity()) return;
    const visit = epoch, selected = language.value; saving = true; $('#proficiency-save').disabled = true;
    try { const updated = await api('/api/proficiency', { method: 'PUT', body: { accountId: result.accountId, language: selected, hours: Number($('#proficiency-input-hours').value), reading: Number($('#proficiency-reading').value), listening: Number($('#proficiency-listening').value) } }); if (active && epoch === visit) { result = updated; renderChoices(); message('#proficiency-status', 'Input history and comprehension checks saved to your account.'); } }
    catch (error) { if (active && epoch === visit) message('#proficiency-status', error.message); }
    finally { saving = false; $('#proficiency-save').disabled = false; }
  });
  async function refresh() {
    if (document.hidden || saving || !active || !result) return;
    const previous = result;
    try {
      const value = await api('/api/proficiency', { signal: controller.signal });
      if (saving || !active || previous !== result || value.accountId !== previous.accountId || value.updated === previous.updated) return;
      const row = allowed().find(item => item.language === language.value);
      const editing = row && ($('#proficiency-input-hours').value !== String(row.outsideHours)
        || Number($('#proficiency-reading').value) !== row.readingCheck || Number($('#proficiency-listening').value) !== row.listeningCheck);
      if (calendar.value === previous.today) calendar.value = value.today;
      result = value;
      renderChoices(editing);
    } catch { /* Keep the last snapshot during a network interruption. */ }
  }
  return {
    async open() {
      if (!active) selectTab(tabs[0]);
      clearInterval(timer);
      timer = setInterval(refresh, 5 * 60 * 1000);
      document.addEventListener('visibilitychange', refresh);
      active = true; preferenceRevision = preferenceKey(); const visit = ++epoch; controller?.abort(); const task = controller = new AbortController();
      // Remove stale graphs immediately when accounts or L1 settings change.
      clearChart?.(); clearChart=undefined; $('#proficiency-chart').replaceChildren(); result = null; language.replaceChildren(); $('#proficiency-content').hidden = true; $('#proficiency-empty').hidden = true;
      message('#proficiency-status', 'Loading your reading history…');
      try {
        const [value] = await Promise.all([api('/api/proficiency', { signal: task.signal }), loadInterfaceLanguage(interfaceLanguage())]);
        if (active && visit === epoch) { result = value; renderChoices(); message('#proficiency-status'); }
      }
      catch (error) { if (active && visit === epoch && !task.signal.aborted) message('#proficiency-status', error.message); }
    },
    preferencesChanged() { if (active && preferenceRevision !== preferenceKey()) void this.open(); },
    leave() {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      clearChart?.(); clearChart=undefined; active = false; epoch++; controller?.abort(); result = null; $('#proficiency-chart').replaceChildren();
    },
  };
}
