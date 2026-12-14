import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';

// Fixed proportions match the .76 library thumbnail. Keep the space under
// both corner controls clear even at the narrowest overlaid button size.
const width = 760, height = 1000, left = 88, lineWidth = 600;
const palettes = [['#a34f3b','#fff1d9'],['#435c4e','#f3efdc'],['#474b69','#f0e9fa'],['#a4813d','#24251e']];
const designs = {
  terracotta:['#a14f3c','#fff0d9'], forest:['#21483d','#f1ebd2'], ocean:['#194459','#e6f3ee'],
  midnight:['#171b33','#f3e6c5'], parchment:['#e9d9b6','#3e382b'], plum:['#51334d','#f8e9df'],
};
function font(name, file) {
  const path = fileURLToPath(new URL('../node_modules/' + file, import.meta.url));
  GlobalFonts.registerFromPath(path, name);
}
font('CoverSerif','@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2');
font('CoverSans','pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf');
font('CoverBold','pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf');
let hanFonts = false;
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const graphemes = new Intl.Segmenter('und', { granularity:'grapheme' });
function shortLine(ctx, text) {
  if (ctx.measureText(text).width <= lineWidth) return text;
  let line = '';
  for (const {segment} of graphemes.segment(text)) {
    if (ctx.measureText(line + segment + '…').width > lineWidth) break;
    line += segment;
  }
  return line.trimEnd() + '…';
}

export function titleLines(ctx, title) {
  const tokens = title.trim().replace(/\s+/gu,' ').match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+| /gu) || [];
  const eastAsian = cjk.test(title);
  let firstFit;
  for (let size = eastAsian ? 112 : 140; size >= 40; size -= 4) {
    ctx.font = size + 'px CoverSerif, CoverSC, CoverTC, CoverSans';
    const lines = [], step = Math.round(size * (eastAsian ? 1.27 : 1.12));
    let line = '';
    for (const token of tokens) {
      if (line && token !== ' ' && ctx.measureText(line + token).width > lineWidth) {
        lines.push(line.trimEnd());
        line = '';
      }
      line += token;
    }
    if (line) lines.push(line.trimEnd());
    const capacity = Math.floor(462 / step);
    if (lines.length <= capacity && lines.every(text => ctx.measureText(text).width <= lineWidth)) {
      // Try a slightly smaller type size before leaving a short word on
      // a line of its own or stranding a dash between a title and subtitle.
      const orphan = lines.length > 1 && lines.some(text => ctx.measureText(text).width < lineWidth * .24 || /[–—]$/u.test(text));
      if (!orphan) return {lines,step,size};
      firstFit ??= {lines,step,size,font:ctx.font};
      if (size === 40 || size - 4 < firstFit.size * .75) {
        ctx.font = firstFit.font;
        return {lines:firstFit.lines,step:firstFit.step,size:firstFit.size};
      }
      continue;
    }
    if (size === 40) {
      if (lines.length > capacity) lines[capacity - 1] += '…';
      return { lines:lines.slice(0,capacity).map(text => shortLine(ctx,text)), step, size };
    }
  }
}

export async function renderDefaultCover({title, author, coverStyle}) {
  title = title || 'Your book';
  if (!hanFonts && cjk.test(title + (author || ''))) {
    font('CoverSC','@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2');
    font('CoverTC','@fontsource/noto-sans-tc/files/noto-sans-tc-chinese-traditional-400-normal.woff2');
    hanFonts = true;
  }
  const canvas = createCanvas(width,height), ctx = canvas.getContext('2d');
  const [paper, ink] = designs[coverStyle] || palettes[title.codePointAt(0) % palettes.length];
  ctx.fillStyle = paper;
  ctx.fillRect(0,0,width,height);
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.globalAlpha = .18;
  ctx.lineWidth = 2;
  if (coverStyle === 'parchment') ctx.strokeRect(48,36,676,928);
  if (coverStyle === 'plum' || coverStyle === 'terracotta') {
    ctx.translate(620,780); ctx.rotate(Math.PI / 4);
    for (const size of [240,310,380]) ctx.strokeRect(-size,-size,size*2,size*2);
  } else if (coverStyle === 'forest') {
    for (let n = 0; n < 10; n++) {
      ctx.beginPath(); ctx.ellipse(620,840,150,360,n*.13,0,2*Math.PI); ctx.stroke();
    }
  } else {
    for (const radius of [305,355,405]) {
      ctx.beginPath(); ctx.arc(coverStyle === 'ocean' ? 765 : 643,coverStyle === 'ocean' ? 980 : 590,radius,0,2*Math.PI); ctx.stroke();
    }
    if (coverStyle === 'midnight') {
      ctx.fillStyle = ink;
      for (let i = 1; i <= 65; i++) ctx.fillRect(i*151%740,i*i*19%990,4,4);
    }
  }
  ctx.restore();
  ctx.fillStyle = '#0002'; ctx.fillRect(0,0,30,height);
  ctx.fillStyle = '#fff2'; ctx.fillRect(30,0,3,height);
  ctx.fillStyle = ink;
  const {lines,step,size} = titleLines(ctx,title);
  const top = 578 - lines.length * step / 2;
  lines.forEach((line,i) => ctx.fillText(line,left,top + size*.86 + i*step));
  if (author) {
    ctx.fillRect(left,850,100,3);
    ctx.font = '36px CoverBold, CoverSC, CoverTC, CoverSans';
    ctx.fillText(shortLine(ctx,author),left,920);
  }
  return canvas.encode('png');
}
