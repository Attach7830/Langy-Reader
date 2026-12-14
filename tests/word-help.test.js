import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openThesaurus } from '../server/thesaurus.js';
import { openAISettings } from '../server/ai.js';
import { openAICache } from '../server/ai-cache.js';

const mango = { mode: 'context', language: 'pt-BR', word: 'inchada', lemma: 'inchado', pos: 'ADJ',
  context: 'O verde da manga-espada inchada; o verde da mesma manga amadurecendo.' };
const circular = 'inchada refere-se a uma manga-espada que está madura e inchada, indicando seu estado de desenvolvimento.';
const clear = 'Mais cheia. A manga cresceu e ganhou volume.';

async function fixture(t, answers, provider = 'ollama') {
  const dir = await mkdtemp(join(tmpdir(), 'langy-word-'));
  const model = await openAISettings(dir, false);
  await model.save({ provider, baseUrl: 'http://local-ai.test', model: 'test' });
  const cache = openAICache(dir, { policy: () => ({ enabled: true, owner: 'reader' }), identity: model.cacheIdentity });
  const ai = cache.wrap(model), calls = [];
  t.after(async () => { cache.close(); await rm(dir, { recursive: true, force: true }); });
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const { messages } = JSON.parse(body);
    calls.push(messages);
    const text = answers.shift();
    return Response.json(provider === 'openai' ? { choices: [{ message: { content: text } }] }
      : { message: { content: JSON.stringify({ text }) } });
  });
  return { calls, word: (body) => ai.word(body, new AbortController().signal) };
}

test('regional Mexican dictionary forms work without a lemma or AI, and word help receives the sense', async t => {
  const lookup = openThesaurus();
  for (const [word, equivalent] of [['esculcar', 'registrar'], ['Esculcó', 'registró'], ['esculqué', 'registré'],
    ['esculquen', 'registren'], ['esculcando', 'registrando'], ['esculcaban', 'registraban']]) {
    const [sense] = lookup({ language: 'es-MX', word }).senses;
    assert.equal(sense.lemma, 'esculcar');
    assert.equal(sense.terms[0], equivalent);
    assert.match(sense.url, /asale.org\/damer\/esculcar/);
  }
  assert.equal(lookup({ language: 'es', word: 'petaca' }).senses[0].terms[0], 'maleta');
  assert.equal(lookup({ language: 'es', word: 'esculpió' }).senses?.some(s => s.lemma === 'esculcar') ?? false, false);
  const f = await fixture(t, ['rummaged through']);
  await f.word({ language: 'es', word: 'esculcó', mode: 'translation', context: 'La esculcó.' });
  assert.match(JSON.stringify(f.calls), /registró/);
  assert.match(JSON.stringify(f.calls), /rummage through/);
});

test('Portuguese reading note preserves the hovered form and distinguishes size from ripeness', () => {
  const lookup = openThesaurus();
  for (const [word, term] of [['inchada','mais cheia'], ['inchado','mais cheio'], ['inchadas','mais cheias'], ['inchados','mais cheios']]) {
    const result = lookup({ ...mango, mode: 'synonyms', word });
    assert.equal(result.senses[0].labelLanguage, 'pt');
    assert.match(result.senses[0].label, /ganhou volume/u);
    assert.deepEqual(result.senses[0].terms, [term]);
  }
  assert.deepEqual(lookup({ language: 'es', word: 'tiliches', lemma: 'tiliche' }).senses[0].terms, ['trastos', 'cachivaches']);
});

test('missing synonyms get a direct equivalent and retry the circular Portuguese popup once', async (t) => {
  const f = await fixture(t, [circular, clear]);
  assert.equal(await f.word(mango), clear);
  assert.equal(await f.word(mango), clear);
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[0][0].content, /Portuguese/u);
  assert.match(f.calls[0][1].content, /synonym or short replacement/u);
  assert.match(f.calls[0][1].content, /"lemma":"inchado","partOfSpeech":"ADJ"/u);
  assert.match(f.calls[1][1].content, /only a short substitute/u);
  assert.ok(f.calls[1][1].content.includes(mango.context));
});

test('a lemma echo and a copied passage are both rejected and remain retryable', async (t) => {
  const f = await fixture(t, ['INCHADO.', mango.context, clear], 'openai');
  const body = { ...mango, mode: 'definition' };
  await assert.rejects(f.word(body), /AI repeated/u);
  assert.equal(f.calls.length, 2);
  assert.equal(await f.word(body), clear);
  assert.equal(f.calls.length, 3);
});

test('a copied passage without the headword retries, while translations and substrings remain valid', async (t) => {
  const excerpt = 'The path to the village runs along the cliffs above the sea.';
  const f = await fixture(t, [excerpt, 'A small settlement.', 'A narrow strip of leather.', 'radio']);
  assert.equal(await f.word({ language: 'en', word: 'hamlet', mode: 'context', context: excerpt + ' We reached the hamlet.' }), 'A small settlement.');
  assert.equal(await f.word({ language: 'en', word: 'row', mode: 'definition' }), 'A narrow strip of leather.');
  assert.equal(await f.word({ language: 'es', word: 'radio', mode: 'translation', translationLanguage: 'en' }), 'radio');
  assert.equal(f.calls.length, 4);
});
