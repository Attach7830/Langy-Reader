import { modes, languageName } from './settings.js';
import { languageHelpPreferences } from '../shared/language-defaults.js';
import { element } from './ui.js';
import { hasHan, nodeLanguage } from '../shared/language.js';
import { readingText } from '../shared/reading-text.js';
import { mandarinHelp } from './mandarin-help.js';
import { meaningChoices } from './meaning-choices.js';

export function caretAt(doc, x, y) {
  if (doc.caretPositionFromPoint) {
    const caret = doc.caretPositionFromPoint(x, y);
    return caret && { node: caret.offsetNode, offset: caret.offset };
  }
  const caret = doc.caretRangeFromPoint?.(x, y);
  return caret && { node: caret.startContainer, offset: caret.startOffset };
}

function wordAt(root, event, segmenter) {
  const { clientX: x, clientY: y } = event;
  const doc = root.ownerDocument;
  if (!root.contains(event.target) || event.target.closest?.('a, button, input, textarea, select')) return null;
  const caret = caretAt(doc, x, y);
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE || !root.contains(caret.node)) return null;
  const { node, offset } = caret;
  const segments = segmenter?.segment(node.data);
  const candidates = segments
    ? [...new Set([segments.containing(offset), segments.containing(offset - 1)])].filter((item) => item?.isWordLike || hasHan(item?.segment || ''))
    : Array.from(node.data.matchAll(/[\p{L}\p{M}\p{N}]+/gu), (match) => ({ index: match.index, segment: match[0] }))
      .filter((item) => item.index <= offset && offset <= item.index + item.segment.length);

  const range = doc.createRange();
  for (const { index, segment } of candidates) {
    if (!/\p{L}/u.test(segment) && !hasHan(segment)) continue;
    range.setStart(node, index);
    range.setEnd(node, index + segment.length);
    const rect = [...range.getClientRects()].find((box) => x >= box.left - 1 && x <= box.right + 1 && y >= box.top && y <= box.bottom);
    if (!rect) continue;
    const frame = doc.defaultView.frameElement?.getBoundingClientRect();
    return {
      node, index, word: segment, caret: Math.max(index, Math.min(offset, index + segment.length - 1)),
      rect: { left: rect.left + (frame?.left || 0), right: rect.right + (frame?.left || 0),
        top: rect.top + (frame?.top || 0), bottom: rect.bottom + (frame?.top || 0) },
    };
  }
  return null;
}

