from fundus.chunk import chunk_sections, normalize_text
from fundus.extract import Section


def sentences(n: int) -> str:
    return " ".join(f"Satz Nummer {i} erklärt einen Arbeitsschritt am Fahrzeug." for i in range(n))


def test_short_section_is_one_chunk_with_its_origin():
    chunks = chunk_sections([Section(text="Luftdruck 2,5 bar.", page=7, location="Reifen")])

    assert len(chunks) == 1
    assert chunks[0].text == "Luftdruck 2,5 bar."
    assert chunks[0].page == 7
    assert chunks[0].location == "Reifen"


def test_long_section_splits_into_bounded_overlapping_chunks():
    text = sentences(80)

    chunks = chunk_sections([Section(text=text, page=3)], target=600, overlap=120)

    assert len(chunks) > 3
    assert all(len(c.text) <= 600 for c in chunks)
    assert all(c.page == 3 for c in chunks)
    for a, b in zip(chunks, chunks[1:], strict=False):
        last_sentence = a.text.rsplit(". ", 1)[-1]
        assert last_sentence in b.text
    joined = " ".join(c.text for c in chunks)
    for i in (0, 39, 79):
        assert f"Satz Nummer {i} " in joined


def test_sections_are_never_merged_across_pages():
    chunks = chunk_sections([Section(text="Seite eins.", page=1), Section(text="Seite zwei.", page=2)])

    assert [(c.text, c.page) for c in chunks] == [("Seite eins.", 1), ("Seite zwei.", 2)]


def test_lines_without_punctuation_split_at_line_breaks():
    table = "\n".join(f"Teil: Schraube {i}; Drehmoment: {i} Nm" for i in range(100))

    chunks = chunk_sections([Section(text=table, location="Tabelle")], target=500, overlap=0)

    assert all(len(c.text) <= 500 for c in chunks)
    assert all(not c.text.startswith(";") for c in chunks)
    assert "Teil: Schraube 99; Drehmoment: 99 Nm" in chunks[-1].text


def test_overlong_word_run_is_hard_split():
    chunks = chunk_sections([Section(text="wort " * 400)], target=300, overlap=0)

    assert all(len(c.text) <= 300 for c in chunks)


def test_normalize_joins_hyphenated_line_breaks():
    assert normalize_text("Reifen-\nwechsel und Kfz-\nWerkstatt") == "Reifenwechsel und Kfz-Werkstatt"


def test_normalize_collapses_whitespace():
    assert normalize_text("a   b\t c  \n\n\n\nd ") == "a b c\n\nd"


def test_empty_sections_produce_no_chunks():
    assert chunk_sections([Section(text="   \n ")]) == []
