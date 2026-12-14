import { baseLanguage } from './language.js';

export const translationLanguages = 'en es pt pt-BR pt-PT zh zh-Hans zh-Hant fr it ja hi de ko ar ru nl pl sv tr'.split(' ');

export function canTranslateTo(book, target) {
  const language = baseLanguage(target, '');
  return Boolean(language) && (baseLanguage(book.language) !== language ||
    book.languages?.some(code => baseLanguage(code) !== language) === true);
}

// Lists arrive newest first. Prefer the exact language tag before regional
// alternatives and keep a failed attempt from obscuring a usable translation.
export function preferredTranslation(jobs, native) {
  const usable = jobs.filter(job => job.state !== 'error' || job.complete);
  const choices = usable.length ? usable : jobs;
  const language = baseLanguage(native, '');
  const matching = language ? choices.filter(job => baseLanguage(job.target) === language) : [];
  return matching.find(job => job.target === native) || matching.find(job => job.target === language)
    || matching.find(job => job.state === 'ready') || matching[0]
    || choices.find(job => job.state === 'ready') || choices[0] || null;
}
