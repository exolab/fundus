"""Hostile documents must not exhaust memory or loop the app (findings of the security review)."""

import struct
import zipfile

import pytest

from fundus.extract import ExtractionError, extract, legacy
from fundus.extract import pdf as pdfmod


def giant_page_pdf(path, box: int):
    """A tiny PDF whose single blank page measures box × box points."""
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {box} {box}] >>".encode(),
    ]
    body, offsets = b"%PDF-1.7\n", []
    for i, obj in enumerate(objs, 1):
        offsets.append(len(body))
        body += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(body)
    body += b"xref\n0 4\n0000000000 65535 f \n" + b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    body += f"trailer << /Size 4 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.write_bytes(body)
    return path


class SizeRecordingOcr:
    def __init__(self):
        self.sizes = []

    def read(self, image):
        self.sizes.append(image.size)
        return ""


@pytest.mark.parametrize(
    "width,height,wanted,expected",
    [(595, 842, 3.0, 3.0), (3000, 3000, 3.0, 5000 / 3000), (8600, 8600, 3.0, 5000 / 8600)],
)
def test_render_scale_caps_side_and_area(width, height, wanted, expected):
    scale = pdfmod.render_scale(width, height, wanted)

    assert scale == pytest.approx(expected, rel=1e-3)
    assert max(width, height) * scale <= pdfmod.MAX_RENDER_SIDE + 1
    assert width * height * scale * scale <= pdfmod.MAX_RENDER_PIXELS + 1


def test_giant_pdf_page_is_rendered_small_enough_for_ocr(tmp_path):
    ocr = SizeRecordingOcr()

    with pytest.raises(ExtractionError):  # blank page: nothing readable, but no memory blow-up
        extract(giant_page_pdf(tmp_path / "riesig.pdf", 3000), ocr=ocr)

    assert ocr.sizes and max(ocr.sizes[0]) <= pdfmod.MAX_RENDER_SIDE


def test_giant_pdf_page_is_rendered_small_enough_for_picture_descriptions(tmp_path):
    from fundus.pictures import _page_loader

    image = _page_loader(giant_page_pdf(tmp_path / "riesig.pdf", 8000), 0)()

    assert max(image.size) <= pdfmod.MAX_RENDER_SIDE


def odt_with(tmp_path, body: str):
    path = tmp_path / "doc.odt"
    content = (
        '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
        'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text>'
        f"{body}</office:text></office:body></office:document-content>"
    )
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("content.xml", content)
    return path


def test_odt_space_repeat_is_capped(tmp_path, fake_ocr):
    path = odt_with(tmp_path, '<text:p>a<text:s text:c="100000000"/>b</text:p>')

    text = extract(path, ocr=fake_ocr).sections[0].text

    assert len(text) < 10_000


def test_doc_pieces_cannot_amplify_text(monkeypatch):
    word = bytearray(4096)
    word[2048:3048] = b"A" * 1000
    pieces = 50
    cps = [i * 10_000_000 for i in range(pieces + 1)]  # each piece claims 10 M characters
    pcds = b"".join(struct.pack("<HIH", 0, legacy.COMPRESSED | (2048 * 2), 0) for _ in range(pieces))
    plc = struct.pack(f"<{pieces + 1}I", *cps) + pcds
    clx = b"\x02" + struct.pack("<I", len(plc)) + plc
    struct.pack_into("<II", word, legacy.FIB_FC_CLX, 0, len(clx))

    text = legacy._pieces(bytes(word), clx)

    assert len(text) <= pieces * len(word)  # each piece clamped to the stream
    monkeypatch.setattr(legacy, "MAX_DOC_CHARS", 5_000)
    assert len(legacy._pieces(bytes(word), clx)) <= 5_000


def test_oversized_parts_in_office_zips_are_refused(tmp_path, fake_ocr, monkeypatch):
    import docx

    from fundus.extract import ziplimits

    path = tmp_path / "gross.docx"
    docx.Document().save(path)
    with zipfile.ZipFile(path, "a", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/media/bombe.bin", b"\0" * 3_000_000)  # compresses to a few KB
    monkeypatch.setattr(ziplimits, "MAX_PART_BYTES", 1_000_000)

    with pytest.raises(ExtractionError) as err:
        extract(path, ocr=fake_ocr)

    assert err.value.code == "unreadable"


def test_oversized_odt_content_is_refused(tmp_path, fake_ocr, monkeypatch):
    from fundus.extract import ziplimits

    path = odt_with(tmp_path, "<text:p>" + "x" * 5000 + "</text:p>")
    monkeypatch.setattr(ziplimits, "MAX_PART_BYTES", 1000)

    with pytest.raises(ExtractionError):
        extract(path, ocr=fake_ocr)
