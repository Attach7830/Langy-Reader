import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { interfaceLanguages } from '../shared/interface-languages.js';
import { interfaceLabel, loadInterfaceLanguage, setInterfaceLanguage, translateUI } from '../src/i18n.js';
import { learningLanguages } from '../shared/learning-languages.js';
import { validatePreferences } from '../shared/reader-preferences.js';

test('interface language switches independently, retains select values, and never translates book text, dictionary meanings or reader-created labels', async (t) => {
  const dom = new JSDOM('<h1>Your library</h1><button title="Settings">Settings</button><select><option>Advanced</option></select><div id="viewer">Read</div><span class="book-title">Read</span><p data-user-content>Settings</p><div id="summary-body">Play</div><div id="word-help">Read</div>', { pretendToBeVisual: true });
  const names = ['window', 'document', 'MutationObserver'], before = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  t.after(() => { dom.window.close(); for (const [name, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; });
  setInterfaceLanguage('es'); assert.equal(document.querySelector('h1').textContent, 'Tu biblioteca'); assert.equal(document.querySelector('button').title, 'Ajustes');
  assert.equal(document.querySelector('option').textContent, 'Avanzado'); assert.equal(document.querySelector('select').value, 'Advanced');
  for (const [selector, value] of [['#viewer', 'Read'], ['.book-title', 'Read'], ['[data-user-content]', 'Settings'], ['#summary-body', 'Play'], ['#word-help', 'Read']]) assert.equal(document.querySelector(selector).textContent, value);
  setInterfaceLanguage('pt'); assert.equal(document.querySelector('h1').textContent, 'Sua biblioteca');
  setInterfaceLanguage('zh'); assert.equal(document.querySelector('h1').textContent, '你的书库');
  const button = document.createElement('button'); button.textContent = 'Save offline'; document.body.append(button); await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(button.textContent, '保存以供离线阅读');
  setInterfaceLanguage('en'); assert.equal(document.querySelector('h1').textContent, 'Your library'); assert.equal(button.textContent, 'Save offline');
  assert.equal(translateUI('File size', 'es'), 'Tamaño del archivo');
  assert.equal(translateUI('Podcast mode', 'pt'), 'Modo podcast');
  const chooser = document.createElement('button');
  chooser.setAttribute('aria-label', 'Book options for Read · $&');
  chooser.textContent = 'Retry image';
  document.body.append(chooser);
  for (const locale of interfaceLanguages.slice(1)) {
    assert.doesNotThrow(() => validatePreferences({ uiLanguage:locale }));
    await setInterfaceLanguage(locale);
    assert.equal(document.documentElement.lang, locale);
    assert.equal(document.documentElement.dir, ['ar','ur'].includes(locale) ? 'rtl' : 'ltr');
    assert.notEqual(chooser.textContent, 'Retry image', locale);
    assert.notEqual(chooser.getAttribute('aria-label'), 'Book options for Read · $&', locale);
    assert.ok(chooser.getAttribute('aria-label').includes('Read · $&'),locale);
    assert.notEqual(translateUI('Reading minutes per day'), 'Reading minutes per day', locale);
    assert.notEqual(translateUI('Re-sync audiobooks'), 'Re-sync audiobooks', locale);
    const title = translateUI('Read_$&’s Year in Review 2026');
    assert.ok(title.includes('Read_$&') && title.endsWith(' 2026') && !title.includes('Year in Review'), locale);
    if (locale === 'es') assert.equal(translateUI('ian’s Year in Review'),'Resumen anual de ian');
    assert.equal(document.querySelector('select').value, 'Advanced');
    assert.equal(document.querySelector('#viewer').textContent, 'Read');
  }
  setInterfaceLanguage('en');
  assert.equal(chooser.textContent, 'Retry image');
  assert.equal(chooser.getAttribute('aria-label'), 'Book options for Read · $&');
});
test('Spanish distinguishes opening a book from the open action and the first words of a section', async () => {
  await loadInterfaceLanguage('es');
  const es = value => translateUI(value, 'es');
  assert.equal(es('Opening book…'), 'Abriendo el libro…');
  assert.equal(es('Opening your book…'), 'Abriendo tu libro…');
  assert.equal(es('Open book'), 'Abrir libro');
  assert.equal(es('Open updated book'), 'Abrir el libro actualizado');
  assert.equal(es('Downloading book'), 'Descargando el libro');
  assert.match(es('Jump by heading or opening words.'), /primeras palabras/);
  assert.match(es('Jump by heading or opening words. Reading markers are approximate stops.'), /primeras palabras/);
});

test('Spanish settings distinguish clearing the AI and cover caches from saving them', async () => {
  await loadInterfaceLanguage('es');
  const es = value => translateUI(value, 'es');
  const dom = new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const label = selector => es(dom.window.document.querySelector(selector).textContent.trim());
  assert.equal(label('#language-ai summary'), 'Respuestas guardadas de la IA');
  assert.equal(label('#language-ai label'), 'Guardar y reutilizar las respuestas de la IA');
  assert.equal(label('#clear-ai-cache'), 'Borrar las respuestas guardadas de la IA');
  assert.match(label('#language-ai .field-note'), /se borran las respuestas guardadas/);
  assert.match(es('Saved AI answers cleared. New requests may use tokens.'), /^Se borraron las respuestas guardadas de la IA\./);
  assert.equal(label('#clear-cover-cache'), 'Borrar la caché de portadas');
  assert.match(es('Cached cover images cleared. Covers will load again when needed.'), /^Se borró la caché de portadas\./);
  assert.equal(es('AI connection · OpenAI'), 'Conexión de IA · OpenAI');
  dom.window.close();
});

test('all interface catalogs include the same labels and keep their placeholders', async () => {
  const dom = new JSDOM(await readFile(new URL('../index.html',import.meta.url),'utf8'));
  const values = [...dom.window.document.querySelectorAll('[name="uiLanguage"] option')].map(option => option.value);
  assert.deepEqual(values, interfaceLanguages);
  const complete = new Set();
  for (const el of dom.window.document.querySelectorAll('button,a,summary,option,label,legend,th,dt,h1,h2,h3,h4,[title],[placeholder],[aria-label],[alt]')) {
    if (el.closest('pre,code,kbd,datalist,[data-user-content],#viewer,textarea,.editorial-chapter p,.editorial-chapter li,.editorial-chapter blockquote')) continue;
    const add = text => {
      const key = text?.trim();
      if (key && /[A-Za-z]/u.test(key) && !/^(?:https?:|EPUB$|PDF$|CC-CEDICT$|OAPEN$)|@/u.test(key)) complete.add(key);
    };
    for (const name of ['title','placeholder','aria-label','alt']) add(el.getAttribute(name));
    if (el.matches('button,a,summary,option,label,legend,th,dt,h1,h2,h3,h4')) {
      for (const node of el.childNodes) if (node.nodeType === 3) add(node.data);
    }
  }
  dom.window.close();
  const placeholders = text => (text.match(/\{[a-z]+\}/gu) || []).sort();
  for (const locale of values.slice(1)) {
    await loadInterfaceLanguage(locale);
    const catalog = (await import('../src/locales/'+locale+'.js')).default;
    for (const key of Object.keys(catalog)) complete.add(key);
  }
  for (const locale of values.slice(1)) {
    for (const key of complete) {
      const label = interfaceLabel(key, locale);
      assert.ok(label, locale+' missing '+key);
      assert.ok(label.trim() && !label.includes('<unk>'),locale+' invalid '+key);
      assert.deepEqual(placeholders(label),placeholders(key),locale+' invalid '+key);
    }
  }
});
test('L1 removes native-language book metrics without mutating analysis or changing literal word counts', () => {
  const analysis = { lemmaCount: 9, wordCount: 100, vocabulary: { unit: 'lemmas', count: 7, lemmaCount: 9, characterCount: 3, characters: { total: 10, unique: 3, inventory: '中文书' }, byLanguage: [
    { language: 'en', unit: 'lemmas', count: 7 }, { language: 'es', unit: 'lemmas', count: 2 }, { language: 'zh', unit: 'characters', count: 3 }], languages: ['en', 'es', 'zh'] } };
  const result = learningLanguages(analysis, 'en-US'); assert.equal(result.lemmaCount, 2); assert.equal(result.wordCount, 100); assert.deepEqual(result.vocabulary.languages, ['es', 'zh']);
  assert.equal(analysis.lemmaCount, 9); assert.equal(learningLanguages(analysis, '').vocabulary.languages.length, 3);
  const chinese = learningLanguages(analysis, 'zh-Hant'); assert.equal(chinese.vocabulary.characterCount, 0); assert.equal(chinese.vocabulary.characters.inventory, '');
  assert.doesNotThrow(() => validatePreferences({ uiLanguage: 'pt', nativeLanguage: '', summaryLanguage: 'es' }));
  assert.throws(() => validatePreferences({ uiLanguage: 'anything' })); assert.throws(() => validatePreferences({ nativeLanguage: 'not valid' }));
});
