import { bookX, floor } from './flight-engine.js';

// From zenith to horizon, distant hills, old town, roofs, ink, lit panes.
const palettes = {
  paper:    ['#83bdbe','#c6e1cb','#fff0c6','#a3c8b6','#67958a','#376a65','#153f40','#fff6c7'],
  sepia:    ['#e39a71','#ffce8a','#ffe8bb','#dbac77','#b66a4c','#82433b','#44262c','#ffefa3'],
  dusk:     ['#413a82','#946dba','#ffb694','#a67bab','#6f5896','#453e78','#201f46','#ffe59c'],
  dark:     ['#133138','#27555b','#92b7a0','#407072','#28535b','#1b4048','#0a242d','#ffdc86'],
  midnight: ['#060b1e','#14274b','#475580','#2a385d','#14274c','#0c1834','#050e23','#fff0ac'],
};

function pixel(ctx, color, x, y, w = 1, h = 1) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

function disk(ctx, color, x, y, radius) {
  for (let dy = -radius; dy <= radius; dy++) {
    const half = Math.floor(Math.sqrt(radius * radius - dy * dy));
    pixel(ctx, color, x - half, y + dy, half * 2 + 1);
  }
}

function cross(ctx, color, x, y, radius) {
  pixel(ctx, color, x - radius, y, radius * 2 + 1);
  pixel(ctx, color, x, y - radius, 1, radius * 2 + 1);
}

function layer(canvas) {
  const sheet = canvas.ownerDocument.createElement('canvas');
  sheet.width = canvas.width;
  sheet.height = canvas.height;
  return sheet.getContext('2d');
}

function panorama(canvas, theme) {
  const [top, middle, horizon, hill, wall, roof, ink, light] = palettes[theme] || palettes.paper;
  const sky = layer(canvas), town = layer(canvas);
  const night = !['paper','sepia'].includes(theme);
  const color = sky.createLinearGradient(0, 0, 0, 111);
  color.addColorStop(0, top); color.addColorStop(0.52, middle); color.addColorStop(1, horizon);
  pixel(sky, color, 0, 0, 256, 136);
  for (let i = 0; i < 48; i++) {
    cross(sky, light, (47 * i + 13) % 256, (29 * i * i + i * 17) % 78, i % 8 ? 0 : 1);
  }
  disk(sky, '#fff4b626', 222, 30, 21);
  disk(sky, '#fff4b638', 222, 30, 16);
  disk(sky, night ? '#fff5ce' : '#ffe38a', 222, 30, 12);
  if (night) {
    disk(sky, '#e6dbbd', 217, 26, 2);
    disk(sky, '#e6dbbd', 224, 37, 1);
  }
  for (const [x, y] of [[-3,53],[52,39],[128,56],[211,43],[173,73]]) {
    for (const [dx,dy,w,h] of [[0,0,45,2],[7,-3,26,3],[12,-6,13,3],[16,-8,7,2],[40,4,10,1],[-10,4,23,1]])
      pixel(sky, night ? '#ffe6c136' : '#fff9eaad', x + dx, y + dy, w, h);
  }
  for (let x = 0; x < 256; x += 2) {
    const y = 89 + 9 * Math.sin(x / 17) + 3 * Math.cos(x / 4);
    pixel(sky, hill, x, y, 2, 60);
  }
  // The skyline is a repeating transparent strip, drawn once per theme.
  for (let i = 0; i < 32; i++) {
    const y = 97 + Math.round(8 * Math.sin(i * 1.34));
    pixel(town, wall, i * 8, y, 8, 44);
    pixel(town, wall, i * 8 + 2, y - 3, 4, 3);
    if (i % 3) pixel(town, light, i * 8 + 3, y + 3, 1, 2);
  }
  for (const [x, y, w, dome] of [[8,84,14],[23,99,16],[65,97,18],[118,90,14],[136,83,26,true],[164,91,14],[213,99,14],[234,79,12]]) {
    if (dome) disk(town, roof, x + w / 2, y, w / 2);
    else for (let d = 0; d < w / 2; d++) pixel(town, roof, x + d, y - d * 2, w - d * 2, 2);
    pixel(town, roof, x + w / 2, y - w - 4 + (dome ? 9 : 0), 1, 10);
    pixel(town, roof, x, y, w, 52);
    pixel(town, ink, x - 1, y, w + 2, 2);
    for (let col = 3; col < w - 1; col += 5) {
      for (let dy = 5; y + dy < 120; dy += 9)
        pixel(town, (x + dy + col) % 3 ? light : wall, x + col, y + dy, 2, 4);
    }
  }
  pixel(town, ink, 0, 119, 256, 3);
  for (let x = 0; x < 256; x += 32) {
    pixel(town, ink, x + 13, 120, 6, 12);
    pixel(town, ink, x + 10, 122, 12, 2);
    pixel(town, ink, x + 8, 113, 1, 6);
    pixel(town, light, x + 7, 111, 3, 3);
  }
  return { sky: sky.canvas, town: town.canvas, ink, wall, light };
}

