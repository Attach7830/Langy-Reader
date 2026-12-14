// Activity has already been grouped in the account's time zone. Walk those
// calendar dates in UTC so the grid never skips or duplicates a day at DST.
export function readingCalendar(year, rows, through) {
  const totals = new Map();
  for (const { date, ms } of rows) {
    if (ms > 0) totals.set(date, (totals.get(date) || 0) + ms);
  }
  return calendarFromMinutes(year, date => (totals.get(date) || 0) / 60000, through);
}

export function calendarFromMinutes(year, minutesOn, through) {
  const start = new Date(String(year).padStart(4,'0') + '-01-01T00:00:00Z');
  const offset = (start.getUTCDay() + 6) % 7;
  const days = [];
  let peak = 0;
  for (const cursor = new Date(start); cursor.getUTCFullYear() === year; cursor.setUTCDate(cursor.getUTCDate()+1)) {
    const date = cursor.toISOString().slice(0,10);
    const future = Boolean(through && date > through);
    const minutes = future ? 0 : minutesOn(date, days.length);
    peak = Math.max(peak, minutes);
    const index = offset + days.length;
    days.push({ date, minutes, future, week: Math.floor(index / 7), weekday: index % 7, month: cursor.getUTCMonth() });
  }
  // Keep short sessions visible, even in years with a few very long days.
  const scale = Math.max(60, Math.ceil(peak / 30) * 30);
  return { days, weeks: days.at(-1).week + 1, scale };
}

export function dayIntensity(minutes, scale) {
  return minutes > 0 ? 0.2 + 0.8 * Math.sqrt(Math.min(1, minutes / scale)) : 0;
}
