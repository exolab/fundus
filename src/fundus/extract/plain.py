import csv
import io
import re
from pathlib import Path

from PIL import Image, ImageOps

from . import Extraction, Ocr, Section
from .office import HeadingTracker, rows_to_lines

ENCODINGS = ("utf-8-sig", "cp1252", "latin-1")


def decode(data: bytes) -> str:
    for encoding in ENCODINGS:
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def extract_text(path: Path) -> Extraction:
    text = decode(path.read_bytes()).replace("\r\n", "\n")
    suffix = path.suffix.lower()
    if suffix == ".csv":
        return Extraction(kind="text", pages=None, sections=[Section(text="\n".join(_csv_lines(text)))])
    if suffix in (".md", ".markdown"):
        return Extraction(kind="text", pages=None, sections=_markdown_sections(text))
    return Extraction(kind="text", pages=None, sections=[Section(text=text.strip())])


def _csv_lines(text: str) -> list[str]:
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    return rows_to_lines(csv.reader(io.StringIO(text), dialect))


def _markdown_sections(text: str) -> list[Section]:
    tracker = HeadingTracker()
    for line in text.split("\n"):
        match = re.match(r"^(#{1,6})\s+(.*)$", line)
        if match:
            tracker.heading(len(match.group(1)), match.group(2))
        else:
            tracker.add(line)
    return tracker.finish()


def open_image(path: Path) -> Image.Image:
    if path.suffix.lower() in (".heic", ".heif"):
        import pi_heif

        pi_heif.register_heif_opener()
    image = Image.open(path)
    image = ImageOps.exif_transpose(image)
    return image.convert("RGB")


def extract_image(path: Path, ocr: Ocr) -> Extraction:
    return Extraction(kind="image", pages=1, sections=[Section(text=ocr.read(open_image(path)).strip())])
