"""Find pictures worth describing: image files, PDF pages with figures, images in Word/PowerPoint."""

import hashlib
import io
import logging
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

from .costs import cost_usd

log = logging.getLogger(__name__)

# Figures must cover this share of a PDF page; full-page images are scans, which OCR already reads.
MIN_FIGURE_SHARE = 0.10
MAX_FIGURE_SHARE = 0.90
MIN_PIXELS = 150  # smaller images are logos and icons
MAX_PICTURES = 300  # per document, to keep a huge manual from running up a surprise bill
PDF_RENDER_SCALE = 1.5  # the whole page is sent, so captions and labels around the figure come along
# Images go out at most 1568 px on the long side and 1.15 MP (Claude's sweet spot; fine for OpenAI too).
MAX_EDGE = 1568
MAX_AREA = 1_150_000
# Per-picture estimate: ≈1550 image tokens + prompt in; out a description plus brief thinking —
# a real Haiku 5.5 run averaged ≈700 output tokens per picture.
ESTIMATE_INPUT_TOKENS = 1800
ESTIMATE_OUTPUT_TOKENS = 700


@dataclass
class Picture:
    key: str  # stable within the document, so finished descriptions are never paid for twice
    page: int | None
    location: str
    load: Callable[[], Image.Image]


def _from_bytes(blob: bytes) -> Image.Image:
    from .extract.plain import open_image  # noqa: F401  (registers HEIF and normalizes orientation)

    image = Image.open(io.BytesIO(blob))
    return image.convert("RGB")


def _big_enough(blob: bytes) -> bool:
    try:
        with Image.open(io.BytesIO(blob)) as image:
            return min(image.size) >= MIN_PIXELS
    except Exception:
        return False


def _pdf(path: Path) -> list[Picture]:
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw

    pictures = []
    document = pdfium.PdfDocument(path)
    try:
        for index in range(len(document)):
            page = document[index]
            width, height = page.get_size()
            covered = 0.0
            for obj in page.get_objects(filter=[raw.FPDF_PAGEOBJ_IMAGE]):
                left, bottom, right, top = obj.get_bounds()
                w = max(0.0, min(right, width) - max(left, 0.0))
                h = max(0.0, min(top, height) - max(bottom, 0.0))
                covered += w * h
            share = covered / (width * height) if width and height else 0
            if MIN_FIGURE_SHARE <= share < MAX_FIGURE_SHARE:
                pictures.append(Picture(f"page-{index + 1}", index + 1, "", _page_loader(path, index)))
    finally:
        document.close()
    return pictures


def _page_loader(path: Path, index: int) -> Callable[[], Image.Image]:
    def load() -> Image.Image:
        import pypdfium2 as pdfium

        document = pdfium.PdfDocument(path)
        try:
            from .extract.pdf import render_scale

            page = document[index]
            return page.render(scale=render_scale(*page.get_size(), PDF_RENDER_SCALE)).to_pil().convert("RGB")
        finally:
            document.close()

    return load


def _docx(path: Path) -> list[Picture]:
    import docx

    pictures, seen = [], set()
    for part in docx.Document(str(path)).part.package.image_parts:
        blob = part.blob
        digest = hashlib.sha1(blob).hexdigest()[:12]
        if digest in seen or not _big_enough(blob):
            continue
        seen.add(digest)
        pictures.append(Picture(f"image-{digest}", None, "", lambda blob=blob: _from_bytes(blob)))
    return pictures


def _pptx(path: Path) -> list[Picture]:
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    def walk(shapes):
        for shape in shapes:
            if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
                yield from walk(shape.shapes)
            elif shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                yield shape.image.blob

    pictures = []
    for number, slide in enumerate(Presentation(str(path)).slides, start=1):
        for i, blob in enumerate(b for b in walk(slide.shapes) if _big_enough(b)):
            pictures.append(Picture(f"slide-{number}-{i}", number, "", lambda blob=blob: _from_bytes(blob)))
    return pictures


def find_pictures(path: Path, kind: str) -> list[Picture]:
    from .extract.plain import open_image

    try:
        if kind == "image":
            return [Picture("image", None, "", lambda: open_image(path))]
        if kind == "pdf":
            found = _pdf(path)
        elif kind == "docx" and path.suffix.lower() == ".docx":
            found = _docx(path)
        elif kind == "pptx" and path.suffix.lower() == ".pptx":
            found = _pptx(path)
        else:
            return []
    except Exception:
        log.exception("could not look for pictures in %s", path.name)
        return []
    return found[:MAX_PICTURES]


def prepare_jpeg(image: Image.Image) -> bytes:
    image = image.convert("RGB")
    scale = min(1.0, MAX_EDGE / max(image.size), (MAX_AREA / (image.size[0] * image.size[1])) ** 0.5)
    if scale < 1.0:
        image = image.resize(
            (max(1, int(image.size[0] * scale)), max(1, int(image.size[1] * scale))), Image.LANCZOS
        )
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=85)
    return buffer.getvalue()


def estimate_cost(model: str, pictures: int) -> tuple[float | None, bool]:
    return cost_usd(model, ESTIMATE_INPUT_TOKENS * pictures, ESTIMATE_OUTPUT_TOKENS * pictures)
