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
  await page.frameLocator('#viewer iframe').getByRole('heading', { name: 'Una taza para llevar', exact: true }).waitFor();
  assert.match(await page.locator('#reading-page').textContent(), /^Page \d+ of \d+$/u);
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
  console.log('Desktop reader imported and opened EPUB and PDF files, looked up a word, and restored page 2 and its bookmark after restart.');
} finally {
  await application?.close();
  await rm(folder, { recursive: true, force: true });
}
