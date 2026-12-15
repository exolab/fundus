"""Extraction of the less common formats: legacy Word, OpenDocument, RTF, HTML, EPUB, email."""

import zipfile
from email.message import EmailMessage
from pathlib import Path

import pytest

from fundus.extract import detect_kind, extract

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.mark.parametrize(
    "name,kind",
    [
        ("alt.doc", "docx"),
        ("brief.odt", "docx"),
        ("brief.rtf", "docx"),
        ("liste.ods", "xlsx"),
        ("folien.odp", "pptx"),
        ("seite.html", "web"),
        ("seite.htm", "web"),
        ("buch.epub", "ebook"),
        ("mail.eml", "email"),
        ("daten.json", "text"),
        ("daten.xml", "text"),
        ("conf.yaml", "text"),
        ("conf.yml", "text"),
        ("tabelle.tsv", "text"),
        ("animation.gif", "image"),
    ],
)
def test_new_extensions_map_to_kinds(name, kind):
    assert detect_kind(name) == kind


def test_legacy_word_doc(fake_ocr):
    result = extract(FIXTURES / "reifen.doc", ocr=fake_ocr)

    text = "\n".join(s.text for s in result.sections)
    assert result.kind == "docx"
    assert "Radmuttern über Kreuz lösen" in text
    assert "Größe 205/55 R16" in text


def odf(tmp_path, name, body: str, mimetype: str) -> Path:
    path = tmp_path / name
    content = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
        'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
        'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
        'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0">'
        f"<office:body>{body}</office:body></office:document-content>"
    )
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("mimetype", mimetype)
        zf.writestr("content.xml", content)
    return path


def test_opendocument_text_keeps_heading_path(tmp_path, fake_ocr):
    path = odf(
        tmp_path,
        "brief.odt",
        "<office:text>"
        '<text:h text:outline-level="1">Räder</text:h><text:p>Allgemein.</text:p>'
        '<text:h text:outline-level="2">Reifenwechsel</text:h>'
        "<text:p>Radmuttern <text:span>lösen</text:span>.</text:p>"
        "<table:table><table:table-row><table:table-cell><text:p>Radmutter</text:p></table:table-cell>"
        "<table:table-cell><text:p>120 Nm</text:p></table:table-cell></table:table-row></table:table>"
        "</office:text>",
        "application/vnd.oasis.opendocument.text",
    )

    sections = {s.location: s.text for s in extract(path, ocr=fake_ocr).sections}

    assert sections["Räder"] == "Allgemein."
    assert "Radmuttern lösen." in sections["Räder › Reifenwechsel"]
    assert "Radmutter | 120 Nm" in sections["Räder › Reifenwechsel"]


def test_opendocument_spreadsheet_rows_carry_headers(tmp_path, fake_ocr):
    def row(*cells):
        inner = "".join(f"<table:table-cell><text:p>{c}</text:p></table:table-cell>" for c in cells)
        return f"<table:table-row>{inner}</table:table-row>"

    path = odf(
        tmp_path,
        "kosten.ods",
        '<office:spreadsheet><table:table table:name="Kosten">'
        + row("Posten", "Betrag")
        + row("Inspektion", "389,50")
        + "</table:table></office:spreadsheet>",
        "application/vnd.oasis.opendocument.spreadsheet",
    )

    result = extract(path, ocr=fake_ocr)

    assert result.pages == 1
    assert result.sections[0].location == "Kosten"
    assert "Posten: Inspektion; Betrag: 389,50" in result.sections[0].text


def slide(text: str) -> str:
    frame = f"<draw:frame><draw:text-box><text:p>{text}</text:p></draw:text-box></draw:frame>"
    return f"<draw:page>{frame}</draw:page>"


def test_opendocument_presentation_one_section_per_slide(tmp_path, fake_ocr):
    path = odf(
        tmp_path,
        "folien.odp",
        "<office:presentation>" + slide("Reifen prüfen") + slide("Öl wechseln") + "</office:presentation>",
        "application/vnd.oasis.opendocument.presentation",
    )

    result = extract(path, ocr=fake_ocr)

    assert [(s.page, s.text) for s in result.sections] == [(1, "Reifen prüfen"), (2, "Öl wechseln")]


def test_rtf_text_with_umlauts(tmp_path, fake_ocr):
    path = tmp_path / "brief.rtf"
    path.write_text(
        r"{\rtf1\ansi\ansicpg1252 Hallo {\b Werkstatt}\par Gr\'f6\'dfe 205/55\par}", encoding="ascii"
    )

    text = extract(path, ocr=fake_ocr).sections[0].text

    assert "Hallo Werkstatt" in text
    assert "Größe 205/55" in text


