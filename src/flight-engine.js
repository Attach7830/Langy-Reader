// World units are native canvas pixels. Stacks and bookmarks alternate, with a
// star on the open side of each. Flapping turns the book's pages in midair.
export const bookX = 48, floor = 130;
const tick = 1 / 120;

function obstacle(x, hanging, edge) {
  return { x, hanging, edge, starY: edge + (hanging ? 28 : -28), collected: false };
}

export function newFlight() {
  return {
    state: 'ready', y: 72, velocity: 0, distance: 0, score: 0, remainder: 0, spark: null,
    route: [obstacle(105, false, 96), obstacle(188, true, 49), obstacle(270, false, 88)],
  };
}

export function flap(game) {
  if (game.state === 'over') Object.assign(game, newFlight());
  game.state = 'playing';
  game.velocity = -82;
}

export function advance(game, elapsed, random = Math.random) {
  if (game.state !== 'playing') return;
  // Slow frames during book parsing mustn't teleport the book through a stack.
  game.remainder += Math.min(elapsed, 0.1);
  while (game.remainder >= tick && game.state === 'playing') {
    game.remainder -= tick;
    const dx = Math.min(70, 46 + game.distance / 110) * tick;
    game.distance += dx;
    game.velocity = Math.min(120, game.velocity + 264 * tick);
    game.y += game.velocity * tick;
    if (game.y < 7) { game.y = 7; game.velocity = 0; }
    if (game.y >= floor - 5) game.state = 'over';
    for (const item of game.route) {
      item.x -= dx;
      const horizontal = Math.abs(item.x - bookX);
      if (horizontal < (item.hanging ? 15 : 20) &&
          (item.hanging ? game.y < item.edge + 4 : game.y > item.edge - 5)) game.state = 'over';
      if (!item.collected && Math.hypot(horizontal, item.starY - game.y) <= 14) {
        item.collected = true;
        game.score++;
        game.spark = { y: item.starY, at: game.distance };
      }
    }
    if (game.route[0].x < -20) game.route.shift();
    const last = game.route.at(-1);
    if (last.x < 280) {
      const edge = (last.hanging ? 82 : 30) + Math.floor(random() * 26);
      game.route.push(obstacle(last.x + 80 + Math.floor(random() * 14), !last.hanging, edge));
    }
  }
}
