import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';

for (const weight of ['Regular','Bold']) {
  const file = '../node_modules/pdfjs-dist/standard_fonts/LiberationSans-' + weight + '.ttf';
  GlobalFonts.registerFromPath(fileURLToPath(new URL(file,import.meta.url)), 'Langy'+weight);
}

export async function yearPoster({year,previewDate,days,books,longest,months,ranks}) {
  const canvas = createCanvas(1080,1440), ctx=canvas.getContext('2d');
  const ink='#103e35', paper='#fff5da', lime='#dcff73', coral='#ff976c', mint='#85dcb9';
  function rect(x,y,w,h,color) { ctx.fillStyle=color; ctx.fillRect(x,y,w,h); }
  function type(value,x,y,size,color=paper,width=940,weight='Bold') {
    ctx.fillStyle=color;
    ctx.font=size+'px Langy'+weight;
    const length=ctx.measureText(String(value)).width;
    if (length>width) ctx.font=Math.floor(size*width/length)+'px Langy'+weight;
    ctx.fillText(String(value),x,y);
  }
  rect(0,0,1080,1440,ink);
  type('Langy',64,90,56,lime);
  type('YEAR IN REVIEW',738,84,31,paper);
  rect(64,122,952,2,mint);
  type(year,50,331,236,paper);
  // Several leaves open out from a shared spine.
  ctx.save(); ctx.translate(830,408);
  for (const dir of [-1,1]) {
    ctx.save(); ctx.scale(dir,1);
    for (let i=0;i<6;i++) {
      ctx.beginPath(); ctx.moveTo(0,0);
      ctx.bezierCurveTo(60,-50,144,-37,207,-22);
      ctx.lineTo(202,-62); ctx.bezierCurveTo(127,-77,40,-70,0,0);
      ctx.fillStyle=[coral,paper,mint,lime,paper,coral][i]; ctx.fill();
      ctx.rotate(-.212);
    }
    ctx.restore();
  }
  ctx.restore();
  const top=ranks[0];
  type(top ? 'MY MOST READ LANGUAGE' : 'MY READING YEAR',68,465,30,mint);
  let name='Just starting';
  if (top) {
    try { name=top.language==='zh'?'Mandarin':new Intl.DisplayNames('en',{type:'language'}).of(top.language); }
    catch { name=top.language; }
  }
  type(name,58,604,150,lime);
  type(top ? top.fresh.toLocaleString('en')+' new '+(top.language==='zh'?'characters':'lemmas')+' encountered in '+name : 'My next chapter is still to come.',68,674,38,paper,940,'Regular');
  rect(0,744,1080,260,lime);
  for (const [i,[value,label]] of [[days,'Active days'],[books,'Books explored'],[longest,'Best streak (days)']].entries()) {
    const x=64+i*327;
    type(value.toLocaleString('en'),x,899,125,ink,280);
    type(label,x+2,953,32,ink,282);
  }
  type('Days I read',64,1091,48);
  const names='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const peak=Math.max(...months,1);
  for (const [i,count] of months.entries()) {
    const x=68+i*80, h=116*count/peak;
    rect(x,1270-h,54,Math.max(h,3),count===peak?coral:mint);
    if (count) type(count,x+9,1256-h,25,paper);
    type(names[i],x,1317,24,paper);
  }
  const endDay = previewDate ? Number(previewDate.slice(-2)) : 31;
  const range = 'JAN 1 – DEC '+endDay+', '+year;
  type(previewDate ? 'PREVIEW   /   '+range : range,66,1391,25,mint,720);
  type(ranks.length+' '+(ranks.length===1?'language':'languages'),816,1391,25,mint,200);
  return canvas.encode('png');
}
