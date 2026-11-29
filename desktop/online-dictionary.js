import { baseLanguage } from '../shared/language.js';

const api = 'https://freedictionaryapi.com/api/v1/entries/';
const wiki = 'https://en.wiktionary.org';
const maxBytes = 1024 * 1024;
const maxSenses = 8;
const miss = Object.freeze({ senses: [] });
const list = (value) => Array.isArray(value) ? value : [];

function dictionaryWord(value) {
  const word = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  return word.length <= 100 && /\p{L}/u.test(word) && /^[\p{L}\p{M}\p{N} .'’\p{Pd}]+$/u.test(word) ? word : '';
}

export function dictionarySource(value) {
  if (typeof value !== 'string' || value.length > 1024) return '';
  try {
    const url = new URL(value);
    if (url.origin !== wiki || url.username || url.password || url.search || !url.pathname.startsWith('/wiki/')) return '';
    const title = decodeURIComponent(url.pathname.slice('/wiki/'.length)).replaceAll('_', ' ');
    return dictionaryWord(title) ? url.href : '';
  } catch { return ''; }
}

async function dictionaryJSON(response) {
  if (!response.body) return null;
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error('Dictionary response exceeds the size limit.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}

function readEntry(data, language, word) {
  const sourceUrl = dictionarySource(data?.source?.url);
  if (!sourceUrl) return miss;
  const forms = (items) => [...new Set(list(items).map(dictionaryWord).filter((term) => term && term !== word))].slice(0, 8);
  const senses = [];
  function add(label, terms, partOfSpeech) {
    if (label || terms.length) senses.push({ label, labelLanguage: 'en', terms, partOfSpeech });
  }
  for (const entry of list(data.entries).slice(0, 20)) {
    if (entry?.language?.code !== language) continue;
    const partOfSpeech = typeof entry.partOfSpeech === 'string' ? entry.partOfSpeech.slice(0, 40) : '';
    const definitions = list(entry.senses).slice(0, 24).flatMap((sense) => [sense, ...list(sense?.subsenses).slice(0, 8)]);
    const entryTerms = forms(entry.synonyms);
    for (const definition of definitions) {
      const label = typeof definition?.definition === 'string' ? definition.definition.trim() : '';
      const terms = forms(definition?.synonyms);
      if (definitions.length === 1) for (const term of entryTerms) if (!terms.includes(term) && terms.length < 8) terms.push(term);
      add(label.length <= 4000 ? label : '', terms, partOfSpeech);
    }
    if (definitions.length !== 1) {
      const additional = entryTerms.filter((term) => !senses.some((sense) => sense.partOfSpeech === partOfSpeech && sense.terms.includes(term)));
      add('', additional, partOfSpeech);
    }
  }
  if (!senses.length) return miss;
  const selected = [...new Set([senses[0], ...senses.filter((sense) => sense.terms.length), ...senses])].slice(0, maxSenses);
  return { senses: selected, sourceUrl };
}

export function onlineDictionary({ fetchWord = globalThis.fetch, now = Date.now } = {}) {
  const cache = new Map();
  let retryAt = 0, active = 0;

  async function lookup(word, language, signal) {
    if (signal.aborted) return null;
    const key = JSON.stringify([language, word]);
    const stored = cache.get(key);
    if (stored?.until > now()) {
      cache.delete(key);
      cache.set(key, stored);
      return stored.result;
    }
    if (retryAt > now() || active >= 3) return null;
    active++;
    try {
      const response = await fetchWord(api + language + '/' + encodeURIComponent(word), {
        signal, redirect: 'error', headers: { Accept: 'application/json',
          'User-Agent': 'LangyReaderWindows/0.1 (https://github.com/Attach7830/Langy-Reader)' },
      });
      if (!response.ok) await response.body?.cancel();
      if (response.status === 429) {
        retryAt = (Math.floor(now() / 3_600_000) + 1) * 3_600_000;
        return null;
      }
      if (!response.ok && response.status !== 404) {
        retryAt = Math.max(retryAt, now() + 30_000);
        return null;
      }
      const result = response.status === 404 ? miss : readEntry(await dictionaryJSON(response), language, word);
      cache.set(key, { result, until: now() + (result.senses.length ? 8 * 3_600_000 : 600_000) });
      if (cache.size > 400) cache.delete(cache.keys().next().value);
      return result;
    } finally { active--; }
  }

  return async ({ word, language, lemma }, callerSignal) => {
    const term = dictionaryWord(word);
    const lang = typeof language === 'string' && language.length <= 35 ? baseLanguage(language, '') : '';
    if (!term || !/^[a-z]{2,3}$/u.test(lang) || lang === 'all') return miss;
    const deadline = AbortSignal.timeout(8000);
    const signal = callerSignal ? AbortSignal.any([callerSignal, deadline]) : deadline;
    const headword = dictionaryWord(lemma);
    try {
      for (const candidate of new Set([headword || term, term, term.toLocaleLowerCase(lang)])) {
        const result = await lookup(candidate, lang, signal);
        if (!result || result.senses.length) return result || miss;
      }
    } catch {
      if (!callerSignal?.aborted) retryAt = Math.max(retryAt, now() + 30_000);
    }
    return miss;
  };
}
