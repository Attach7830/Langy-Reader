import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import yauzl from 'yauzl';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const electronVersion = '45.5.0';
const electronSha256 = '20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd';
const electronZip = `electron-v${electronVersion}-win32-x64.zip`;
const dictionaries = ['wordnet.sqlite', 'wiktionary.sqlite', 'mandarin.sqlite'].map((file) => 'server/thesaurus-data/' + file);
const libraryModules = ['books', 'cover-images', 'demo-samples', 'mandarin', 'public-download', 'reading-lexicon', 'sample', 'thesaurus']
  .map((name) => `server/${name}.js`);
const name = 'Langy Reader';
const output = join(root, 'desktop', 'dist-release', 'Langy-Reader-Windows-x64.zip');
const temporaryOutput = output.replace(/\.zip$/u, '.pending.zip');
const stage = await mkdtemp(join(tmpdir(), 'langy-windows-'));
const folder = join(stage, name), application = join(folder, 'resources', 'app');

async function extractRuntime() {
  let archive = process.env.LANGY_ELECTRON_WINDOWS_ZIP;
  if (!archive) {
    archive = join(stage, electronZip);
    const url = `https://github.com/electron/electron/releases/download/v${electronVersion}/${electronZip}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(240_000) });
    if (!response.ok || !response.body) throw new Error(`Could not download the Windows runtime (HTTP ${response.status}).`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest('hex') !== electronSha256) throw new Error('The Electron ZIP checksum did not match.');
  const zip = await yauzl.openPromise(archive, { autoClose: false });
  try {
    for await (const entry of zip.eachEntry()) {
      const destination = resolve(folder, entry.fileName);
      if (!destination.startsWith(folder + sep)) throw new Error('Unexpected path in the Electron ZIP.');
      if (entry.fileName.endsWith('/')) { await mkdir(destination, { recursive: true }); continue; }
      await mkdir(dirname(destination), { recursive: true });
      await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(destination, { flags: 'wx' }));
    }
  } finally { zip.close(); }
}

try {
  // Fail the package build if a bundled dictionary or the renderer is missing.
  for (const filename of ['desktop/dist/index.html', ...dictionaries]) {
    try { await access(join(root, filename)); }
    catch { throw new Error(`Missing ${filename}. Run npm run build:desktop and npm run build:thesaurus first.`); }
  }
  await extractRuntime();
  await rename(join(folder, 'electron.exe'), join(folder, 'Langy Reader.exe'));
  await rm(join(folder, 'resources', 'default_app.asar'), { force: true });
  await mkdir(application, { recursive: true });
  const cpFromRoot = (file) => cp(join(root, file), join(application, file), { recursive: true });
  const files = ['desktop/dist', 'desktop/main.js', 'desktop/local-library.js', 'desktop/online-dictionary.js', 'shared', 'src/assets/langy-icon.png', 'LICENSE.txt',
    'package-lock.json', 'server/thesaurus-data/licenses', ...libraryModules, ...dictionaries];
  await Promise.all(files.map((file) => cpFromRoot(file)));
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Use npm run package:windows.');
  await writeFile(join(application, 'package.json'), JSON.stringify({
    name: manifest.name, productName: name, version: manifest.version, type: 'module', main: 'desktop/main.js',
    dependencies: manifest.dependencies, devDependencies: manifest.devDependencies, overrides: manifest.overrides,
  }));
  await run(process.execPath, [npm, 'ci', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: application });

  // The renderer already contains the font files. Retain attribution without shipping them twice.
  const fontRoot = join(application, 'node_modules', '@fontsource'), fontLicenses = join(application, 'font-licenses');
  await mkdir(fontLicenses);
  for (const font of await readdir(fontRoot)) await cp(join(fontRoot, font, 'LICENSE'), join(fontLicenses, font + '.txt'));
  await rm(fontRoot, { recursive: true });
  await writeFile(join(folder, 'Read me.txt'), [
    'Langy Reader for Windows (64-bit)',
    '',
    'Extract the complete folder and open Langy Reader.exe.',
    'Use Add books to copy EPUB and PDF files into the local library.',
    'Word lookup uses online entries from Wiktionary via FreeDictionaryAPI.com with a bundled offline dictionary.',
    'Turn off Look up words online in Reading settings to use the bundled dictionaries.',
    'Bookmarks and reading progress are saved on this PC.',
    'Back up %APPDATA%\\Langy Reader to preserve your library and settings.',
    'This preview is unsigned.',
    '',
  ].join('\r\n'));

  await mkdir(dirname(output), { recursive: true });
  await rm(temporaryOutput, { force: true });
  if (process.platform === 'win32') await run('tar.exe', ['-a', '-cf', temporaryOutput, '-C', stage, name]);
  else await run('zip', ['-q', '-4', '-r', temporaryOutput, name], { cwd: stage });
  await rename(temporaryOutput, output);
  console.log(output);
} finally {
  await rm(temporaryOutput, { force: true });
  await rm(stage, { recursive: true, force: true });
}
