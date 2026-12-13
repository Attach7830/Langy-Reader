"""PDF layout operations independent of the selected recognition engine."""
from collections import defaultdict
import re
import unicodedata

from fastapi import HTTPException
from pypdf import PdfReader, PdfWriter


def rotate_pdf(source, destination, turns):
    """Apply relative clockwise quarter turns without rasterizing the page."""
    reader = PdfReader(source)
    if reader.is_encrypted or not 0 < len(reader.pages) <= 2000:
        raise HTTPException(422, 'Choose an unencrypted PDF with 1 to 2,000 pages.')
    if len(turns) != len(reader.pages) or not re.fullmatch('[0123]+', turns):
        raise HTTPException(422, 'The rotation settings do not match this PDF. Reopen the preview.')
    writer = PdfWriter(clone_from=reader)
    for page, turn in zip(writer.pages, turns):
        if turn != '0':
            page.rotate(int(turn) * 90)
            page.rotation %= 360
    writer.write(destination)
    return len(turns)


def _top_fraction(page, cm, tm):
    # Text coordinates can be nested in a form, as in OCRmyPDF's text layer.
    x = cm[0] * tm[4] + cm[2] * tm[5] + cm[4]
    y = cm[1] * tm[4] + cm[3] * tm[5] + cm[5]
    box = page.cropbox
    u = (x - float(box.left)) / max(1, float(box.width))
    v = (y - float(box.bottom)) / max(1, float(box.height))
    return {0: 1-v, 90: u, 180: v, 270: 1-u}.get(page.rotation % 360, 1)


def _signature(text):
    normalized = unicodedata.normalize('NFKC', text).casefold()
    # Running titles often have a changing folio at one end. Keep internal
    # numerals distinct, e.g. names of different chapters.
    if re.match(r'^(?:chapter|cap[ií]tulo|chapitre|kapitel|part|parte|section|unit|unidad|unidade)\s+\d+\b', normalized):
        return normalized
    normalized = re.sub(r'^\d{1,5}[\s|·–—-]+|[\s|·–—-]+\d{1,5}$', '', normalized)
    return ''.join(c for c in normalized if c.isalnum())


def extract_pages(pages, detect_headers=False, *, separate_headers=False):
    if not (detect_headers or separate_headers):
        return [' '.join((page.extract_text() or '').split()) for page in pages], 0
    occurrences = defaultdict(list)
    texts = []
    for index, page in enumerate(pages):
        candidates = defaultdict(list)

        def collect(fragment, cm, tm, _font, _size):
            text = ' '.join(fragment.split())
            if not text or len(text) > 120 or '\n' in fragment.strip():
                return
            top = _top_fraction(page, cm, tm)
            if not 0 <= top <= .12:
                return
            key = _signature(text)
            if sum(c.isalpha() for c in key) >= 2:
                candidates[text].append((key, top))

        raw = page.extract_text(visitor_text=collect) or ''
        text = ' '.join(raw.split())
        texts.append(text)
        # Match whole extracted lines only, so a title in a sentence or a
        # nested form's duplicate callback cannot erase unrelated body text.
        positions = defaultdict(list)
        start = 0
        for line in raw.splitlines():
            label = ' '.join(line.split())
            if not label:
                continue
            if label in candidates:
                positions[label].append(start)
            start += len(label) + 1
        for label, starts in positions.items():
            # A spread may contain the same running title in both halves.
            # Leave ambiguous full-line matches elsewhere on the page alone.
            hits = candidates[label]
            if len(hits) != len(starts):
                continue
            for (key, top), start in zip(hits, starts):
                occurrences[key].append((index, top, start, start + len(label)))

    matches = defaultdict(set)
    for entries in occurrences.values():
        # Count distinct scans, not repeated labels on one two-page spread.
        if len({row[0] for row in entries}) < 3:
            continue
        bands = defaultdict(set)
        for index, top, _, _ in entries:
            bands[round(top * 100)].add(index)
        repeated = {band for band in bands if len(set().union(
            *(bands.get(b, set()) for b in range(band - 2, band + 3)))) >= 3}
        for index, top, start, end in entries:
            if round(top * 100) in repeated:
                matches[index].add((start, end))
    count = 0
    for index, spans in matches.items():
        text = texts[index]
        parts = []
        cursor = 0
        for start, end in sorted(spans):
            parts.append(text[cursor:start].strip())
            if separate_headers:
                parts.append(text[start:end])
            cursor = end
        parts.append(text[cursor:].strip())
        # Blank lines become real paragraphs in both the reader and exported
        # EPUB. A second header on a two-page spread needs a break on both sides.
        separator = '\n\n' if separate_headers else ' '
        clean = separator.join(part for part in parts if part)
        if clean and clean != text:
            texts[index] = clean
            count += len(spans)
    return texts, count
