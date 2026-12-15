import io

import pytest
from PIL import Image

from fundus.pictures import (
    ESTIMATE_INPUT_TOKENS,
    ESTIMATE_OUTPUT_TOKENS,
    estimate_cost,
    find_pictures,
    prepare_jpeg,
)


def photo(size=(600, 400), color=(40, 120, 200)) -> Image.Image:
    img = Image.new("RGB", size, color)
    img.paste((250, 200, 30), (50, 50, size[0] // 2, size[1] // 2))
    return img


def test_an_image_file_is_one_picture(tmp_path):
    path = tmp_path / "foto.jpg"
    photo().save(path)

    [picture] = find_pictures(path, "image")

    assert (picture.page, picture.key) == (None, "image")
    assert picture.load().size == (600, 400)


def test_pdf_pages_with_figures_but_not_text_only_or_scanned_pages(tmp_path):
    from fpdf import FPDF

    pdf = FPDF()
    pdf.set_font("Helvetica", size=12)
    pdf.add_page()
    pdf.multi_cell(0, 6, "Nur Text auf dieser Seite.")
    pdf.add_page()
    pdf.multi_cell(0, 6, "Abbildung 3: Wagenheber ansetzen")
    pdf.image(photo(), x=30, y=40, w=150)
    path = tmp_path / "handbuch.pdf"
    pdf.output(str(path))

    pictures = find_pictures(path, "pdf")

    assert [p.page for p in pictures] == [2]
    assert pictures[0].load().width > 500


def test_scanned_pdf_pages_are_left_to_ocr(tmp_path):
    path = tmp_path / "scan.pdf"
    photo((1240, 1754)).save(path, "PDF", resolution=150)

    assert find_pictures(path, "pdf") == []


def test_pictures_in_word_documents_skip_tiny_logos(tmp_path):
    import docx

    big, tiny = tmp_path / "big.png", tmp_path / "tiny.png"
    photo().save(big)
    photo((32, 32)).save(tiny)
    document = docx.Document()
    document.add_paragraph("Bild:")
    document.add_picture(str(big))
    document.add_picture(str(tiny))
    path = tmp_path / "brief.docx"
    document.save(path)

    pictures = find_pictures(path, "docx")

    assert len(pictures) == 1
    assert pictures[0].load().size == (600, 400)


def test_pictures_in_presentations_know_their_slide(tmp_path):
    from pptx import Presentation
    from pptx.util import Inches

    img = tmp_path / "bild.png"
    photo().save(img)
    prs = Presentation()
    prs.slides.add_slide(prs.slide_layouts[5])
    slide = prs.slides.add_slide(prs.slide_layouts[5])
    slide.shapes.add_picture(str(img), Inches(1), Inches(1))
    path = tmp_path / "folien.pptx"
    prs.save(path)

    assert [p.page for p in find_pictures(path, "pptx")] == [2]


def test_formats_without_picture_support_have_none(tmp_path):
    path = tmp_path / "a.txt"
    path.write_text("x")

    assert find_pictures(path, "text") == []


def test_prepare_jpeg_downscales_large_pictures():
    data = prepare_jpeg(photo((4000, 3000)))

    img = Image.open(io.BytesIO(data))
    assert img.format == "JPEG"
    assert max(img.size) <= 1568
    assert img.size[0] * img.size[1] <= 1_150_000


def test_estimate_uses_the_price_list():
    cost, estimated = estimate_cost("claude-opus-5-5", 10)

    assert cost == pytest.approx(10 * (ESTIMATE_INPUT_TOKENS * 4 + ESTIMATE_OUTPUT_TOKENS * 20) / 1e6)
    assert estimated is False
    assert estimate_cost("mystery-model", 3) == (None, False)


def test_estimate_does_not_promise_less_than_real_runs_cost():
    # Real run, 11 pictures with claude-haiku-5-5 (2026-12-15): 13411 input + 7656 output tokens = $0.0052,
    # i.e. ≈ $0.00047 per picture. The estimate shown before describing must not be lower than that.
    observed_per_picture = (13411 * 0.10 + 7656 * 0.50) / 1e6 / 11

    estimate, _ = estimate_cost("claude-haiku-5-5", 1)

    assert estimate >= observed_per_picture
