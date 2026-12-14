import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { readingDuration } from '../shared/profile-calendar.js';
import { dayIntensity } from '../shared/reading-calendar.js';

const display = 'LangyReviewSerif', body = 'LangyReviewSans', bold = 'LangyReviewBold';
for (const [alias, family, weight] of [[display,'instrument-serif',400], [body,'dm-sans',400], [bold,'dm-sans',600]]) {
  const file = '../node_modules/@fontsource/' + family + '/files/' + family + '-latin-' + weight + '-normal.woff2';
  GlobalFonts.registerFromPath(fileURLToPath(new URL(file,import.meta.url)), alias);
}

const artwork = await loadImage(fileURLToPath(new URL('../shared/review-book.svg',import.meta.url)));
const names = new Intl.DisplayNames('en',{type:'language'});
function languageName(language) {
  if (language === 'zh') return 'Mandarin';
  try { return names.of(language) || language; }
  catch { return language; }
}

export async function yearPoster({year,username,previewDate,days,books,longest,months,ranks,calendar}) {
  const rowHeight = 82, extra = Math.max(0,ranks.length-3)*rowHeight;
  const canvas = createCanvas(1080,1728+extra), ctx = canvas.getContext('2d');
  const ink = '#103e35', paper = '#fff8e8', muted = '#48685d';
  const gold = '#ffcc7d', mint = '#9edac0', rule = '#cbd7c8';
  function rect(x,y,w,h,color) { ctx.fillStyle=color; ctx.fillRect(x,y,w,h); }
  function type(value,x,y,size,color=ink,width=940,font=bold,align='left') {
    ctx.fillStyle=color;
    ctx.textAlign=align;
    ctx.font=size+'px '+font;
    const length=ctx.measureText(String(value)).width;
    if (length>width) ctx.font=Math.max(1,Math.floor(size*width/length))+'px '+font;
    ctx.fillText(String(value),x,y);
  }

  // A single printable sheet. Keep footers, columns and the calendar aligned
  // even for multilingual readers whose table extends the page.
  rect(0,0,1080,canvas.height,paper);
  rect(0,0,1080,370,ink);
  ctx.drawImage(artwork,545,17,514,329);
  const title = username ? username+'’s Year in Review' : 'Year in Review';
  ctx.font='60px '+display;
  if (username && ctx.measureText(title).width>480) {
    type(year,60,157,164,gold,458,display);
    type(username+'’s',64,230,62,paper,480,display);
    type('Year in Review',64,321,88,paper,480,display);
  } else {
    type(year,60,188,196,gold,458,display);
    type(title,64,302,91,paper,480,display);
  }
  const time = ranks.reduce((sum,row)=>sum+row.milliseconds,0);
  const stats = [
    [64,260,readingDuration(time),'Tracked time'], [370,180,days,'Active days'],
    [588,170,books.toLocaleString('en'),'Books'], [796,222,longest,'Best streak (days)'],
  ];
  for (const [x,width,value,label] of stats) {
    type(value,x,482,80,ink,width,display);
    type(label,x,529,30,muted,width);
  }
  rect(64,578,952,2,rule);
  type('Reading by language',64,664,68,ink,545,display);
  if (ranks.length) {
    type('Most days · '+languageName(ranks[0].language),1016,656,29,muted,372,bold,'right');
    const columns = [
      ['Language',64,230,'left'], ['Days',412,98,'right'], ['Books',537,112,'right'],
      ['Time',736,170,'right'], ['New vocabulary',1016,256,'right'],
    ];
    for (const [label,x,width,align] of columns) type(label,x,737,29,muted,width,bold,align);
    const spacing = Math.min(114, Math.max(rowHeight,3*rowHeight/ranks.length));
    for (const [i,row] of ranks.entries()) {
      const y = 760+i*spacing;
      rect(64,y,952,2,rule);
      const unit = row.language==='zh' ? 'character' : 'lemma';
      const values = [languageName(row.language),row.days,row.books.toLocaleString('en'),
        readingDuration(row.milliseconds),row.fresh.toLocaleString('en')+' '+unit+(row.fresh===1?'':'s')];
      columns.forEach(([,x,width,align],j)=>{
        type(values[j],x,y+spacing/2+11,j===4?32:35,ink,width,j===0?bold:body,align);
      });
    }
  } else {
    type('No reading activity recorded.',64,799,40,muted,940,body);
  }

  // Each book spine is a month. Its height is proportional to active days.
  ctx.translate(0,extra);
  const short = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const peak = Math.max(...months,1);
  const spare = Math.max(0,3-ranks.length)*53;
  rect(0,1032-spare,1080,696+spare,ink);
  type('Days I read',64,1118-spare,64,paper,725,display);
  for (const [i,count] of months.entries()) {
    const x = 70+i*80, h = Math.round((119+spare)*count/peak), y = 1308-h;
    const color = count===peak ? gold : i%2 ? mint : '#65b79d';
    rect(x,y,58,Math.max(h,2),color);
    if (h>26) {
      rect(x,y+8,58,2,ink);
      rect(x,y+14,58,2,ink);
    }
    if (count) type(count,x+29,y-12,28,paper,66,bold,'center');
    type(short[i],x+29,1349,26,paper,72,body,'center');
  }
  rect(64,1308,952,2,'#689282');
  type('Minutes per day',64,1447,64,paper,532,display);
  const heat = minutes => {
    const amount=dayIntensity(minutes,calendar.scale);
    const rgb=[47,90,79].map((low,i)=>{
      const mid = low+amount*([115,211,174][i]-low);
      return Math.round(mid+Math.max(0,amount*2-1)*([255,204,125][i]-mid));
    });
    return 'rgb('+rgb.join(',')+')';
  };
  type('0',710,1440,26,paper,80,body,'right');
  for (let i=0;i<=6;i++) rect(726+24*i,1420,20,20,heat(i*calendar.scale/6));
  type(calendar.scale+' min',1016,1440,26,paper,115,body,'right');
  const step=911/calendar.weeks, cell=Math.floor(step)-2;
  for (const [i,name] of ['M','W','F','S'].entries()) type(name,65,1521+2*i*step,19,mint,35);
  for (const day of calendar.days) {
    const x=Math.round(104+day.week*step), y=Math.round(1507+day.weekday*step);
    if (day.date.endsWith('-01')) type(short[day.month],x,1493,22,paper,58,body);
    rect(x,y,cell,cell,heat(day.minutes));
    if (day.future) rect(x+2,y+2,cell-4,cell-4,ink);
  }
  const end = new Intl.DateTimeFormat('en',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
    .format(new Date(previewDate || year+'-12-31'));
  const range = (previewDate?'Preview · ':'')+'Jan 1 – '+end;
  type(range+'   /   '+ranks.length+(ranks.length===1?' language':' languages'),64,1683,26,mint,762,body);
  type('Langy',1016,1688,52,gold,155,display,'right');
  return canvas.encode('png');
}
