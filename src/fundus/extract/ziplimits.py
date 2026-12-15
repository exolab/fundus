"""Size limits for zip-based formats (OOXML, OpenDocument, EPUB), checked before anything is decompressed."""

import zipfile
from pathlib import Path

from . import ExtractionError

MAX_PART_BYTES = 200 * 1024**2  # one unpacked part, e.g. word/document.xml or content.xml
MAX_TOTAL_BYTES = 1024**3  # all parts together
ZIP_FORMATS = {".docx", ".xlsx", ".xlsm", ".pptx", ".odt", ".ods", ".odp", ".epub"}


def check_zip(path: Path):
    try:
        with zipfile.ZipFile(path) as zf:
            infos = zf.infolist()
    except zipfile.BadZipFile as exc:
        raise ExtractionError("unreadable", str(exc)) from exc
    biggest = max((i.file_size for i in infos), default=0)
    total = sum(i.file_size for i in infos)
    if biggest > MAX_PART_BYTES or total > MAX_TOTAL_BYTES:
        raise ExtractionError("unreadable", f"too large when unpacked ({total} bytes)")


def read_part(zf: zipfile.ZipFile, name: str) -> bytes:
    if zf.getinfo(name).file_size > MAX_PART_BYTES:
        raise ExtractionError("unreadable", f"{name} too large when unpacked")
    return zf.read(name)
