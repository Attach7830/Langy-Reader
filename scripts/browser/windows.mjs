import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sampleBook } from '../../server/sample.js';

const [executable, playwrightPath, ...flags] = process.argv.slice(2);
if (!executable || !playwrightPath) throw new Error('Pass the desktop executable and the Playwright entry point.');
const { _electron: electron } = await import(pathToFileURL(resolve(playwrightPath)).href);
const folder = await mkdtemp(join(tmpdir(), 'langy-windows-smoke-'));
const profile = join(folder, 'profile');
let application;

function fixturePdf() {
  const first = 'BT /F1 20 Tf 40 220 Td (First fixture page.) Tj ET';
  const second = 'BT /F1 20 Tf 40 220 Td (Second fixture page.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    ...[5, 6].map((number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 260] /Resources << /Font << /F1 7 0 R >> >> /Contents ${number} 0 R >>`),
    ...[first, second].map((text) => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  return pdf + `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

async function launch() {
  application = await electron.launch({ executablePath: resolve(executable), args: ['--user-data-dir=' + profile, ...flags] });
  const page = await application.firstWindow();
  page.setDefaultTimeout(15_000);
  await page.getByRole('button', { name: 'El café de la esquina', exact: true }).first().waitFor();
  return page;
}

try {
  const pdf = join(folder, 'Offline fixture.pdf'), epub = join(folder, 'Offline fixture.epub');
  await writeFile(pdf, fixturePdf());
  await writeFile(epub, await sampleBook({ title: 'Imported EPUB', language: 'es' }));
  let page = await launch();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => fetch('https://example.invalid/').then(() => false, () => true)), true);
  const dictionary = await page.evaluate(async () => {
    const response = await fetch('/api/dictionary/word', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ word: 'libro', language: 'es' }),
    });
    return response.json();
  });
  assert.ok(dictionary.senses?.length, 'the bundled Spanish dictionary has definitions');
  await page.locator('#book-files').setInputFiles([pdf, epub]);
  await page.getByRole('button', { name: 'Offline fixture', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Imported EPUB', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#open-sections').disabled);
  const heading = page.frameLocator('#viewer iframe').getByRole('heading', { name: 'Una taza para llevar', exact: true });
  await heading.waitFor();
  assert.match(await page.locator('#reading-page').textContent(), /^Page \d+ of \d+$/u);

  await page.evaluate(() => {
    const original = window.fetch;
    window.dictionaryQueries = [];
    window.fetch = (url, options) => {
      if (url !== '/api/dictionary/online') return original(url, options);
      window.dictionaryQueries.push(JSON.parse(options.body));
      return Promise.resolve(Response.json({ sourceUrl: 'https://en.wiktionary.org/wiki/taza',
        senses: [{ label: 'A drinking vessel with a handle.', terms: ['tacita'], labelLanguage: 'en', partOfSpeech: 'noun' }] }));
    };
  });
  async function hoverWord() {
    const [x, y] = await heading.evaluate(async (element) => {
      const doc = element.ownerDocument;
      await doc.fonts.ready;
      const frame = doc.defaultView.frameElement.getBoundingClientRect();
      const node = element.firstChild, from = node.data.indexOf('taza'), range = doc.createRange();
      range.setStart(node, from);
      range.setEnd(node, from + 4);
      const word = range.getBoundingClientRect();
      return [frame.left + (word.left + word.right) / 2, frame.top + (word.top + word.bottom) / 2];
    });
    await page.mouse.move(2, 2);
    await page.mouse.move(x, y);
  }
  await hoverWord();
  const popup = page.locator('#word-help');
  await popup.getByRole('button', { name: 'Online', exact: true }).click();
  await popup.getByText('A drinking vessel with a handle.', { exact: true }).waitFor();
  await popup.getByText('Synonyms · tacita', { exact: true }).waitFor();
  assert.equal(await popup.getByRole('link', { name: 'Wiktionary' }).getAttribute('href'), 'https://en.wiktionary.org/wiki/taza');
  await popup.getByRole('button', { name: 'Bundled', exact: true }).click();
  assert.ok(await popup.locator('.word-sense').isVisible());
  const requests = await page.evaluate(() => window.dictionaryQueries);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].word, 'taza');
  assert.equal(requests[0].language, 'es');
  assert.ok(Object.keys(requests[0]).every((key) => ['word', 'language', 'lemma'].includes(key)));
  await page.getByRole('button', { name: 'Reading settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Reading settings' });
  await settings.getByLabel('Look up words online').uncheck();
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await hoverWord();
  await popup.locator('.word-sense').waitFor();
  assert.equal(await popup.getByRole('button', { name: 'Online', exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => window.dictionaryQueries.length), 1);
  await page.getByRole('button', { name: 'Library', exact: true }).click();

  await page.getByRole('button', { name: 'Offline fixture', exact: true }).click();
  await page.getByText('First fixture page.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await page.getByText('Second fixture page.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Bookmarks', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bookmarks', exact: true });
  await dialog.getByLabel('Note (optional)').fill('Saved offline');
  await dialog.getByRole('button', { name: 'Save this reading position' }).click();
  await dialog.getByText('Saved offline', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await application.close();

  page = await launch();
  await page.getByRole('button', { name: 'Offline fixture', exact: true }).click();
  await page.getByText('Second fixture page.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Bookmarks', exact: true }).click();
  await page.getByRole('dialog', { name: 'Bookmarks', exact: true }).getByText('Saved offline', { exact: true }).waitFor();
  console.log('Desktop reader verified both formats, online and bundled dictionary popup results, and restart persistence.');
} finally {
  await application?.close();
  await rm(folder, { recursive: true, force: true });
}
