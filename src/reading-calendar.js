import { $, element } from './ui.js';
import { interfaceLanguage, translateUI } from './i18n.js';
import { readingCalendar, dayIntensity } from '../shared/reading-calendar.js';

export function paintCalendar({ grid, caption, legend }, year, { days, weeks, scale }, months) {
  const locale = interfaceLanguage();
  grid.setAttribute('aria-label',translateUI('Reading minutes per day')+' · '+year);
  const month = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
  const date = new Intl.DateTimeFormat(locale, { weekday:'short', day:'numeric', month:'short', year:'numeric', timeZone:'UTC' });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const monthLength = months && Array(12).fill(0);
  if (months) for (const day of days) monthLength[day.month]++;
  const july = days.find(day => day.month === 6).week;
  grid.style.setProperty('--weeks', weeks);
  grid.style.setProperty('--half-weeks', Math.max(july+1, weeks-july));
  const nodes = [], cells = [];
  function position(node, day, row) {
    node.style.setProperty('--week', day.week+1);
    node.style.setProperty('--row', row);
    node.style.setProperty('--half-week', day.week+1-(day.month>=6 ? july : 0));
    node.style.setProperty('--half-row', row+(day.month>=6 ? 9 : 0));
    nodes.push(node);
  }
  for (const day of days) {
    const stamp = new Date(day.date);
    if (day.date.endsWith('-01')) {
      const label = element('span','reading-month',month.format(stamp));
      label.setAttribute('aria-hidden','true');
      position(label,day,1);
    }
    const cell = element('button','reading-day');
    cell.type = 'button';
    cell.tabIndex = -1;
    cell.dataset.date = day.date;
    cell.disabled = day.future;
    const minutes = day.minutes > 0 && day.minutes < 1 ? '<1' : number.format(day.minutes);
    const label = date.format(stamp) + (day.future ? '' : ' · ' + minutes + ' min');
    const monthTotal = months && !day.future
      ? ' · ' + number.format(months[day.month]) + '/' + number.format(monthLength[day.month]) + ' ' + translateUI('active days') : '';
    cell.setAttribute('aria-label',label + monthTotal);
    if (!day.future) cell.style.setProperty('--intensity', dayIntensity(day.minutes,scale)*100+'%');
    position(cell,day,day.weekday+2);
    cells.push(cell);
  }
  grid.replaceChildren(...nodes);
  let current;
  function pick(cell, focus=false) {
    if (!cell || cell.disabled) return;
    if (current) current.tabIndex = -1;
    current = cell;
    cell.tabIndex = 0;
    caption.textContent = cell.getAttribute('aria-label');
    if (focus) cell.focus({ preventScroll:true });
  }
  const recent = days.findLastIndex(day => day.minutes>0);
  pick(cells[recent] || cells.findLast(cell => !cell.disabled));
  grid.onfocusin = grid.onclick = event => pick(event.target.closest('.reading-day'));
  grid.onpointerover = event => {
    const cell = event.target.closest('.reading-day');
    if (cell && !cell.disabled) caption.textContent = cell.getAttribute('aria-label');
  };
  grid.onpointerleave = () => { if (current) pick(current); };
  grid.onkeydown = event => {
    const step = { ArrowLeft:-7, ArrowRight:7, ArrowUp:-1, ArrowDown:1 }[event.key];
    if (!step || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    pick(cells[cells.indexOf(event.target)+step],true);
  };
  legend.replaceChildren(element('span','','0'));
  for (let i=0;i<=6;i++) {
    const square = element('span','reading-swatch');
    square.style.setProperty('--intensity', dayIntensity(i*scale/6,scale)*100+'%');
    legend.append(square);
  }
  legend.append(element('span','',scale+' min'));
  return () => {
    grid.onfocusin = grid.onclick = grid.onpointerover = grid.onpointerleave = grid.onkeydown = null;
    grid.replaceChildren();
    legend.replaceChildren();
    caption.textContent = '';
  };
}

export function profileCalendar() {
  const grid = $('#reading-days'), caption = $('#reading-day-label');
  const yearField = $('#reading-year'), legend = $('#reading-scale');
  let source, end, selected;
  function draw(year) {
    paintCalendar({ grid, caption, legend }, year, readingCalendar(year, source, end));
  }
  yearField.onchange = () => { selected = yearField.value; draw(Number(selected)); };
  return (activity, today, anchor) => {
    const current = today.slice(0,4);
    const years = new Set([current,...activity.map(row => row.date.slice(0,4))]);
    selected = anchor?.slice(0,4) || (years.has(selected) ? selected : current);
    years.add(selected);
    if (source === activity && end === today && yearField.value === selected && grid.lang === interfaceLanguage()) return;
    source = activity;
    end = today;
    grid.lang = interfaceLanguage();
    yearField.replaceChildren(...[...years].sort().reverse().map(year => new Option(year,year)));
    yearField.value = selected;
    yearField.disabled = years.size < 2;
    draw(Number(selected));
  };
}
