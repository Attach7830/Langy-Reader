"""OCRmyPDF plugin for book spreads. Only the invisible text layer is split."""
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory

from PIL import Image
from ocrmypdf import hookimpl
from ocrmypdf.builtin_plugins.tesseract_ocr import TesseractOcrEngine
import pikepdf

# Tesseract's text-only PDF uses one Unicode glyphless font across all pages.
# Keep the text operators at page level so OCRmyPDF can graft that font.
def layer_contents(page, remove_numbers):
    if not remove_numbers:
        return page.Contents.read_bytes()
    height = float(page.MediaBox[3])
    operations = pikepdf.parse_content_stream(page)
    lines, y = [], 0
    for i, (args, op) in enumerate(operations):
        if str(op) == 'Tm':
            y = float(args[5])
        elif str(op) == 'Td':
            y += float(args[1])
        elif str(op) in ('Tj', 'TJ'):
            strings = args[0] if str(op) == 'TJ' else args
            words = ''.join(bytes(s).decode('utf-16-be', errors='replace') for s in strings if isinstance(s, pikepdf.String))
            if not lines or abs(y - lines[-1][0]) > 2:
                lines.append((y, [], []))
            lines[-1][1].append(i)
            lines[-1][2].append(words)
    omit = set()
    for baseline, indexes, words in lines:
        if (baseline < height * .10 or baseline > height * .90) and re.fullmatch(
                r'[-–—·•(\[]?\s*\d{1,5}\s*[-–—·•)\]]?', ''.join(words).strip()):
            omit.update(indexes)
    return pikepdf.unparse_content_stream([op for i, op in enumerate(operations) if i not in omit])


class SpreadEngine(TesseractOcrEngine):
    @staticmethod
    def generate_pdf(input_file, output_pdf, output_text, options):
        layout = json.loads(os.environ['LANGY_OCR_LAYOUT'])
        # OCRmyPDF names page work files with their one-based source index.
        page_number = int(Path(input_file).name.split('_', 1)[0])
        divider = None if page_number in layout.get('single', []) else layout.get('divider')
        remove_numbers = layout.get('removePageNumbers', False)
        if not divider and not remove_numbers:
            return TesseractOcrEngine.generate_pdf(input_file, output_pdf, output_text, options)
        with TemporaryDirectory() as directory, Image.open(input_file) as image, pikepdf.Pdf.new() as result:
            dpi = tuple(round(d) for d in image.info['dpi'])
            cut = round(image.width * divider / 100) if divider else 0
            spans = [(0, cut), (cut, image.width)] if cut else [(0, image.width)]
            if layout.get('rtl'):
                spans.reverse()
            width, height = image.width * 72 / dpi[0], image.height * 72 / dpi[1]
            target = result.add_blank_page(page_size=(width, height))
            streams, texts = [], []
            for i, (left, right) in enumerate(spans):
                path = Path(directory) / f'part{i}.png'
                with image.crop((left, 0, right, image.height)) as part:
                    part.save(path, dpi=dpi)
                pdf, text = path.with_suffix('.pdf'), path.with_suffix('.txt')
                TesseractOcrEngine.generate_pdf(path, pdf, text, options)
                if not pdf.stat().st_size:
                    continue
                with pikepdf.Pdf.open(pdf) as recognized:
                    page = recognized.pages[0]
                    if not streams:
                        target.Resources = result.copy_foreign(recognized.make_indirect(page.Resources))
                    x = left * width / image.width
                    streams.extend([f'q 1 0 0 1 {x:.6f} 0 cm'.encode(), layer_contents(page, remove_numbers), b'Q'])
                    texts.append(text.read_bytes())
            target.Contents = result.make_stream(b'\n'.join(streams))
            result.save(output_pdf)
            Path(output_text).write_bytes(b'\n'.join(texts))


@hookimpl
def get_ocr_engine():
    return SpreadEngine()
