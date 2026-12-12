import { baseLanguage } from '../shared/language.js';

// Anonymous per-response book keys allow distinct counts across days and languages.
export function profileActivity(exposure, time, dateOf, native) {
  const byLanguage = new Map(), bookKeys = new Map();
  function entry(language, date) {
    if (!byLanguage.has(language)) byLanguage.set(language, new Map());
    const days = byLanguage.get(language);
    if (!days.has(date)) days.set(date, { date, fresh:0, ms:0, books:new Set() });
    return days.get(date);
  }
  function bookKey(id) {
    if (!bookKeys.has(id)) bookKeys.set(id,bookKeys.size);
    return bookKeys.get(id);
  }
  for (const row of exposure.byLanguage) {
    const language=baseLanguage(row.language,'');
    if (!language || language===native) continue;
    let previous=0;
    for (const {date,seen} of row.history) {
      if (seen>previous) entry(language,date).fresh += seen-previous;
      previous=seen;
    }
    for (const [date,books] of row.bookDays || []) {
      const day=entry(language,date);
      for (const id of books) day.books.add(bookKey(id));
    }
  }
  for (const row of time) {
    const language=baseLanguage(row.language,'');
    if (!language || language===native) continue;
    const day=entry(language,dateOf(row.slot));
    day.ms += row.milliseconds;
    day.books.add(bookKey(row.book));
  }
  return [...byLanguage].map(([language,days])=>({ language,
    activity:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(day=>({...day,books:[...day.books]})) }));
}
