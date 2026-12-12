import { toolbarIdleDelay } from './reader-peek.js';

export function readerDocks(screen) {
  const docks = [...screen.querySelectorAll('.reader-top, .reader-footer')];
  const edges = screen.querySelectorAll('.reader-dock-edge');
  let enabled = false, hovered, timer;
  const pressed = new Set();
  function hide() {
    if (!pressed.size && !hovered?.matches(':hover') && !docks.some((dock) => dock.querySelector(':focus-visible, details[open]'))) {
      screen.classList.add('docks-hidden');
    }
  }
  function schedule() {
    clearTimeout(timer);
    if (enabled && !pressed.size) timer = setTimeout(hide, toolbarIdleDelay);
  }
  function release(event) {
    if (pressed.delete(event.pointerId)) schedule();
  }
  screen.ownerDocument.addEventListener('pointerup', release);
  screen.ownerDocument.addEventListener('pointercancel', release);
  function show() {
    if (!enabled) return;
    screen.classList.remove('docks-hidden');
    schedule();
  }
  for (const dock of docks) {
    dock.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') { hovered = dock; show(); } });
    dock.addEventListener('pointerleave', (event) => { if (event.pointerType !== 'touch' && hovered === dock) { hovered = undefined; schedule(); } });
    dock.addEventListener('pointerdown', (event) => { pressed.add(event.pointerId); show(); });
    dock.addEventListener('input', show);
    dock.addEventListener('toggle', schedule, true);
    dock.addEventListener('focusin', show);
    dock.addEventListener('focusout', schedule);
  }
  for (const edge of edges) {
    edge.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') show(); });
    edge.addEventListener('click', show);
  }
  const footer = screen.querySelector('.reader-footer');
  if (footer && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (footer.offsetHeight) screen.style.setProperty('--bottom-dock-height', `${footer.offsetHeight}px`);
    }).observe(footer);
  }
  return (next, alreadyIdle = false) => {
    if (next === enabled) return;
    enabled = next;
    screen.classList.toggle('auto-hide-docks', enabled);
    screen.classList.remove('docks-hidden');
    if (enabled && alreadyIdle) hide();
    else schedule();
  };
}