def test_html_drops_scripts_and_uses_headings(tmp_path, fake_ocr):
    path = tmp_path / "seite.html"
    path.write_text(
        "<html><head><title>Hilfe</title><style>p{}</style><script>alert(1)</script></head><body>"
        "<h1>Reifen</h1><p>Luftdruck 2,5&nbsp;bar.</p><h2>Wechsel</h2><ul><li>Muttern lösen</li></ul>"
        "</body></html>",
        encoding="utf-8",
    )

    result = extract(path, ocr=fake_ocr)

    sections = {s.location: s.text for s in result.sections}
    assert result.kind == "web"
    assert sections["Reifen"] == "Luftdruck 2,5 bar."
    assert "Muttern lösen" in sections["Reifen › Wechsel"]
    assert all("alert" not in s.text for s in result.sections)


def test_epub_chapters_in_reading_order(tmp_path, fake_ocr):
    path = tmp_path / "buch.epub"
    chapter = '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>{t}</h1><p>{p}</p></body></html>'
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip")
        zf.writestr(
            "META-INF/container.xml",
            '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
            '<rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
        )
        zf.writestr(
            "OEBPS/content.opf",
            '<package xmlns="http://www.idpf.org/2007/opf"><manifest>'
            '<item id="b" href="b.xhtml" media-type="application/xhtml+xml"/>'
            '<item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>'
            '</manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
        )
        zf.writestr("OEBPS/a.xhtml", chapter.format(t="Kapitel 1", p="Erster Teil."))
        zf.writestr("OEBPS/b.xhtml", chapter.format(t="Kapitel 2", p="Zweiter Teil."))

    result = extract(path, ocr=fake_ocr)

    assert result.kind == "ebook"
    assert [(s.location, s.text) for s in result.sections] == [
        ("Kapitel 1", "Erster Teil."),
        ("Kapitel 2", "Zweiter Teil."),
    ]


def make_email(tmp_path, with_attachment=True) -> Path:
    msg = EmailMessage()
    msg["Subject"] = "Termin Inspektion"
    msg["From"] = "Werkstatt Meier <info@werkstatt.example>"
    msg["To"] = "kunde@example.com"
    msg["Date"] = "Mon, 02 Mar 2026 10:00:00 +0100"
    msg.set_content("Guten Tag,\nIhr Termin ist am 12. März um 9 Uhr.\n")
    msg.add_alternative("<p>Guten Tag,<br>Ihr Termin ist am 12. März um 9 Uhr.</p>", subtype="html")
    if with_attachment:
        msg.add_attachment(b"Rechnung 389,50 EUR", maintype="text", subtype="plain", filename="Rechnung.txt")
    path = tmp_path / "Termin.eml"
    path.write_bytes(bytes(msg))
    return path


def test_email_headers_and_plain_body(tmp_path, fake_ocr):
    result = extract(make_email(tmp_path), ocr=fake_ocr)

    text = result.sections[0].text
    assert result.kind == "email"
    assert "Betreff: Termin Inspektion" in text
    assert "Von: Werkstatt Meier <info@werkstatt.example>" in text
    assert "Ihr Termin ist am 12. März um 9 Uhr." in text
    assert text.count("12. März") == 1  # html alternative not duplicated
    assert "Rechnung 389,50" not in text  # attachments become their own documents


def test_tsv_rows_carry_headers(tmp_path, fake_ocr):
    path = tmp_path / "teile.tsv"
    path.write_text("Teil\tPreis\nWischer\t19,90\n", encoding="utf-8")

    assert "Teil: Wischer; Preis: 19,90" in extract(path, ocr=fake_ocr).sections[0].text


def test_gif_goes_through_ocr(tmp_path, fake_ocr):
    from conftest import render_text_image

    path = tmp_path / "schild.gif"
    render_text_image(["egal"]).save(path)

    assert extract(path, ocr=fake_ocr).sections[0].text == "ERKANNTER TEXT"


def test_html_with_declared_latin1_charset(tmp_path, fake_ocr):
    path = tmp_path / "alt.html"
    path.write_bytes(
        '<html><head><meta charset="iso-8859-1"></head><body><p>Größe</p></body></html>'.encode("latin-1")
    )

    assert extract(path, ocr=fake_ocr).sections[0].text == "Größe"
