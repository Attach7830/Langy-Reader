import io
import unittest

from fastapi import HTTPException
from pypdf import PdfReader, PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from pdf_layout import extract_pages, rotate_pdf


def document(pages):
    writer = PdfWriter()
    font = DictionaryObject({NameObject('/Type'): NameObject('/Font'), NameObject('/Subtype'): NameObject('/Type1'),
                             NameObject('/BaseFont'): NameObject('/Helvetica')})
    for lines in pages:
        page = writer.add_blank_page(600, 800)
        page[NameObject('/Resources')] = DictionaryObject({
            NameObject('/Font'): DictionaryObject({NameObject('/F1'): font})})
        stream = DecodedStreamObject()
        stream.set_data(''.join(f'BT /F1 12 Tf 50 {y} Td ({label}) Tj ET\n' for y, label in lines).encode())
        page[NameObject('/Contents')] = writer._add_object(stream)
    writer.add_outline_item('Introduction', 0)
    result = io.BytesIO()
    writer.write(result)
    return result


class PDFLayoutTests(unittest.TestCase):
    def test_relative_rotation_preserves_outline_and_text(self):
        original = document([[(600, 'Original page')]] * 3)
        first, second = io.BytesIO(), io.BytesIO()
        self.assertEqual(rotate_pdf(original, first, '101'), 3)
        self.assertEqual([p.rotation for p in PdfReader(first).pages], [90, 0, 90])
        rotate_pdf(first, second, '312')
        saved = PdfReader(second)
        self.assertEqual([p.rotation for p in saved.pages], [0, 90, 270])
        self.assertEqual(saved.outline[0].title, 'Introduction')
        self.assertEqual(saved.pages[0].extract_text().strip(), 'Original page')

    def test_mismatched_or_invalid_rotations_are_rejected(self):
        for turns in ('12', '4', '-'):
            with self.assertRaises(HTTPException):
                rotate_pdf(document([[]]), io.BytesIO(), turns)

    def test_optional_running_headers_and_body_lines(self):
        pages = PdfReader(document([
            [(762 - i % 2, f'Stories {i}' if i % 2 else f'{i} | Author'), (730, f'Chapter {i}'),
             (555, f'Stories {i} appear here'), (480, 'The same body line'), (40, 'Footer')]
            for i in range(6)])).pages
        plain, count = extract_pages(pages)
        self.assertEqual(count, 0)
        self.assertIn('0 | Author', plain[0])
        clean, count = extract_pages(pages, True)
        self.assertEqual(count, 6)
        separated, count = extract_pages(pages, separate_headers=True)
        self.assertEqual(count, 6)
        for i, text in enumerate(separated):
            title = f'Stories {i}' if i % 2 else f'{i} | Author'
            self.assertEqual(text, title + '\n\n' + clean[i])
        for i, text in enumerate(clean):
            self.assertEqual(text, f'Chapter {i} Stories {i} appear here The same body line Footer')

    def test_short_documents_numerals_and_header_only_pages_are_preserved(self):
        for data in ([[(760, 'Title'), (600, 'Body')]] * 2, [[(760, 'Title')]] * 3,
                     [[(760, '123'), (500, 'Body')]] * 3):
            pages = PdfReader(document(data)).pages
            self.assertEqual(extract_pages(pages, True), extract_pages(pages))
            self.assertEqual(extract_pages(pages, separate_headers=True), extract_pages(pages))

    def test_same_title_on_two_halves_counts_once_per_scan(self):
        pages = PdfReader(document([[(768, 'Title'), (520, 'Left'), (768, 'Title'), (520, 'Right')]] * 3)).pages
        self.assertEqual(extract_pages(pages, True), (['Left Right'] * 3, 6))
        self.assertEqual(extract_pages(pages, separate_headers=True),
                         (['Title\n\nLeft\n\nTitle\n\nRight'] * 3, 6))
