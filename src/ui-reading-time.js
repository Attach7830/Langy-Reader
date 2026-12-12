import { languageName } from './settings.js';
import { readingDuration } from '../shared/profile-calendar.js';
export { readingDuration };
export function showReadingTime(summary) {
  document.querySelector('#reading-time-total').textContent = `Total reading time: ${readingDuration(summary?.totalMs)}`;
  document.querySelector('#reading-time-languages').textContent = summary?.byLanguage?.length
    ? summary.byLanguage.map((row) => `${row.language === 'zh' ? 'Mandarin' : languageName(row.language)}: ${readingDuration(row.milliseconds)}`).join(' · ')
    : 'Reading time will appear here as you read.';
}