export function wordHelp({ preferences, request, lemmaAt = () => null, seekWord = () => {}, languages = () => [], onWord = () => {}, onPoint = () => {}, sentenceOpen = () => false }) {
  const bubble = document.querySelector('#word-help');
  const hint = bubble.querySelector('[data-word-mode]');
  const heading = bubble.querySelector('[data-word]');
  const answer = bubble.querySelector('[data-word-answer]');
  const lemmaLabel = bubble.querySelector('[data-word-lemma]');
  const cache = new Map();
  const boundRoots = new WeakMap();
  let active, controller, timer, candidate, interacting = false, touch;
  const selections = new Map();
  let choosers = [], activeChooser;
  function choose(values, label, key = 'word', render) {
    if (!selections.has(key)) selections.set(key, { index: 0, expanded: false });
    const control = meaningChoices(values, { label, state: selections.get(key), render,
      activate: () => { activeChooser = key; }, changed: () => { if (active && !bubble.hidden) place(active.rect); } });
    choosers.push({ key, ...control }); return control.root;
  }
  function revealMandarin() {
    if (!active || !bubble.classList.contains('mandarin-compact')) return false;
    active.expanded = true;
    bubble.classList.remove('mandarin-compact');
    hint.hidden = false;
    const card = answer.querySelector('.mandarin-card');
    card.removeAttribute('role');
    card.removeAttribute('tabindex');
    card.removeAttribute('aria-keyshortcuts');
    place(active.rect);
    return true;
  }
  function cycle(step) {
    const revealed = revealMandarin();
    const current = choosers.find((item) => item.key === activeChooser && item.count > 1) || choosers.find((item) => item.count > 1);
    if (!current) return revealed;
    current.cycle(step); return true;
  }
  bubble.addEventListener('click', revealMandarin);
  bubble.addEventListener('keydown', event => {
    if (bubble.classList.contains('mandarin-compact') && ['ArrowUp', 'ArrowDown'].includes(event.key)
      && keydown(event)) event.stopPropagation();
    if (['Enter', ' '].includes(event.key) && revealMandarin()) {
      event.preventDefault();
      answer.querySelector('.meaning-toggle')?.focus({ preventScroll: true });
    }
  }, true);
  const isControl = (target) => target?.closest?.('button,a,input,select,textarea,summary,[role="option"],[role="listbox"]');
  bubble.addEventListener('pointerdown', (event) => {
    touch = event.pointerType === 'touch' && !isControl(event.target) ? { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, moved: false } : null;
  });
  bubble.addEventListener('pointermove', (event) => { if (touch && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > 12) touch.moved = true; });
  bubble.addEventListener('pointercancel', () => { touch = null; });
  bubble.addEventListener('pointerup', (event) => {
    const tap = touch; touch = null;
    if (!tap || event.pointerType !== 'touch' || event.pointerId !== tap.id || tap.moved || event.timeStamp - tap.time > 600
      || Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 12 || isControl(event.target) || !document.getSelection()?.isCollapsed) return;
    if (!bubble.hidden) cycle(1);
  });
  function cancelHover() {
    clearTimeout(timer);
    candidate = undefined;
  }
  function dismissLater(delay = 450) {
    cancelHover();
    if (!interacting && !bubble.contains(document.activeElement)) timer = setTimeout(clear, delay);
  }
  bubble.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'touch') interacting = true;
    cancelHover();
  });
  bubble.addEventListener('focusin', cancelHover);
  bubble.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'touch') return;
    interacting = false; dismissLater();
  });
  bubble.addEventListener('focusout', (event) => { if (!bubble.contains(event.relatedTarget)) dismissLater(); });

  function clear() {
    touch = null;
    cancelHover();
    controller?.abort();
    controller = undefined;
    active = undefined;
    interacting = false;
    selections.clear(); choosers = []; activeChooser = undefined;
    bubble.hidden = true;
  }

  function place(rect) {
    // Keep an expanded menu under the pointer/focus; let it scroll instead of
    // moving the popup away from the user as its contents get taller.
    if ((interacting || bubble.contains(document.activeElement)) && bubble.style.top) {
      bubble.style.left = `${Math.max(8, Math.min(Number.parseFloat(bubble.style.left) || 8, window.innerWidth - bubble.offsetWidth - 8))}px`;
      bubble.style.maxHeight = `${Math.max(48, Math.min(window.innerHeight * .8, window.innerHeight - Number.parseFloat(bubble.style.top) - 8))}px`;
      return;
    }
    bubble.style.maxHeight = '80vh';
    const width = bubble.offsetWidth;
    let height = bubble.offsetHeight;
    const left = Math.min(window.innerWidth - width - 10, Math.max(10, (rect.left + rect.right - width) / 2));
    const strip = sentenceOpen() && document.querySelector('#sentence-panel');
    const upperEdge = strip ? Math.max(8, strip.getBoundingClientRect().bottom + 6) : 8;
    const above = rect.top - 11 - upperEdge, below = window.innerHeight - rect.bottom - 17;
    if (strip && height > Math.max(above, below)) {
      bubble.style.maxHeight = Math.max(64, above, below) + 'px';
      height = bubble.offsetHeight;
    }
    const top = above >= height ? rect.top - height - 11 : rect.bottom + 9;
    bubble.style.left = `${Math.max(8, left)}px`;
    bubble.style.top = `${Math.max(8, Math.min(window.innerHeight - height - 8, top))}px`;
  }

  async function show(item, mode, language, getContext) {
    if (active !== item) return;
    language = nodeLanguage(item.node, language, item.word, languages());
    const chinese = hasHan(item.word) && language === 'zh';
    let mandarin;
    if (chinese) {
      const root = item.node.parentElement.closest('p,li,blockquote,td,h1,h2,h3,h4,h5,h6') || item.node.parentElement.closest('.textLayer') || item.node.parentElement;
      const content = readingText(root);
      const run = content.runs.find((part) => part.node === item.node && part.offset <= item.caret && part.offset + part.end - part.start > item.caret);
      const offset = run ? run.start + item.caret - run.offset : item.caret;
      let from = Math.max(0, offset - 150);
      const text = run ? content.text : item.node.data;
      if (/[\uDC00-\uDFFF]/u.test(text[from])) from--;
      mandarin = { text: text.slice(from, from + 350), offset: offset - from };
    }
    const { translationLanguage, synonymContextHelp } = languageHelpPreferences(preferences(), language);
    const dictionary = mode === 'synonyms';
    const useContextHelp = dictionary && synonymContextHelp === true;
    const context = dictionary && !useContextHelp ? '' : getContext(item);
    const target = mode === 'translation' ? translationLanguage : language;
    const detected = lemmaAt(item.node, item.index);
    const pos = detected?.pos;
    const key = JSON.stringify([mode, language, target, item.word, context, mandarin, detected?.lemma, pos]);
    const label = mode === 'translation' ? `${languageName(target)} translation` : modes[mode];
    lemmaLabel.textContent = detected?.lemmaUncertain && detected.lemmaCandidates?.length
      ? `Possible lemmas · ${detected.lemmaCandidates.join(' / ')}`
      : detected?.lemma ? `Lemma · ${detected.lemma}` : '';
    const attached = detected?.components?.filter((part) => part.pos === 'PRON').map((part) => part.word);
    if (attached?.length) lemmaLabel.textContent += ` · Pronouns: ${attached.join(' + ')}`;
    lemmaLabel.hidden = chinese || !detected?.lemma;
    function display(result) {
      choosers = [];
      const compact = Boolean(result.mandarin && !item.expanded);
      bubble.classList.toggle('mandarin-compact', compact);
      hint.hidden = compact;
      if (result.mandarin) {
        heading.textContent = result.mandarin.word;
        hint.textContent = 'Mandarin dictionary';
        answer.replaceChildren(mandarinHelp(result.mandarin, choose, (word) => { heading.textContent = word; },
          result.text ? `${result.status === 'context' ? 'AI context explanation' : label}: ${result.text}` : ''));
        if (compact) {
          const card = answer.querySelector('.mandarin-card');
          card.tabIndex = 0;
          card.setAttribute('role', 'button');
          card.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
        }
        return;
      }
      answer.lang = result.language ?? target;
      answer.textContent = result.text;
      const title = result.status === 'context' ? 'AI context explanation'
        : result.senses?.every((sense) => sense.readingNote) ? 'Reading note'
        : result.status === 'meaning' ? 'Dictionary meaning' : label;
      hint.textContent = result.lemma && result.lemma !== detected?.lemma ? `${title} · ${result.lemma}` : title;
      if (result.senses?.length) {
        const senses = result.senses;
        const renderSense = (index) => {
          const { label: meaning, labelLanguage, terms, source, lemma } = senses[index];
          const sense = element('div', 'word-sense');
          if (source) {
            const headword = lemma && lemma !== result.lemma && lemma !== item.word.toLocaleLowerCase(language);
            sense.append(element('div', 'word-sense-source', headword ? `${lemma} · ${source}` : source));
          }
          if (meaning) {
            const caption = element('div', terms.length ? 'word-sense-label' : 'word-gloss', meaning);
            caption.lang = labelLanguage || 'en';
            caption.dir = 'auto';
            sense.append(caption);
          }
          if (terms.length) {
            const choices = element('div', '', terms.join(', '));
            choices.dir = 'auto';
            sense.append(choices);
          }
          return sense;
        };
        answer.replaceChildren(choose(senses.map((sense) => [sense.label, ...(sense.terms || [])].filter(Boolean).join(' · ') || sense.source || 'Dictionary meaning'), 'dictionary meaning', 'word', renderSense));
      }
    }
    heading.textContent = item.word;
    const reuse = preferences().cacheAI !== false;
    display(reuse && cache.get(key) || { text: 'Looking up word…', language: 'en' });
    bubble.hidden = false;
    place(item.rect);
    if (reuse && cache.has(key)) return;

    const lookup = new AbortController();
    controller = lookup;
    const askWord = (task, passage) => request('/api/ai/word', {
      method: 'POST', signal: lookup.signal,
      body: { mode: task, language, translationLanguage, word: item.resolvedWord || item.word, context: passage,
        lemma: detected?.lemma, pos: task === 'context' || task === 'definition' ? pos : undefined },
    });
    let checkingContext = false;
    try {
      if (chinese) {
        const local = await request('/api/mandarin/word', { method: 'POST', signal: lookup.signal, body: mandarin });
        if (active !== item) return;
        item.resolvedWord = local.word;
        const result = { mandarin: local }; let complete = true;
        display(result); place(item.rect);
        if (!(mode === 'translation' && /^en(?:-|$)/u.test(target))) {
          try {
            const passage = getContext(item);
            let extra = await askWord(mode, passage);
            if (useContextHelp && extra.status === 'missing' && passage.trim()) extra = { ...await askWord('context', passage), status: 'context' };
            Object.assign(result, extra);
          }
          catch (error) { if (error.name === 'AbortError') throw error; complete = false; result.text = error.message; }
        }
        if (reuse && preferences().cacheAI !== false && complete) cache.set(key, result);
        if (cache.size > 220) cache.delete(cache.keys().next().value);
        if (active === item) { display(result); place(item.rect); }
        return;
      }
      let result = await askWord(mode, dictionary ? '' : context);
      if (active !== item) return;
      if (useContextHelp && result.status === 'missing' && context.trim()) {
        checkingContext = true;
        display({ text: 'Reading the surrounding text…', language: 'en', status: 'context' });
        place(item.rect);
        result = { ...await askWord('context', context), status: 'context' };
      }
      if (reuse && preferences().cacheAI !== false) cache.set(key, result);
      if (cache.size > 220) cache.delete(cache.keys().next().value);
      if (active === item) display(result);
    } catch (error) {
      if (active === item && error.name !== 'AbortError') {
        display({
          text: checkingContext && !error.status ? 'No dictionary entry. AI explanation unavailable.' : error.message,
          language: 'en',
        });
      }
    }
    if (active === item) place(item.rect);
  }

  function bind(root, language, getContext) {
    if (!root) return;
    const listeners = new AbortController();
    let segmenter;
    try { segmenter = new Intl.Segmenter(language, { granularity: 'word' }); }
    catch { /* Use the Unicode word pattern if segmentation is unavailable. */ }
    let roots = boundRoots.get(root.ownerDocument);
    if (!roots) { roots = new Map(); boundRoots.set(root.ownerDocument, roots); }
    for (const [previous] of roots) if (!previous.isConnected) roots.delete(previous);
    roots.set(root, segmenter);

    function inspect(event, tap = false) {
      if (event.pointerType === 'touch' && !tap) return;
      const { mode } = preferences();
      if (event.buttons || !root.ownerDocument.getSelection()?.isCollapsed) return clear();
      if (mode === 'off') {
        if (tap && sentenceOpen()) {
          const item = wordAt(root, event, segmenter);
          if (item) onPoint(item.node, item.caret);
        }
        return clear();
      }
      // The word may be in an EPUB iframe, but its popup is in the main window.
      // Protect the gap between them, even when it crosses another line of text.
      if (!tap && active && !bubble.hidden) {
        const frame = root.ownerDocument.defaultView.frameElement?.getBoundingClientRect();
        const x = event.clientX + (frame?.left || 0), y = event.clientY + (frame?.top || 0);
        const box = bubble.getBoundingClientRect(), word = active.rect;
        if (x >= Math.min(box.left, word.left) && x <= Math.max(box.right, word.right)
          && ((y > word.bottom && y <= box.top) || (y < word.top && y >= box.bottom))) return cancelHover();
      }
      const item = wordAt(root, event, segmenter);
      if (!item) return tap || bubble.hidden ? clear() : dismissLater();
      if (active?.node === item.node && active.index === item.index) {
        return tap ? clear() : cancelHover();
      }
      if (!tap && candidate?.node === item.node && candidate.index === item.index) return;
      if (tap) clear(); else cancelHover();
      candidate = item;
      timer = setTimeout(() => {
        clear();
        if (event.isTrusted) onWord();
        onPoint(item.node, item.caret);
        active = item;
        void show(item, mode, language, getContext);
      }, tap ? 0 : 400);
    }
    const options = { signal: listeners.signal };
    root.addEventListener('pointermove', inspect, options);
    root.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'touch') dismissLater(950);
    }, options);
    root.addEventListener('pointerdown', (event) => { if (event.pointerType !== 'touch') clear(); }, options);
    root.addEventListener('pointerup', (event) => { if (event.pointerType === 'touch') inspect(event, true); }, options);
    root.addEventListener('click', (event) => {
      if (event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents || root.ownerDocument.getSelection()?.isCollapsed === false) return;
      const item = wordAt(root, event, segmenter);
      if (item) {
        seekWord(item.node, item.index);
        if (sentenceOpen()) inspect(event, true);
      }
    }, options);
    return () => { roots.delete(root); listeners.abort(); };
  }

  function keydown(event) {
    if (bubble.hidden || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
    if (event.key === 'Escape') { event.preventDefault(); clear(); return true; }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return false;
    if (!cycle(event.key === 'ArrowDown' ? 1 : -1)) return false;
    event.preventDefault(); return true;
  }
  function at(event) {
    const doc = event.target?.ownerDocument;
    for (const [root, segmenter] of boundRoots.get(doc) || []) if (root.contains(event.target)) {
      const item = wordAt(root, event, segmenter); if (item) return item;
    }
    return null;
  }
  return { clear, bind, keydown, at, hitTest: (event) => Boolean(at(event)), reset: () => { clear(); cache.clear(); } };
}
