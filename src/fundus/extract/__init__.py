"""Turn an uploaded file into plain-text sections that remember where they came from."""

from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from PIL import Image

KINDS_BY_EXTENSION = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".xlsx": "xlsx",
    ".xlsm": "xlsx",
    ".xls": "xlsx",
    ".pptx": "pptx",
    ".txt": "text",
    ".md": "text",
    ".markdown": "text",
    ".csv": "text",
    ".log": "text",
    ".png": "image",
    ".jpg": "image",
    ".jpeg": "image",
    ".tif": "image",
    ".tiff": "image",
    ".bmp": "image",
    ".webp": "image",
    ".heic": "image",
    ".heif": "image",
}

Progress = Callable[[float], None]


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


def extract(path: Path, ocr: Ocr, progress: Progress | None = None) -> Extraction:
    from . import office, pdf, plain

    report = progress or (lambda _: None)
    kind = detect_kind(path)
    try:
        if kind == "pdf":
            result = pdf.extract_pdf(path, ocr, report)
        elif kind == "image":
            result = plain.extract_image(path, ocr)
        elif kind == "docx":
            result = office.extract_docx(path)
        elif kind == "xlsx":
            result = office.extract_spreadsheet(path)
        elif kind == "pptx":
            result = office.extract_pptx(path)
        elif kind == "text":
            result = plain.extract_text(path)
        else:
            raise ExtractionError("unreadable", f"unsupported file type {path.suffix!r}")
    except ExtractionError:
        raise
    except Exception as exc:  # parsers raise many different types for damaged files
        raise ExtractionError("unreadable", f"{type(exc).__name__}: {exc}") from exc

    result.sections = [s for s in result.sections if s.text.strip()]
    if not result.sections:
        raise ExtractionError("empty")
    report(1.0)
    return result
