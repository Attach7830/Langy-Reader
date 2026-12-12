// Short reading notes and regional equivalents written for Langy from the cited sources.
const notes = [
  {
    language: 'pt', lemma: 'inchado',
    forms: { inchado: ['mais cheio'], inchada: ['mais cheia'], inchados: ['mais cheios'], inchadas: ['mais cheias'] },
    label: 'Que ganhou volume. Uma fruta pode ficar assim antes de amadurecer.',
    source: 'Nota de leitura · Priberam',
    url: 'https://dicionario.priberam.org/inchado',
    readingNote: true,
  },
  {
    lemma: 'tiliche',
    forms: { tiliche: ['trasto', 'cachivache'], tiliches: ['trastos', 'cachivaches'] },
    label: 'Pertenencias viejas o de poco valor.',
    source: 'Diccionario del español de México',
    url: 'https://dem.colmex.mx/ver/tiliche',
  },
  {
    lemma: 'entilichada',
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
