"""Web pages (.html) and e-books (.epub)."""

import posixpath
import zipfile
from pathlib import Path

from lxml import etree
from lxml import html as lxml_html

from . import Extraction, Section
from .office import HeadingTracker
from .plain import decode
from .ziplimits import read_part

HEADINGS = {f"h{i}": i for i in range(1, 7)}
BLOCKS = {
    "p", "li", "dt", "dd", "pre", "blockquote", "td", "th", "caption", "figcaption",
    "address", "div", "section", "article", "main", "aside", "header", "footer", "body",
}  # fmt: skip
SKIP = {"script", "style", "noscript", "template", "head", "svg", "nav"}


def _clean(text: str) -> str:
    return " ".join(text.replace("\xa0", " ").split())


def html_sections(document, tracker: HeadingTracker | None = None) -> list[Section]:
    tracker = tracker or HeadingTracker()
    body = document.find(".//body")
    root = body if body is not None else document
    for element in list(root.iter()):
        if not isinstance(element.tag, str):
            continue  # comments, processing instructions
        if element.tag in SKIP:
            element.drop_tree()
    for element in root.iter():
        if not isinstance(element.tag, str):
            continue
        if element.tag in HEADINGS:
            tracker.heading(HEADINGS[element.tag], _clean(element.text_content()))
        elif element.tag in BLOCKS and not any(
            isinstance(d.tag, str) and (d.tag in BLOCKS or d.tag in HEADINGS)
            for d in element.iterdescendants()
        ):
            tracker.add(_clean(element.text_content()))
    return tracker.finish()


_UTF8 = lxml_html.HTMLParser(encoding="utf-8")


def _parse(data: bytes):
    """Parse HTML bytes; without a declared charset lxml would assume Latin-1, so decode ourselves."""
    data = data or b"<html></html>"
    if b"charset" in data[:4096].lower():
        try:
            return lxml_html.document_fromstring(data)
        except (etree.ParserError, ValueError):
            pass
    return lxml_html.document_fromstring(decode(data).encode("utf-8"), parser=_UTF8)


def extract_html(path: Path) -> Extraction:
    return Extraction(kind="web", pages=None, sections=html_sections(_parse(path.read_bytes())))


def _spine(zf: zipfile.ZipFile) -> list[str]:
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    container = etree.fromstring(read_part(zf, "META-INF/container.xml"), parser)
    opf_path = container.find(".//{*}rootfile").get("full-path")
    opf = etree.fromstring(read_part(zf, opf_path), parser)
    base = posixpath.dirname(opf_path)
    manifest = {item.get("id"): item.get("href") for item in opf.iterfind(".//{*}manifest/{*}item")}
    order = [manifest.get(ref.get("idref")) for ref in opf.iterfind(".//{*}spine/{*}itemref")]
    return [posixpath.normpath(posixpath.join(base, href)) for href in order if href]


def extract_epub(path: Path) -> Extraction:
    sections: list[Section] = []
    with zipfile.ZipFile(path) as zf:
        try:
            chapters = _spine(zf)
        except (KeyError, AttributeError, etree.XMLSyntaxError):
            chapters = sorted(n for n in zf.namelist() if n.lower().endswith((".xhtml", ".html", ".htm")))
        names = set(zf.namelist())
        for chapter in chapters:
            if chapter in names:
                sections.extend(html_sections(_parse(read_part(zf, chapter))))
    return Extraction(kind="ebook", pages=len(sections) or None, sections=sections)
