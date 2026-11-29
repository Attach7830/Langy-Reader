import test from 'node:test';
import assert from 'node:assert/strict';
import { dictionarySource, onlineDictionary } from '../desktop/online-dictionary.js';

const page = 'https://en.wiktionary.org/wiki/r%C3%A1pido';
const entry = {
  source: { url: page },
  entries: [
    { language: { code: 'pt' }, senses: [{ definition: 'A different language.' }] },
    { language: { code: 'es' }, partOfSpeech: 'adjective', synonyms: ['acelerado'],
      senses: [{ definition: 'Able to move at speed.', synonyms: ['veloz', 'veloz'] }, { definition: 'Done in a short time.' }] },
  ],
};

test('desktop web lookup sends the dictionary form and language and keeps synonyms with their sense', async () => {
  const requests = [];
  const lookup = onlineDictionary({ fetchWord: async (url, options) => {
    requests.push({ url, options });
    return Response.json(entry);
  } });
  const word = { word: 'rápidos', lemma: 'ra\u0301pido', language: 'es-MX', context: 'Sample passage', book: 'Example' };
  const result = await lookup(word);
  assert.equal(result.sourceUrl, page);
  assert.deepEqual(result.senses.map(({ terms, label }) => [label, terms]), [
    ['Able to move at speed.', ['veloz']],
    ['', ['acelerado']],
    ['Done in a short time.', []],
  ]);
  assert.equal(requests[0].url, 'https://freedictionaryapi.com/api/v1/entries/es/r%C3%A1pido');
  assert.equal(requests[0].options.redirect, 'error');
  assert.deepEqual(await lookup(word), result);
  assert.equal(requests.length, 1);
});

test('desktop web lookup recovers after the provider throttles or has no entry', async () => {
  let time = 3_570_000, calls = 0;
  const lookup = onlineDictionary({ now: () => time, fetchWord: async () => {
    calls++;
    if (calls === 1) return new Response(null, { status: 429 });
    if (calls === 2) return Response.json({ entries: [] });
    return Response.json(entry);
  } });
  const word = { word: 'Rápido', language: 'es' };
  assert.deepEqual(await lookup(word), { senses: [] });
  assert.deepEqual(await lookup(word), { senses: [] });
  assert.equal(calls, 1);
  time += 31_000;
  assert.equal((await lookup(word)).sourceUrl, page);
  assert.equal(calls, 3);
  assert.deepEqual(await lookup(word, AbortSignal.abort()), { senses: [] });
  assert.deepEqual(await lookup({ word: 'rápido', language: 'all' }), { senses: [] });
  assert.equal(calls, 3);
});

test('desktop web lookup links to Wiktionary word pages and keeps network failures recoverable', async () => {
  assert.equal(dictionarySource(page), page);
  assert.equal(dictionarySource('https://en.wiktionary.org/wiki/medical_school'), 'https://en.wiktionary.org/wiki/medical_school');
  assert.equal(dictionarySource('https://example.invalid/wiki/rápido'), '');
  assert.equal(dictionarySource('https://en.wiktionary.org/'), '');
  let calls = 0;
  const lookup = onlineDictionary({ fetchWord: async () => { calls++; throw new TypeError('Offline'); } });
  assert.deepEqual(await lookup({ word: 'rápido', language: 'es' }), { senses: [] });
  assert.deepEqual(await lookup({ word: 'taza', language: 'es' }), { senses: [] });
  assert.equal(calls, 1);
});
