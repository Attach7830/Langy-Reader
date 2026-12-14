import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { readingDuration } from '../shared/profile-calendar.js';
import { dayIntensity } from '../shared/reading-calendar.js';

for (const weight of ['Regular','Bold']) {
  const file = '../node_modules/pdfjs-dist/standard_fonts/LiberationSans-' + weight + '.ttf';
  GlobalFonts.registerFromPath(fileURLToPath(new URL(file,import.meta.url)), 'Langy'+weight);
}

const names = new Intl.DisplayNames('en',{type:'language'});
function languageName(language) {
  if (language==='zh') return 'Mandarin';
  try { return names.of(language) || language; }
  catch { return language; }
}

export async function yearPoster({year,previewDate,days,books,longest,months,ranks,calendar}) {
  // Give every additional language a full row above the calendar.
  const rowHeight=78, extra=Math.max(0,ranks.length-3)*rowHeight;
  const canvas=createCanvas(1080,1728+extra), ctx=canvas.getContext('2d');
  const ink='#103e35', paper='#fff5da', lime='#dcff73', coral='#ff976c', mint='#85dcb9';
  function rect(x,y,w,h,color) { ctx.fillStyle=color; ctx.fillRect(x,y,w,h); }
  function type(value,x,y,size,color=paper,width=940,weight='Bold',align='left') {
    ctx.fillStyle=color;
    ctx.textAlign=align;
    ctx.font=size+'px Langy'+weight;
    const length=ctx.measureText(String(value)).width;
    if (length>width) ctx.font=Math.max(1,Math.floor(size*width/length))+'px Langy'+weight;
    ctx.fillText(String(value),x,y);
  }
  rect(0,0,1080,canvas.height,ink);
  type('Langy',64,74,52,lime);
  type('YEAR IN REVIEW',1016,71,31,paper,480,'Bold','right');
  rect(64,102,952,2,mint);
  type(year,54,287,202,paper);
  // Several leaves open out from a shared spine.
  ctx.save(); ctx.translate(830,315); ctx.scale(.86,.86);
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
  if (top) {
    type('TOP LANGUAGE BY DAYS',66,365,29,mint);
    type(languageName(top.language),61,458,92,lime,586);
    type('TOTAL TRACKED TIME',1016,365,29,mint,340,'Bold','right');
    const totalTime=ranks.reduce((sum,row)=>sum+row.milliseconds,0);
    type(readingDuration(totalTime),1016,458,72,paper,344,'Bold','right');
  } else {
    type('MY READING YEAR',66,365,29,mint);
    type('Just starting',61,458,92,lime);
  }
  rect(0,506,1080,187,lime);
  for (const [i,[value,label]] of [[days,'Active days'],[books,'Books explored'],[longest,'Best streak (days)']].entries()) {
    const x=64+i*327;
    type(value.toLocaleString('en'),x,621,101,ink,280);
    type(label,x+2,666,32,ink,284);
  }

  type('Reading by language',64,770,48);
  if (ranks.length) {
    const columns=[
      ['Language',64,248,'left'], ['Days',422,98,'right'], ['Books',551,116,'right'],
      ['Time',744,178,'right'], ['New vocabulary',1016,256,'right'],
    ];
    for (const [label,x,width,align] of columns) type(label,x,834,32,mint,width,'Bold',align);
    const spacing=Math.max(rowHeight,3*rowHeight/ranks.length);
    for (const [i,row] of ranks.entries()) {
      const y=856+i*spacing;
      rect(64,y,952,2,'#356558');
      const unit=row.language==='zh' ? 'character' : 'lemma';
      const values=[languageName(row.language),row.days,row.books.toLocaleString('en'),
        readingDuration(row.milliseconds),row.fresh.toLocaleString('en')+' '+unit+(row.fresh===1?'':'s')];
      columns.forEach(([,x,width,align],j)=>{
        type(values[j],x,y+spacing/2+13,j===4?34:38,
          j===0 && i===0?lime:paper,width,j===4?'Regular':'Bold',align);
      });
    }
  } else {
    type('My next chapter is still to come.',64,938,46,mint,940,'Regular');
  }
  rect(64,1090+extra,952,2,'#356558');
  type('Days I read',64,1156+extra,46);
  const monthsShort='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const peak=Math.max(...months,1);
  for (const [i,count] of months.entries()) {
    const x=68+i*80, h=101*count/peak;
    rect(x,1305+extra-h,54,Math.max(h,3),count===peak?coral:mint);
    if (count) type(count,x+27,1293+extra-h,27,paper,64,'Bold','center');
    type(monthsShort[i],x+27,1346+extra,27,paper,70,'Bold','center');
  }
  const topY=1378+extra;
  rect(64,topY,952,2,'#356558');
  type('Minutes per day',64,topY+62,46);
  const heat = minutes => {
    const amount=dayIntensity(minutes,calendar.scale);
    const rgb=[49,91,80].map((low,i)=>Math.round(low+amount*([220,255,115][i]-low)));
    return 'rgb('+rgb.join(',')+')';
  };
  type('0',718,topY+57,26,paper,80,'Bold','right');
  for (let i=0;i<=6;i++) rect(734+24*i,topY+36,20,20,heat(i*calendar.scale/6));
  type(calendar.scale+' min',1016,topY+57,26,paper,108,'Bold','right');
  const step=902/calendar.weeks, cell=Math.floor(step)-2;
  for (const [i,name] of ['M','W','F','S'].entries())
    type(name,65,topY+132+2*i*step,19,mint,40);
  for (const day of calendar.days) {
    const x=Math.round(113+day.week*step), y=Math.round(topY+118+day.weekday*step);
    if (day.date.endsWith('-01')) type(monthsShort[day.month],x,topY+105,22,paper,58);
    rect(x,y,cell,cell,heat(day.minutes));
    if (day.future) rect(x+2,y+2,cell-4,cell-4,ink);
  }
  const endDay=previewDate ? Number(previewDate.slice(-2)) : 31;
  const range='JAN 1 – DEC '+endDay+', '+year;
  type(previewDate ? 'PREVIEW   /   '+range : range,64,1685+extra,26,mint,720);
  type(ranks.length+' '+(ranks.length===1?'language':'languages'),1016,1685+extra,26,mint,220,'Bold','right');
  return canvas.encode('png');
}
