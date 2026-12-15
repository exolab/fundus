import pytest

from fundus.extract import ExtractionError, detect_kind, extract


@pytest.mark.parametrize(
    "name,kind",
    [
        ("Handbuch.PDF", "pdf"),
        ("brief.docx", "docx"),
        ("liste.xlsx", "xlsx"),
        ("makro.xlsm", "xlsx"),
        ("alt.xls", "xlsx"),
        ("folien.pptx", "pptx"),
        ("notiz.txt", "text"),
        ("readme.md", "text"),
        ("daten.csv", "text"),
        ("foto.JPG", "image"),
        ("scan.tiff", "image"),
        ("iphone.heic", "image"),
        ("alt.ppt", None),
        ("programm.exe", None),
        ("ohne_endung", None),
    ],
)
def test_detect_kind_by_extension(name, kind):
    assert detect_kind(name) == kind


def test_pdf_text_keeps_page_numbers(make_pdf, fake_ocr):
    path = make_pdf(["Reifenwechsel: Radmuttern lösen.", "Ölwechsel alle 15.000 km."])

    result = extract(path, ocr=fake_ocr)

    assert result.kind == "pdf"
    assert result.pages == 2
    assert [s.page for s in result.sections] == [1, 2]
    assert "Radmuttern lösen" in result.sections[0].text
    assert "Ölwechsel" in result.sections[1].text
    assert fake_ocr.calls == 0


def test_pdf_reports_progress_up_to_one(make_pdf, fake_ocr):
    path = make_pdf(["eins", "zwei", "drei", "vier"])
    seen = []

    extract(path, ocr=fake_ocr, progress=seen.append)

    assert seen == sorted(seen)
    assert seen[-1] == pytest.approx(1.0)


def test_scanned_pdf_page_goes_through_ocr(make_scanned_pdf, fake_ocr):
    path = make_scanned_pdf(["Nur ein Bild ohne Textebene"])

    result = extract(path, ocr=fake_ocr)

    assert fake_ocr.calls == 1
    assert result.sections[0].text == "ERKANNTER TEXT"
    assert result.sections[0].page == 1


def test_password_protected_pdf_is_reported(make_pdf, fake_ocr):
    path = make_pdf(["geheim"], user_password="secret")

    with pytest.raises(ExtractionError) as err:
        extract(path, ocr=fake_ocr)

    assert err.value.code == "encrypted"


def test_damaged_file_is_reported_as_unreadable(tmp_path, fake_ocr):
    path = tmp_path / "kaputt.pdf"
    path.write_bytes(b"this is not a pdf at all")

    with pytest.raises(ExtractionError) as err:
        extract(path, ocr=fake_ocr)

    assert err.value.code == "unreadable"


def test_image_goes_through_ocr(make_image, fake_ocr):
    result = extract(make_image(["egal"]), ocr=fake_ocr)

    assert result.kind == "image"
    assert result.sections[0].text == "ERKANNTER TEXT"
    assert result.sections[0].page is None


def test_docx_tracks_heading_path_and_tables(make_docx, fake_ocr):
    path = make_docx(
        [
            ("h1", "Räder"),
            ("p", "Allgemeines zu Rädern."),
            ("h2", "Reifenwechsel"),
            ("p", "Zuerst die Radmuttern lösen."),
            ("table", [["Teil", "Drehmoment"], ["Radmutter", "120 Nm"]]),
            ("h1", "Motor"),
            ("p", "Ölstand prüfen."),
        ]
    )

    result = extract(path, ocr=fake_ocr)

    by_location = {s.location: s.text for s in result.sections}
    assert "Allgemeines zu Rädern." in by_location["Räder"]
    assert "Zuerst die Radmuttern lösen." in by_location["Räder › Reifenwechsel"]
    assert "Radmutter | 120 Nm" in by_location["Räder › Reifenwechsel"]
    assert "Ölstand prüfen." in by_location["Motor"]
    assert all(s.page is None for s in result.sections)


def test_xlsx_rows_carry_their_headers(make_xlsx, fake_ocr):
    path = make_xlsx(
        {
            "Wartung": [["Teil", "Intervall"], ["Ölfilter", "15000 km"], ["Bremsflüssigkeit", "2 Jahre"]],
            "Leer": [],
            "Kontakte": [["Name", "Telefon"], ["Werkstatt Meier", "0123 456"]],
        }
    )

    result = extract(path, ocr=fake_ocr)

    assert result.kind == "xlsx"
    assert result.pages == 3
    wartung = next(s for s in result.sections if s.location == "Wartung")
    assert "Teil: Ölfilter; Intervall: 15000 km" in wartung.text
    assert "Teil: Bremsflüssigkeit; Intervall: 2 Jahre" in wartung.text
    assert not any(s.location == "Leer" for s in result.sections)
    assert any("Werkstatt Meier" in s.text for s in result.sections if s.location == "Kontakte")


def test_pptx_one_section_per_slide_with_notes(make_pptx, fake_ocr):
    path = make_pptx(
        [("Reifen", "Profiltiefe mindestens 1,6 mm", "Winterreifen empfohlen"), ("Öl", "5W-30", "")]
    )

    result = extract(path, ocr=fake_ocr)

    assert result.pages == 2
    assert [s.page for s in result.sections] == [1, 2]
    assert "Profiltiefe mindestens 1,6 mm" in result.sections[0].text
    assert "Winterreifen empfohlen" in result.sections[0].text


def test_text_file_decodes_utf8_and_windows_encoding(tmp_path, fake_ocr):
    utf8 = tmp_path / "a.txt"
    utf8.write_text("Größe und Maß", encoding="utf-8")
    legacy = tmp_path / "b.txt"
    legacy.write_bytes("Größe und Maß".encode("cp1252"))

    assert extract(utf8, ocr=fake_ocr).sections[0].text == "Größe und Maß"
    assert extract(legacy, ocr=fake_ocr).sections[0].text == "Größe und Maß"


def test_markdown_headings_become_locations(tmp_path, fake_ocr):
    path = tmp_path / "notes.md"
    path.write_text("# Auto\nAllgemein.\n## Reifen\nLuftdruck 2,5 bar.\n", encoding="utf-8")

    result = extract(path, ocr=fake_ocr)

    assert {s.location: s.text for s in result.sections}["Auto › Reifen"] == "Luftdruck 2,5 bar."


def test_csv_rows_carry_their_headers(tmp_path, fake_ocr):
    path = tmp_path / "teile.csv"
    path.write_text("Teil;Preis\nWischerblatt;19,90\n", encoding="utf-8")

    result = extract(path, ocr=fake_ocr)

    assert "Teil: Wischerblatt; Preis: 19,90" in result.sections[0].text


def test_file_without_any_text_is_reported_empty(make_pdf, fake_ocr):
    fake_ocr.text = ""
    path = make_pdf([""])

    with pytest.raises(ExtractionError) as err:
        extract(path, ocr=fake_ocr)

    assert err.value.code == "empty"


@pytest.mark.slow
def test_real_ocr_reads_german(make_image):
    from fundus.extract.ocr import RapidOcr

    path = make_image(["Reifenwechsel: Radmuttern lösen", "Anzugsmoment 120 Nm"])

    text = extract(path, ocr=RapidOcr()).sections[0].text

    assert "Radmuttern" in text
    assert "120 Nm" in text
