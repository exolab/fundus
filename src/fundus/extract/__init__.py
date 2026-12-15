"""Turn an uploaded file into plain-text sections that remember where they came from."""

from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from PIL import Image

KINDS_BY_EXTENSION = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".doc": "docx",
    ".odt": "docx",
    ".rtf": "docx",
    ".xlsx": "xlsx",
    ".xlsm": "xlsx",
    ".xls": "xlsx",
    ".ods": "xlsx",
    ".pptx": "pptx",
    ".odp": "pptx",
    ".html": "web",
    ".htm": "web",
    ".xhtml": "web",
    ".epub": "ebook",
    ".eml": "email",
    ".txt": "text",
    ".md": "text",
    ".markdown": "text",
    ".csv": "text",
    ".tsv": "text",
    ".log": "text",
    ".json": "text",
    ".xml": "text",
    ".yaml": "text",
    ".yml": "text",
    ".ini": "text",
    ".png": "image",
    ".jpg": "image",
    ".jpeg": "image",
    ".gif": "image",
    ".tif": "image",
    ".tiff": "image",
    ".bmp": "image",
    ".webp": "image",
    ".heic": "image",
    ".heif": "image",
}

Progress = Callable[[float], None]
ZIP_SIZE_CHECKED = {".docx", ".xlsx", ".xlsm", ".pptx", ".odt", ".ods", ".odp", ".epub"}


class Ocr(Protocol):
    def read(self, image: Image.Image) -> str: ...


class ExtractionError(Exception):
    """code: encrypted | unreadable | empty — shown to the user as a localized message."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code


@dataclass
class Section:
    text: str
    page: int | None = None
    location: str = ""


@dataclass
class Extraction:
    kind: str
    pages: int | None
    sections: list[Section] = field(default_factory=list)


def detect_kind(filename: str | Path) -> str | None:
    return KINDS_BY_EXTENSION.get(Path(filename).suffix.lower())


def _extractor(path: Path, ocr: Ocr, report: Progress):
    from . import legacy, mail, markup, office, opendoc, pdf, plain

    suffix = path.suffix.lower()
    by_suffix = {
        ".doc": lambda: legacy.extract_doc(path),
        ".odt": lambda: opendoc.extract_odt(path),
        ".ods": lambda: opendoc.extract_ods(path),
        ".odp": lambda: opendoc.extract_odp(path),
        ".rtf": lambda: plain.extract_rtf(path),
        ".epub": lambda: markup.extract_epub(path),
        ".eml": lambda: mail.extract_email(path),
    }
    if suffix in by_suffix:
        return by_suffix[suffix]
    by_kind = {
        "pdf": lambda: pdf.extract_pdf(path, ocr, report),
        "image": lambda: plain.extract_image(path, ocr),
        "docx": lambda: office.extract_docx(path),
        "xlsx": lambda: office.extract_spreadsheet(path),
        "pptx": lambda: office.extract_pptx(path),
        "web": lambda: markup.extract_html(path),
        "text": lambda: plain.extract_text(path),
    }
    return by_kind.get(detect_kind(path))


def extract(path: Path, ocr: Ocr, progress: Progress | None = None) -> Extraction:
    report = progress or (lambda _: None)
    run = _extractor(path, ocr, report)
    if run is None:
        raise ExtractionError("unreadable", f"unsupported file type {path.suffix!r}")
    try:
        if path.suffix.lower() in ZIP_SIZE_CHECKED:
            from .ziplimits import check_zip

            check_zip(path)
        result = run()
    except ExtractionError:
        raise
    except Exception as exc:  # parsers raise many different types for damaged files
        raise ExtractionError("unreadable", f"{type(exc).__name__}: {exc}") from exc

    result.sections = [s for s in result.sections if s.text.strip()]
    if not result.sections:
        raise ExtractionError("empty")
    report(1.0)
    return result
