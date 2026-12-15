import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { demoSamples } from './demo-samples.js';
import { RequestError } from './books.js';

const read = name => JSON.parse(readFileSync(new URL('./demo-media/' + name, import.meta.url), 'utf8'));
const recordings = new Map([
  ['demo-story-en', { id: 'demo-note-v2', file: 'note-in-the-book', ...read('note-in-the-book.json') }],
  ['demo-story-zh', { id: 'demo-umbrella-v1', file: 'blue-umbrella', ...read('blue-umbrella.json') }],
  ['sample', { id: 'demo-coffee-v3', file: 'coffee-spanish', ...read('coffee-spanish.json') }],
]);
const translations = read('translations.json');
const sampleIDs = new Set(['sample', ...demoSamples.map(sample => sample.id)]);
const coverNames = new Map([['sample','coffee'],['demo-story-en','note'],['demo-story-zh','umbrella']]);
const sampleCategories = new Set(['spanish', ...demoSamples.map(sample => sample.categoryId)]);

// Fixed original sample media only. No external providers, writes, or visitor
// content are exposed by these demo endpoints.
export function demoRecording(book, key, text) {
  const recording = recordings.get(book.id);
  if (!recording?.sections.some(s=>s.key===key && s.text===text)) return null;
  let duration=0;
  const segments=recording.sections.map(section=>{
    const start=duration;
    duration+=section.duration;
    return {key:section.key,start,end:duration,scale:1,title:section.title};
  });
  return { id:recording.id, state:'ready', name:'Sample narration', kind:'generated', duration,
    url:'/api/books/'+book.id+'/audio/'+recording.id, segments,
    markers:segments.map(s=>({time:s.start,title:s.title})),complete:segments.length,total:segments.length };
}
export function demoTimings(book,key,text,id) {
  const recording=recordings.get(book.id);
  if(!recording || (id && id!==recording.id)) return null;
  return recording.sections.find(s=>s.key===key && s.text===text)?.timings ?? null;
}
export function demoCoverPath(book) {
  const name = coverNames.get(book.id);
  return name ? fileURLToPath(new URL('./demo-media/' + name + '.webp',import.meta.url)) : null;
}
export function demoAudioPath(book, id) {
  const recording = recordings.get(book.id);
  if (recording && id === recording.id)
    return fileURLToPath(new URL('./demo-media/' + recording.file + '.mp3', import.meta.url));
  return null;
}
export function demoTranslationJobs(book) {
  const sample = translations[book.id];
  if (!sample || book.l1Folder) return [];
  const total = sample.sections.reduce((sum, s) => sum+s.pairs.length, 0);
  return [{ id: 'demo-translation-' + book.id, state: 'ready', target: sample.target, complete: total, total }];
}
export function readDemoTranslation(book, target, key) {
  const job = demoTranslationJobs(book).find(j => j.target === target);
  if (!job) return { job: null };
  const section = translations[book.id].sections.find(s => s.key === key);
  return section ? { job, text: section.text, pairs: section.pairs } : { job };
}
// The actual OPDS router serves ONLY the three immutable original stories
// via this adapter. Even guessed private IDs and search queries cannot
// access visitor uploads nor visitor-specific progress/preferences.
export function publicSampleLibrary(library) {
  return {
    instanceId: 'public-samples',
    snapshot() {
      const { books, categories } = library.snapshot();
      const samples = books.filter(b=>sampleIDs.has(b.id)).map(b=>({...b,thumbnailType:'image/webp'}));
      return { books: samples, categories: categories.filter(c=>sampleCategories.has(c.id)), updatedAt: Math.max(1, ...samples.map(b=>b.updatedAt || b.addedAt)) };
    },
    getBook(id) {
      if (!sampleIDs.has(id)) throw new RequestError(404,'Book not found.');
      return {...library.getBook(id),thumbnailType:'image/webp'};
    },
    filePath: book => library.filePath(book),
    coverPath: book => demoCoverPath(book),
  };
}
