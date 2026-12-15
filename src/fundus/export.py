"""Save a conversation, or one answer, as a PDF with the cited passages."""

import re
from datetime import datetime
from pathlib import Path
from xml.sax.saxutils import escape

LABELS = {
    "de": {
        "question": "Frage",
        "answer": "Antwort",
        "sources": "Quellen",
        "page": "Seite",
        "slide": "Folie",
        "sheet": "Tabelle",
        "made": "Erstellt mit Fundus",
    },
    "en": {
        "question": "Question",
        "answer": "Answer",
        "sources": "Sources",
        "page": "Page",
        "slide": "Slide",
        "sheet": "Sheet",
        "made": "Made with Fundus",
    },
}
FONT_CANDIDATES = [
    ("/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
    ("C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/arialbd.ttf"),
    (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ),
]
_CITATION = re.compile(r"\[(\d+(?:\s*,\s*\d+)*)\]")
_UNSAFE = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')


def unique_path(directory: Path, stem: str) -> Path:
    stem = " ".join(_UNSAFE.sub(" ", stem).split()).strip(" .")[:80] or "Fundus"
    candidate, n = directory / f"{stem}.pdf", 2
    while candidate.exists():
        candidate, n = directory / f"{stem} ({n}).pdf", n + 1
    return candidate


def _fonts() -> tuple[str, str]:
    from reportlab.lib.fonts import addMapping
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    if "FundusSans" in pdfmetrics.getRegisteredFontNames():
        return "FundusSans", "FundusSans-Bold"
    for regular, bold in FONT_CANDIDATES:
        if Path(regular).exists() and Path(bold).exists():
            pdfmetrics.registerFont(TTFont("FundusSans", regular))
            pdfmetrics.registerFont(TTFont("FundusSans-Bold", bold))
            addMapping("FundusSans", 0, 0, "FundusSans")
            addMapping("FundusSans", 1, 0, "FundusSans-Bold")
            return "FundusSans", "FundusSans-Bold"
    return "Helvetica", "Helvetica-Bold"


def source_label(source: dict, labels: dict) -> str:
    parts = [source.get("filename", "")]
    kind, page, location = source.get("kind"), source.get("page"), source.get("location") or ""
    if kind == "xlsx" and location:
        parts.append(f"{labels['sheet']}: {location}")
        location = ""
    elif page is not None:
        parts.append(f"{labels['slide'] if kind == 'pptx' else labels['page']} {page}")
    if location:
        parts.append(location)
    return " · ".join(p for p in parts if p)


def cited_numbers(answer: str) -> set[int]:
    return {int(n) for group in _CITATION.findall(answer) for n in re.split(r"\s*,\s*", group)}


def _inline(text: str) -> str:
    return re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", escape(text))


def _answer_flowables(answer: str, styles) -> list:
    from reportlab.platypus import ListFlowable, ListItem, Paragraph

    flowables, items, list_type = [], [], None

    def flush():
        nonlocal items, list_type
        if items:
            flowables.append(
                ListFlowable(
                    [ListItem(Paragraph(_inline(i), styles["body"])) for i in items],
                    bulletType="1" if list_type == "numbered" else "bullet",
                    start="1" if list_type == "numbered" else "•",
                    bulletFormat="%s." if list_type == "numbered" else None,
                    leftIndent=16,
                    bulletFontName=styles["body"].fontName,
                    bulletFontSize=styles["body"].fontSize,
                )
            )
        items, list_type = [], None

    paragraph: list[str] = []
    for line in answer.splitlines() + [""]:
        stripped = line.strip().lstrip("#").strip() if line.lstrip().startswith("#") else line.strip()
        numbered = re.match(r"^\d+[.)]\s+(.*)", stripped)
        bullet = re.match(r"^[-*•]\s+(.*)", stripped)
        if numbered or bullet:
            if paragraph:
                flowables.append(Paragraph(_inline(" ".join(paragraph)), styles["body"]))
                paragraph = []
            kind = "numbered" if numbered else "bullet"
            if list_type not in (None, kind):
                flush()
            list_type = kind
            items.append((numbered or bullet).group(1))
        elif stripped:
            flush()
            paragraph.append(stripped)
        else:
            flush()
            if paragraph:
                flowables.append(Paragraph(_inline(" ".join(paragraph)), styles["body"]))
                paragraph = []
    return flowables


def conversation_pdf(
    conversation: dict, message_index: int | None, directory: Path, language: str = "de"
) -> Path:
    from reportlab.lib.colors import HexColor
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer

    labels = LABELS.get(language, LABELS["de"])
    regular, bold = _fonts()
    ink, soft = HexColor("#1f2937"), HexColor("#6b7280")
    styles = {
        "title": ParagraphStyle("title", fontName=bold, fontSize=18, leading=23, textColor=ink, spaceAfter=2),
        "meta": ParagraphStyle(
            "meta", fontName=regular, fontSize=9, leading=12, textColor=soft, spaceAfter=10
        ),
        "heading": ParagraphStyle(
            "heading", fontName=bold, fontSize=11.5, leading=15, textColor=ink, spaceBefore=10, spaceAfter=3
        ),
        "body": ParagraphStyle(
            "body", fontName=regular, fontSize=10.5, leading=15, textColor=ink, spaceAfter=4
        ),
        "source": ParagraphStyle(
            "source", fontName=bold, fontSize=9, leading=12, textColor=ink, spaceBefore=4
        ),
        "quote": ParagraphStyle(
            "quote", fontName=regular, fontSize=9, leading=12, textColor=soft, leftIndent=10, spaceAfter=3
        ),
    }

    messages = conversation["messages"]
    if message_index is None:
        selected = messages
    else:
        start = (
            message_index - 1
            if message_index > 0 and messages[message_index - 1]["role"] == "user"
            else message_index
        )
        selected = messages[start : message_index + 1]

    date = datetime.fromisoformat(conversation.get("updated_at") or datetime.now().isoformat())
    story = [
        Paragraph(escape(conversation["title"]), styles["title"]),
        Paragraph(f"{labels['made']} · {date:%d.%m.%Y}", styles["meta"]),
    ]
    for message in selected:
        if message["role"] == "user":
            story += [
                Paragraph(labels["question"], styles["heading"]),
                Paragraph(_inline(message["content"]), styles["body"]),
            ]
            continue
        story.append(Paragraph(labels["answer"], styles["heading"]))
        story += _answer_flowables(message["content"], styles)
        cited = cited_numbers(message["content"])
        sources = [s for s in message.get("sources") or [] if s.get("n") in cited]
        if sources:
            story.append(Paragraph(labels["sources"], styles["heading"]))
            for source in sorted(sources, key=lambda s: s["n"]):
                quote = " ".join((source.get("text") or "").split())
                quote = quote if len(quote) <= 700 else quote[:700].rsplit(" ", 1)[0] + " …"
                story.append(
                    KeepTogether(
                        [
                            Paragraph(
                                f"[{source['n']}] {escape(source_label(source, labels))}", styles["source"]
                            ),
                            Paragraph(escape(quote), styles["quote"]),
                        ]
                    )
                )
        story.append(Spacer(1, 6))

    directory.mkdir(parents=True, exist_ok=True)
    path = unique_path(directory, conversation["title"])
    SimpleDocTemplate(
        str(path),
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title=conversation["title"],
        author="Fundus",
    ).build(story)
    return path
