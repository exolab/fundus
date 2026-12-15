import re
from pathlib import Path

from . import Extraction, Section

PATH_SEPARATOR = " › "


class HeadingTracker:
    """Collects text under the current heading path; each heading starts a new section."""

    def __init__(self):
        self.path: list[str] = []
        self.lines: list[str] = []
        self.sections: list[Section] = []

    def heading(self, level: int, title: str):
        self.flush()
        self.path = self.path[: level - 1] + [title.strip()]

    def add(self, line: str):
        if line.strip():
            self.lines.append(line.strip())

    def flush(self):
        if self.lines:
            self.sections.append(Section(text="\n".join(self.lines), location=PATH_SEPARATOR.join(self.path)))
        self.lines = []

    def finish(self) -> list[Section]:
        self.flush()
        return self.sections


def _heading_level(paragraph) -> int | None:
    name = (paragraph.style.name or "").lower() if paragraph.style is not None else ""
    if name == "title":
        return 1
    match = re.match(r"(heading|überschrift)\s*(\d)", name)
    return int(match.group(2)) if match else None


def extract_docx(path: Path) -> Extraction:
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    document = docx.Document(str(path))
    tracker = HeadingTracker()
    for block in document.iter_inner_content():
        if isinstance(block, Paragraph):
            level = _heading_level(block)
            if level is not None and block.text.strip():
                tracker.heading(level, block.text)
            else:
                tracker.add(block.text)
        elif isinstance(block, Table):
            for row in block.rows:
                cells = _unique_cells(cell.text.strip() for cell in row.cells)
                tracker.add(" | ".join(cells))
    return Extraction(kind="docx", pages=None, sections=tracker.finish())


def _unique_cells(cells) -> list[str]:
    # Merged cells repeat their text once per spanned column.
    out: list[str] = []
    for cell in cells:
        if not out or cell != out[-1]:
            out.append(cell)
    return out


def rows_to_lines(rows) -> list[str]:
    """First non-empty row is the header; every later row becomes 'Header: value; ...'."""
    header: list[str] | None = None
    lines = []
    for row in rows:
        values = ["" if v is None else _format_cell(v) for v in row]
        if not any(values):
            continue
        if header is None:
            header = values
            continue
        pairs = []
        for i, value in enumerate(values):
            if not value:
                continue
            name = header[i] if i < len(header) and header[i] else f"Spalte {i + 1}"
            pairs.append(f"{name}: {value}")
        lines.append("; ".join(pairs))
    if header is not None and not lines:
        lines.append("; ".join(h for h in header if h))
    return lines


def _format_cell(value) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if hasattr(value, "strftime"):
        return value.strftime("%Y-%m-%d") if not getattr(value, "hour", 0) else value.isoformat(sep=" ")
    return str(value).strip()


def extract_spreadsheet(path: Path) -> Extraction:
    if path.suffix.lower() == ".xls":
        import xlrd

        book = xlrd.open_workbook(str(path))
        sheets = [(s.name, (s.row_values(r) for r in range(s.nrows))) for s in book.sheets()]
    else:
        import openpyxl

        book = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
        sheets = [(ws.title, ws.iter_rows(values_only=True)) for ws in book.worksheets]

    sections = []
    for title, rows in sheets:
        lines = rows_to_lines(rows)
        if lines:
            sections.append(Section(text="\n".join(lines), location=title))
    return Extraction(kind="xlsx", pages=len(sheets), sections=sections)


def _shape_texts(shapes):
    for shape in shapes:
        if shape.shape_type is not None and shape.shape_type == 6:  # group
            yield from _shape_texts(shape.shapes)
        elif getattr(shape, "has_text_frame", False) and shape.has_text_frame:
            yield shape.text_frame.text
        elif getattr(shape, "has_table", False) and shape.has_table:
            for row in shape.table.rows:
                yield " | ".join(_unique_cells(cell.text.strip() for cell in row.cells))


def extract_pptx(path: Path) -> Extraction:
    from pptx import Presentation

    presentation = Presentation(str(path))
    sections = []
    for number, slide in enumerate(presentation.slides, start=1):
        parts = [t.strip() for t in _shape_texts(slide.shapes) if t.strip()]
        if slide.has_notes_slide:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                parts.append(notes)
        sections.append(Section(text="\n".join(parts), page=number))
    return Extraction(kind="pptx", pages=len(presentation.slides), sections=sections)