const glyphs = {
  P:'11110 10001 10001 11110 10000 10000 10000', A:'01110 10001 10001 11111 10001 10001 10001',
  G:'01111 10000 10000 10111 10001 10001 01110', E:'11111 10000 10000 11110 10000 10000 11111',
  F:'11111 10000 10000 11110 10000 10000 10000', L:'10000 10000 10000 10000 10000 10000 11111',
  I:'111 010 010 010 010 010 111', H:'10001 10001 10001 11111 10001 10001 10001',
  T:'11111 00100 00100 00100 00100 00100 00100',
};
function logo(ctx, ink) {
  for (const shadow of [true, false]) {
    let x = 12;
    for (const letter of 'PAGE FLIGHT') {
      if (letter === ' ') { x += 6; continue; }
      const rows = glyphs[letter].split(' ');
      rows.forEach((row, y) => {
        for (let i = 0; i < row.length; i++) {
          if (row[i] === '0') continue;
          if (shadow) pixel(ctx, ink, x + 2 * i - 1, 10 + y * 2, 4, 5);
          else pixel(ctx, x < 60 ? '#fff9e8' : '#ffcc57', x + 2 * i, 11 + y * 2, 2, 2);
        }
      });
      x += 2 * rows[0].length + 2;
    }
  }
}

function drawBook(ctx, x, y, velocity, ink) {
  const page = '#fff7cf';
  for (const direction of [-1, 1]) {
    ctx.save();
    ctx.translate(x, Math.round(y)); ctx.scale(direction, 1);
    // Hinged paper wings, a red cloth cover and two gold corners.
    const lift = velocity < -38 ? -5 : velocity < 25 ? -2 : 2;
    for (let i = 0; i < 4; i++) {
      const offset = Math.round(lift * i / 3);
      pixel(ctx, ink, 6 + i * 2, -4 + offset, 3, 8 - i);
      pixel(ctx, page, 6 + i * 2, -3 + offset, 2, 6 - i);
    }
    pixel(ctx, ink, 0, -6, 9, 12);
    pixel(ctx, ink, 2, -7, 6, 14);
    pixel(ctx, '#da5737', 0, -5, 8, 10);
    pixel(ctx, '#ff9252', 1, -5, 6, 2);
    pixel(ctx, page, 1, -6, 6, 1);
    pixel(ctx, '#ffe389', 1, 4, 6, 1);
    pixel(ctx, ink, 3, -2, 2, 3);
    pixel(ctx, '#fff', 4, -2);
    ctx.restore();
  }
  pixel(ctx, ink, x - 1, y + 1, 2, 1);
  pixel(ctx, '#ef5e39', x - 5, y + 5, 2, 4);
}

function obstacle(ctx, item, ink) {
  const x = Math.round(item.x);
  if (item.hanging) {
    for (let i = 0; i < 16; i++) {
      const h = item.edge - Math.min(i, 15 - i);
      pixel(ctx, ink, x - 8 + i, 0, 1, h);
      if (i && i < 15) pixel(ctx, i === 2 || i === 13 ? '#ffc36a' : '#ae3847', x - 8 + i, 0, 1, h - 2);
    }
    pixel(ctx, '#ffcf72', x - 3, item.edge - 22, 6, 6);
    pixel(ctx, '#ae3847', x - 2, item.edge - 21, 4, 4);
  } else {
    const covers = ['#266d76','#dc6050','#e7a33e','#645482'];
    for (let i = 0, y = item.edge; y < floor; i++, y += 7) {
      const left = x - 12 + (i * 5 % 4) - 1;
      pixel(ctx, ink, left, y, 25, 8);
      pixel(ctx, covers[i % 4], left + 1, y + 1, 23, 6);
      pixel(ctx, '#ffdc82', left + 3, y + 1, 1, 6);
      pixel(ctx, '#fff1c3', left + 8, y + 2, 15, 4);
      pixel(ctx, '#d3aa77', left + 11, y + 4, 12);
    }
  }
  if (item.collected) return;
  const y = item.starY;
  for (const outline of [1, 0]) {
    for (const [i, half] of [0,1,1,2,6,5,4,3,3,4,4,4].entries()) {
      const color = outline ? '#834025' : i < 6 ? '#ffea71' : '#ffb633';
      const span = (left, width) => pixel(ctx, color, x + left - outline, y + i - 6 - outline,
        width + 2 * outline, 1 + 2 * outline);
      if (i < 9) span(-half, half * 2 + 1);
      else { span(-half, 13 - i); span(i - 8, 13 - i); }
    }
  }
  cross(ctx, '#fffce1', x - 1, y - 1, 1);
}

export function flightPainter(canvas, theme, reduced) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas unavailable');
  const { sky, town, ink, wall, light } = panorama(canvas, theme);
  return game => {
    const shift = reduced ? 0 : Math.round(game.distance * .3) % 256;
    ctx.drawImage(sky, 0, 0);
    ctx.drawImage(town, -shift, 0);
    if (shift) ctx.drawImage(town, 256 - shift, 0);
    for (const item of game.route) obstacle(ctx, item, ink);
    pixel(ctx, ink, 0, floor, 256, 6);
    pixel(ctx, wall, 0, floor + 1, 256, 1);
    if (game.state === 'ready') logo(ctx, ink);
    if (!reduced) {
      for (let i = 0; i < 3; i++) {
        const d = (Math.floor(game.distance) + i * 9) % 27;
        cross(ctx, light, bookX - 14 - d, game.y + Math.sin(d * .5) * 3, d < 15 ? 1 : 0);
      }
      const spark = game.spark, r = game.distance - (spark?.at ?? -40);
      if (r < 18) for (let i = 0; i < 6; i++) {
        cross(ctx, '#fff1a2', bookX + Math.cos(i * 1.05) * r, spark.y + Math.sin(i * 1.05) * r, 1);
      }
    }
    drawBook(ctx, bookX, game.y, game.velocity, ink);
  };
}
