"""OpenDocument text, spreadsheet and presentation files (LibreOffice, OpenOffice, Pages export)."""

import zipfile
from pathlib import Path

from lxml import etree

from . import Extraction, Section
from .office import HeadingTracker, rows_to_lines
from .ziplimits import read_part

NS = {
    "office": "urn:oasis:names:tc:opendocument:xmlns:office:1.0",
    "text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0",
    "table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0",
    "draw": "urn:oasis:names:tc:opendocument:xmlns:drawing:1.0",
}
MAX_REPEAT = 50  # empty filler rows/columns are stored as huge repeat counts
MAX_SPACES = 100  # <text:s text:c="…"> — a crafted file could ask for millions


def _q(prefix: str, name: str) -> str:
    return f"{{{NS[prefix]}}}{name}"


def _content(path: Path):
    with zipfile.ZipFile(path) as zf:
        parser = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False)
        return etree.fromstring(read_part(zf, "content.xml"), parser)


def _text(element) -> str:
    """Text of a paragraph, honouring <text:s>, <text:tab> and <text:line-break>."""
    parts = [element.text or ""]
    for child in element:
        if child.tag == _q("text", "s"):
            parts.append(" " * min(MAX_SPACES, max(0, int(child.get(_q("text", "c"), "1") or 1))))
        elif child.tag == _q("text", "tab"):
            parts.append("\t")
        elif child.tag == _q("text", "line-break"):
            parts.append("\n")
        else:
            parts.append(_text(child))
        parts.append(child.tail or "")
    return "".join(parts)


def _cells(row) -> list[str]:
    values = []
    for cell in row:
        if cell.tag not in (_q("table", "table-cell"), _q("table", "covered-table-cell")):
            continue
        repeat = min(int(cell.get(_q("table", "number-columns-repeated"), "1")), MAX_REPEAT)
        value = "\n".join(_text(p) for p in cell.iter(_q("text", "p"))).strip()
        values.extend([value] * repeat)
    while values and not values[-1]:
        values.pop()
    return values


def _rows(table):
    for row in table.iter(_q("table", "table-row")):
        repeat = min(int(row.get(_q("table", "number-rows-repeated"), "1")), MAX_REPEAT)
        cells = _cells(row)
        for _ in range(repeat if any(cells) else 1):
            yield cells


def extract_odt(path: Path) -> Extraction:
    body = _content(path).find("office:body/office:text", NS)
    tracker = HeadingTracker()

    def walk(element):
        for child in element:
            if child.tag == _q("text", "h"):
                tracker.heading(int(child.get(_q("text", "outline-level"), "1")), _text(child))
            elif child.tag == _q("text", "p"):
                tracker.add(_text(child))
            elif child.tag == _q("table", "table"):
                for cells in _rows(child):
                    tracker.add(" | ".join(c for c in cells if c))
            else:
                walk(child)  # lists, sections, frames

    if body is not None:
        walk(body)
    return Extraction(kind="docx", pages=None, sections=tracker.finish())


def extract_ods(path: Path) -> Extraction:
    tables = _content(path).findall("office:body/office:spreadsheet/table:table", NS)
    sections = []
    for table in tables:
        lines = rows_to_lines(_rows(table))
        if lines:
            sections.append(Section(text="\n".join(lines), location=table.get(_q("table", "name"), "")))
    return Extraction(kind="xlsx", pages=len(tables), sections=sections)


def extract_odp(path: Path) -> Extraction:
    pages = _content(path).findall("office:body/office:presentation/draw:page", NS)
    sections = []
    for number, page in enumerate(pages, start=1):
        lines = [_text(p).strip() for p in page.iter(_q("text", "p"))]
        sections.append(Section(text="\n".join(line for line in lines if line), page=number))
    return Extraction(kind="pptx", pages=len(pages), sections=sections)
