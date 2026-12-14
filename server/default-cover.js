import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';

import { cjk, height, paintCover, width } from '../shared/cover-art.js';
export { titleLines } from '../shared/cover-art.js';

function font(name, file) {
  const path = fileURLToPath(new URL('../node_modules/' + file, import.meta.url));
  GlobalFonts.registerFromPath(path, name);
}
font('CoverSerif','@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2');
font('CoverSans','pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf');
font('CoverBold','pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf');
let hanFonts = false;
export async function renderDefaultCover({title, author, coverStyle}) {
  title = title || 'Your book';
  if (!hanFonts && cjk.test(title + (author || ''))) {
    font('CoverSC','@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2');
    font('CoverTC','@fontsource/noto-sans-tc/files/noto-sans-tc-chinese-traditional-400-normal.woff2');
    hanFonts = true;
  }
  const canvas = createCanvas(width,height), ctx = canvas.getContext('2d');
  paintCover(ctx, {title, author, coverStyle});
  return canvas.encode('png');
}
