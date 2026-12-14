import { interfaceLanguages } from '../shared/interface-languages.js';

const codes = `
  aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy
  da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu
  hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg
  li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or
  os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta
  te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu
  acm acq aeb als apc ars ary arz ast awa azj ban bho bjn ceb fur ilo kea lij lmo mag mai min pag pap scn szl tpi uzn vec war ydd
  ar-EG de-AT en-GB es-419 fa-AF fr-CA nb-NO pt-BR pt-PT sr-Latn yue zh-Hans zh-Hant
`.trim().split(/\s+/u);

const english = new Intl.DisplayNames('en', { type: 'language' });
const displayNames = new Map([['en',english]]);
export function languageLabel(code, locale = 'en') {
  if (locale !== 'en' && displayNames.has(locale)) return displayNames.get(locale).of(code);
  const language = new Intl.Locale(code);
  if (language.language === 'zh') {
    const script = language.script === 'Hans' ? 'Simplified' : language.script === 'Hant' ? 'Traditional' : '';
    return `Mandarin Chinese${script ? ` (${script})` : ''}${language.region ? ` · ${english.of(code)}` : ''}`;
  }
  return english.of(code);
}
export const languageOptions = codes.map((code) => ({ code, label: languageLabel(code) }))
  .sort((a, b) => a.label.localeCompare(b.label));
const localizedNames = new Map();
for (const { code, label } of languageOptions) localizedNames.set(label.toLocaleLowerCase(), code);
for (const locale of interfaceLanguages) {
  const names = new Intl.DisplayNames(locale, { type: 'language' });
  displayNames.set(locale, names);
  for (const code of codes) if (!localizedNames.has(names.of(code).toLocaleLowerCase())) localizedNames.set(names.of(code).toLocaleLowerCase(), code);
}

export function parseLanguage(value) {
  const text = value.trim();
  const alias = { mandarin: 'zh', 'mandarin chinese': 'zh', 'mandarin (simplified)': 'zh-Hans', 'mandarin (traditional)': 'zh-Hant',
    'simplified chinese': 'zh-Hans', 'traditional chinese': 'zh-Hant' }[text.toLowerCase()];
  if (alias) return alias;
  const choice = localizedNames.get(text.toLocaleLowerCase());
  try { return choice ?? Intl.getCanonicalLocales(text.replaceAll('_', '-'))[0] ?? ''; }
  catch { return ''; }
}
