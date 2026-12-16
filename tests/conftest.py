"""Builders for small sample documents, generated on the fly so the repo holds no binaries."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from fundus import api as api_module
from fundus.ingest import Ingestor
from fundus.keys import MemorySecrets


def render_text_image(lines: list[str], size=(1400, 500)) -> Image.Image:
    font = ImageFont.load_default(size=34)
    img = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(img)
    for i, line in enumerate(lines):
        draw.text((40, 40 + i * 70), line, fill="black", font=font)
    return img


@pytest.fixture
def make_pdf(tmp_path):
    def _make(pages: list[str], name="doc.pdf", user_password: str | None = None) -> Path:
        from fpdf import FPDF

        pdf = FPDF()
        pdf.set_font("Helvetica", size=12)
        for text in pages:
            pdf.add_page()
            pdf.multi_cell(0, 6, text)
        if user_password:
            pdf.set_encryption(owner_password="owner", user_password=user_password)
        path = tmp_path / name
        pdf.output(str(path))
        return path

    return _make


@pytest.fixture
def make_scanned_pdf(tmp_path):
    def _make(lines: list[str], name="scan.pdf") -> Path:
        path = tmp_path / name
        render_text_image(lines).save(path, "PDF", resolution=150)
        return path

    return _make


@pytest.fixture
def make_image(tmp_path):
    def _make(lines: list[str], name="photo.png") -> Path:
        path = tmp_path / name
        render_text_image(lines).save(path)
        return path

    return _make


@pytest.fixture
def make_docx(tmp_path):
    def _make(blocks: list[tuple], name="doc.docx") -> Path:
        """blocks: ("h1", text) | ("h2", text) | ("p", text) | ("table", [[cells], ...])"""
        import docx

        d = docx.Document()
        for kind, value in blocks:
            if kind == "h1":
                d.add_heading(value, level=1)
            elif kind == "h2":
                d.add_heading(value, level=2)
            elif kind == "p":
                d.add_paragraph(value)
            elif kind == "table":
                table = d.add_table(rows=len(value), cols=len(value[0]))
                for r, row in enumerate(value):
                    for c, cell in enumerate(row):
                        table.cell(r, c).text = cell
        path = tmp_path / name
        d.save(path)
        return path

    return _make


@pytest.fixture
def make_xlsx(tmp_path):
    def _make(sheets: dict[str, list[list]], name="book.xlsx") -> Path:
        import openpyxl

        wb = openpyxl.Workbook()
        wb.remove(wb.active)
        for title, rows in sheets.items():
            ws = wb.create_sheet(title)
            for row in rows:
                ws.append(row)
        path = tmp_path / name
        wb.save(path)
        return path

    return _make


@pytest.fixture
def make_pptx(tmp_path):
    def _make(slides: list[tuple[str, str, str]], name="deck.pptx") -> Path:
        """slides: (title, body, notes)"""
        from pptx import Presentation

        prs = Presentation()
        for title, body, notes in slides:
            slide = prs.slides.add_slide(prs.slide_layouts[1])
            slide.shapes.title.text = title
            slide.placeholders[1].text = body
            if notes:
                slide.notes_slide.notes_text_frame.text = notes
        path = tmp_path / name
        prs.save(path)
        return path

    return _make


class FakeOcr:
    def __init__(self, text="ERKANNTER TEXT"):
        self.text = text
        self.calls = 0

    def read(self, image) -> str:
        self.calls += 1
        return self.text


@pytest.fixture
def fake_ocr():
    return FakeOcr()


class HashEmbedder:
    """Deterministic bag-of-words vectors: texts sharing words get similar vectors."""

    name = "hash-test"
    dim = 64

    def _vector(self, text):
        import hashlib
        import re

        import numpy as np

        v = np.zeros(self.dim, dtype=np.float32)
        for word in re.findall(r"\w+", text.casefold()):
            h = int(hashlib.md5(word.encode()).hexdigest(), 16)
            v[h % self.dim] += 1.0 if (h >> 8) % 2 else -1.0
        n = np.linalg.norm(v)
        return v / n if n else v

    def embed_passages(self, texts):
        import numpy as np

        return np.vstack([self._vector(t) for t in texts]) if texts else np.zeros((0, self.dim), np.float32)

    def embed_query(self, text):
        return self._vector(text)


@pytest.fixture
def embedder():
    return HashEmbedder()


@pytest.fixture
def library(tmp_path, embedder):
    from fundus.library import Library

    lib = Library(tmp_path / "fundus.db", embedder_name=embedder.name, dim=embedder.dim)
    yield lib
    lib.close()


# The app around a library. test_api and test_describer have their own, more detailed versions.


@pytest.fixture
def ingestor(library, embedder, fake_ocr, tmp_path):
    files = tmp_path / "files"
    files.mkdir()
    return Ingestor(library, files, embedder, fake_ocr)


@pytest.fixture
def client(library, ingestor, embedder, tmp_path):
    app = api_module.create_app(
        library=library,
        ingestor=ingestor,
        embedder=embedder,
        secrets=MemorySecrets(),
        token="t",
        allowed_hosts={"testserver"},
        static_dir=None,
        scratch_dir=tmp_path / "scratch",
        open_file=lambda path: None,
    )
    return TestClient(app, headers={"X-Fundus-Token": "t"})


@pytest.fixture
def add(ingestor, library):
    def _add(name, folder="", text=None, read=True):
        doc, _ = ingestor.submit((text or f"Inhalt von {name}: Radmuttern lösen.").encode(), name, folder)
        if read:
            ingestor.process_next()
        return library.get_document(doc.id)

    return _add
