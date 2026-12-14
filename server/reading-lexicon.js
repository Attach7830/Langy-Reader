// Short reading notes and regional equivalents written for Langy from the cited sources.
// -car keeps the /k/ sound before e. Return synonyms in the hovered form
// even if the analyser didn't recognise a regional verb (esculqué, esculcó).
const esculcar = Object.fromEntries((
  'ar ando ado ada ados adas o as a amos áis an á ad ' +
  'aba abas ábamos abais aban é aste ó asteis aron e es emos éis en ' +
  'ara aras áramos arais aran ase ases ásemos aseis asen ' +
  'aré arás ará aremos aréis arán aría arías aríamos aríais arían'
).split(' ').map(end => [(/^[eé]/u.test(end) ? 'esculqu' : 'esculc') + end, ['registr' + end, 'revis' + end]]));

const notes = [
  {
    lemma: 'esculcar', forms: esculcar, region: 'MX', english: 'to rummage through, to search',
    label: 'En México, buscar algo revolviendo o revisando lo que hay dentro de un lugar, una bolsa o los bolsillos.',
    source: 'Diccionario de americanismos · ASALE',
    url: 'https://www.asale.org/damer/esculcar',
  },
  {
    lemma: 'petaca', region: 'MX', english: 'a suitcase or small trunk',
    forms: { petaca: ['maleta', 'baúl'], petacas: ['maletas', 'baúles'] },
    label: 'En México, puede ser una maleta o un baúl pequeño donde se guardan pertenencias.',
    source: 'Diccionario de americanismos · ASALE',
    url: 'https://www.asale.org/damer/petaca',
  },
  {
    language: 'pt', lemma: 'inchado',
    forms: { inchado: ['mais cheio'], inchada: ['mais cheia'], inchados: ['mais cheios'], inchadas: ['mais cheias'] },
    label: 'Que ganhou volume. Uma fruta pode ficar assim antes de amadurecer.',
    source: 'Nota de leitura · Priberam',
    url: 'https://dicionario.priberam.org/inchado',
    readingNote: true,
  },
  {
    lemma: 'tiliche', region: 'MX',
    forms: { tiliche: ['trasto', 'cachivache'], tiliches: ['trastos', 'cachivaches'] },
    label: 'Pertenencias viejas o de poco valor.',
    source: 'Diccionario del español de México',
    url: 'https://dem.colmex.mx/ver/tiliche',
  },
  {
    lemma: 'entilichada', region: 'MX',
    forms: { entilichada: [] },
    label: 'Llena de trastos o de muebles guardados.',
    source: 'Pedro Páramo · nota de lectura',
    url: 'https://bindani.izt.uam.mx/downloads/5t34sj77k?locale=es',
    readingNote: true,
  },
  {
    lemma: 'saponaria',
    forms: { saponaria: ['jabonera'], saponarias: ['jaboneras'] },
    label: 'Planta herbácea conocida como jabonera.',
    source: 'Diccionario de la lengua española',
    url: 'https://dle.rae.es/saponaria',
  },
];

const byForm = new Map(notes.flatMap(({ language = 'es', lemma, forms, ...note }) => Object.entries(forms).map(([word, terms]) => [
  language + ':' + word, { ...note, lemma, terms, labelLanguage: language },
])));

export function readingNotes(language, word) {
  const note = byForm.get(language + ':' + word);
  return note ? [note] : [];
}

// Supply only locally attested possibilities. A flask may still be a
// petaca, for example. The surrounding text decides between senses.
export function spanishRegionalHints(text, target = '') {
  const matches = new Map();
  for (const [word] of text.normalize('NFC').toLowerCase().matchAll(/[\p{L}\p{M}]+/gu)) {
    const note = byForm.get('es:' + word);
    if (note?.region && !matches.has(note.lemma)) matches.set(note.lemma, {
      word, lemma: note.lemma, sense: note.label, equivalents: note.terms,
      english: /^en(?:-|$)/iu.test(target) ? note.english : undefined,
    });
  }
  return [...matches.values()];
}
