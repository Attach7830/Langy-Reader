import { readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
async function files(dir, prefix) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => entry.isDirectory() ? files(join(dir, entry.name), `${prefix}/${entry.name}`) : `${prefix}/${entry.name}`))).flat();
}
const urls = ['/', '/manifest.webmanifest', '/app-icon.png', '/offline-range.js', '/service-worker.js', ...await files('dist/assets', '/assets')];
for (const name of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) urls.push(...await files(`node_modules/pdfjs-dist/${name}`, `/pdf-assets/${name}`));
await copyFile('src/assets/langy-icon.png', 'dist/app-icon.png');
await writeFile('dist/offline-assets.json', JSON.stringify({ version: createHash('sha256').update(JSON.stringify(urls)).digest('hex'), assets: urls }));

// The hosting connector accepts smaller binary parts. Serve one seekable MP4,
// outside /assets so offline installation never preloads the walkthrough.
const mediaDir = 'src/demo-media';
const parts = (await readdir(mediaDir)).filter(name => /^langy\.mp4\.part-\d+$/u.test(name)).sort();
const demo = Buffer.concat(await Promise.all(parts.map(name => readFile(join(mediaDir, name)))));
if (createHash('sha256').update(demo).digest('hex') !== '3520f7ee61cd3e9227b02d46f96e4adc2fd39ccbc75bdf543ae58db12fec7266') {
  throw new Error('Missing or invalid Langy demo video parts');
}
await writeFile('dist/langy-demo-voiced.mp4', demo);
