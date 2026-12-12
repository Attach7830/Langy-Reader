// A numeric calendar date is independent of a device's midnight / DST offset.
const iso = date => date.toISOString().slice(0,10);
export function dayKey(timeZone = 'UTC') {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, year:'numeric', month:'2-digit', day:'2-digit' });
  const cache = new Map();
  return stamp => {
    const quarter = Math.floor(stamp / 900000);
    if (!cache.has(quarter)) cache.set(quarter, format.format(new Date(stamp)));
    return cache.get(quarter);
  };
}

export function periodBounds(kind, anchor, step = 0) {
  const start = new Date(anchor + 'T00:00:00Z');
  if (kind === 'year') start.setUTCMonth(0, 1);
  if (kind === 'month') start.setUTCDate(1);
  if (kind === 'week') start.setUTCDate(start.getUTCDate() - (start.getUTCDay()+6)%7);
  const move = count => {
    const date = new Date(start);
    if (kind === 'year') date.setUTCFullYear(date.getUTCFullYear()+count);
    else if (kind === 'month') date.setUTCMonth(date.getUTCMonth()+count);
    else date.setUTCDate(date.getUTCDate()+count*(kind === 'week' ? 7 : 1));
    return iso(date);
  };
  return { start:move(step), end:move(step+1) };
}

export function activityIn(days, { start, end }) {
  const rows = days.filter(row => row.date >= start && row.date < end);
  return { rows, days:rows.length, books:new Set(rows.flatMap(row => row.books)).size,
    milliseconds: rows.reduce((n,r)=>n+r.ms,0), fresh: rows.reduce((n,r)=>n+r.fresh,0) };
}

export function readingDuration(milliseconds) {
  const seconds = Math.floor(Math.max(0, Number(milliseconds) || 0) / 1000), minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}
