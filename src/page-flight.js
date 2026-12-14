import './page-flight.css';
import { newFlight, flap, advance } from './flight-engine.js';
import { flightPainter } from './flight-art.js';

export function mountFlight(slot) {
  const doc = slot.ownerDocument, win = doc.defaultView;
  const fragment = doc.getElementById('page-flight-template').content.cloneNode(true);
  const button = fragment.querySelector('button'), canvas = fragment.querySelector('canvas');
  const hint = fragment.querySelector('.flight-hint'), score = fragment.querySelector('.flight-score b');
  const game = newFlight();
  const painter = () => flightPainter(canvas, doc.documentElement.dataset.theme || 'paper',
    win.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let draw = painter(), frame, last;
  function render() {
    draw(game);
    if (score.textContent !== String(game.score)) score.textContent = String(game.score);
    if (button.dataset.state !== game.state) {
      button.dataset.state = game.state;
      if (game.state === 'playing') hint.textContent = 'Collect the stars';
      if (game.state === 'over') hint.textContent = 'Play again';
    }
  }
  function animate(now) {
    frame = null;
    if (doc.hidden) return;
    if (last != null) advance(game, (now - last) / 1000);
    last = now;
    render();
    if (game.state === 'playing') frame = win.requestAnimationFrame(animate);
  }
  function play() {
    if (doc.hidden || slot.hidden || doc.querySelector('dialog[open]')) return;
    flap(game);
    if (frame == null) {
      last = null;
      render();
      frame = win.requestAnimationFrame(animate);
    }
  }
  function keydown(event) {
    if (event.defaultPrevented || event.key !== ' ' || event.isComposing || event.ctrlKey ||
        event.metaKey || event.altKey || event.shiftKey || doc.hidden || slot.hidden ||
        doc.querySelector('dialog[open]') || !button.getClientRects().length) return;
    if (event.target !== button && event.target.closest?.('input, textarea, select, button, a, summary, [contenteditable], [role="textbox"]')) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) play();
  }
  function visibility() {
    win.cancelAnimationFrame(frame);
    last = frame = null;
    if (!doc.hidden && game.state === 'playing') frame = win.requestAnimationFrame(animate);
  }
  render();
  const observer = new win.MutationObserver(() => { draw = painter(); render(); });
  observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  button.addEventListener('click', play);
  win.addEventListener('keydown', keydown, true);
  doc.addEventListener('visibilitychange', visibility);
  slot.replaceChildren(fragment);
  slot.hidden = false;
  return () => {
    win.cancelAnimationFrame(frame);
    observer.disconnect();
    win.removeEventListener('keydown', keydown, true);
    doc.removeEventListener('visibilitychange', visibility);
    button.removeEventListener('click', play);
    slot.hidden = true;
    slot.replaceChildren();
  };
}
