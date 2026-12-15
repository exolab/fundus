from pathlib import Path

import pypdfium2 as pdfium

from . import Extraction, ExtractionError, Ocr, Progress, Section

# Pages with less text than this are treated as scans and sent through OCR.
MIN_TEXT_CHARS = 25
# Render scale for OCR: 3 × 72 dpi ≈ 216 dpi, enough for small print in manuals.
OCR_SCALE = 3.0
# A crafted PDF can declare a huge page; cap the bitmap so one page cannot eat gigabytes of memory.
MAX_RENDER_SIDE = 5000
MAX_RENDER_PIXELS = 25_000_000
FPDF_ERR_PASSWORD = 4


def render_scale(width: float, height: float, wanted: float) -> float:
    """The wanted scale, reduced so the rendered bitmap stays within the side and area limits."""
    if width <= 0 or height <= 0:
        return wanted
    return min(wanted, MAX_RENDER_SIDE / max(width, height), (MAX_RENDER_PIXELS / (width * height)) ** 0.5)


def extract_pdf(path: Path, ocr: Ocr, progress: Progress) -> Extraction:
    try:
        document = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as exc:
        code = "encrypted" if getattr(exc, "err_code", None) == FPDF_ERR_PASSWORD else "unreadable"
        raise ExtractionError(code, str(exc)) from exc

    try:
        total = len(document)
        sections = []
        for index in range(total):
            page = document[index]
            text = page.get_textpage().get_text_range()
            if len(text.strip()) < MIN_TEXT_CHARS:
                image = page.render(scale=render_scale(*page.get_size(), OCR_SCALE)).to_pil()
                text = ocr.read(image) or text
            sections.append(Section(text=normalize(text), page=index + 1))
            progress((index + 1) / total)
        return Extraction(kind="pdf", pages=total, sections=sections)
    finally:
        document.close()


def normalize(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    return text.strip()
