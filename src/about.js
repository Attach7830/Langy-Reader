import { $, $$ } from './ui.js';

// The six sections stay intact, including their citations. A long section
// flows into additional screen-sized columns, measured after fonts load.
export function aboutPage() {
  const screen = $('#about-screen'), pages = $('#about-pages'), slides = [...pages.children];
  const jumps = $$('[data-about-section]', screen), quote = $('#about-freire');
  const header = $('#library-header'), mobile = $('#mobile-navigation');
  const position = $('#about-position');
  let section = 0, page = 0, count = 1, anchor;
  const rtl = () => getComputedStyle(pages).direction === 'rtl';
  const stride = () => pages.clientWidth + parseFloat(getComputedStyle(pages).columnGap);
  function pageOf(item) {
    const box = pages.getBoundingClientRect(), child = item.getBoundingClientRect();
    const x = rtl() ? box.right - child.right : child.left - box.left;
    return Math.floor((Math.abs(pages.scrollLeft) + x + 1) / stride());
  }
  function layout() {
    if (screen.hidden || !pages.clientWidth) return;
    count = Math.max(1, Math.round((pages.scrollWidth - pages.clientWidth) / stride()) + 1);
    if (anchor) page = pageOf(anchor);
    page = Math.max(0, Math.min(page, count - 1));
    pages.scrollLeft = (rtl() ? -1 : 1) * page * stride();
    const name = slides[section].querySelector('.chapter-number, .eyebrow').textContent;
    const label = name + (count > 1 ? ' · ' + (page + 1) + ' / ' + count : '');
    if (position.textContent !== label) position.textContent = label;
  }
  function resize() {
    if (screen.hidden) return;
    screen.style.setProperty('--about-bars', header.offsetHeight + mobile.offsetHeight + 'px');
    layout();
  }
  function select(index, last = false, target) {
    section = (index + slides.length) % slides.length;
    anchor = target;
    page = last ? Infinity : 0;
    slides.forEach((slide, i) => { slide.hidden = i !== section; });
    for (const button of jumps) {
      if (button.dataset.aboutSection === slides[section].id) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    }
    resize();
  }
  function move(step) {
    anchor = null;
    if (page + step >= 0 && page + step < count) {
      page += step;
      layout();
    } else select(section + step, step < 0);
    if (pages.contains(document.activeElement)) pages.focus({ preventScroll: true });
  }
  $('#about-prev').addEventListener('click', () => move(-1));
  $('#about-next').addEventListener('click', () => move(1));
  for (const button of jumps) button.addEventListener('click', () => {
    select(slides.indexOf(document.getElementById(button.dataset.aboutSection)));
    if (pages.contains(button)) pages.focus({ preventScroll: true });
  });
  pages.addEventListener('focusin', ({ target }) => {
    if (target === pages) return;
    anchor = target;
    layout();
  });
  const observer = new ResizeObserver(resize);
  for (const el of [header, mobile, pages, ...slides]) observer.observe(el);
  document.fonts?.addEventListener('loadingdone', layout);
  return {
    open(reference) {
      const target = reference ? quote : $('#about-title');
      select(reference ? slides.indexOf($('#about-research')) : 0, false, reference ? quote : null);
      target.focus({ preventScroll: true });
    },
    keydown(event) {
      if (screen.hidden || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.isComposing || document.querySelector('dialog[open]') || event.target.closest?.('input,textarea,select,[contenteditable]')
        || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return false;
      event.preventDefault();
      move((event.key === 'ArrowRight') !== rtl() ? 1 : -1);
      return true;
    },
  };
}
