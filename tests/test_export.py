import pypdfium2 as pdfium

from fundus.export import conversation_pdf, unique_path

CONVERSATION = {
    "id": 3,
    "title": "Wie wechsle ich den Reifen?",
    "created_at": "2026-12-15T10:00:00+00:00",
    "updated_at": "2026-12-15T10:05:00+00:00",
    "messages": [
        {"role": "user", "content": "Wie wechsle ich den Reifen?", "sources": None, "usage": None},
        {
            "role": "assistant",
            "content": (
                "So geht es:\n\n1. Radmuttern **lösen** [1].\n2. Wagenheber ansetzen [2].\n\n- Größe beachten"
            ),
            "sources": [
                {
                    "n": 1,
                    "filename": "Golf Handbuch.pdf",
                    "kind": "pdf",
                    "page": 212,
                    "location": "Räder",
                    "text": "Lösen Sie die Radmuttern gegen den Uhrzeigersinn.",
                },
                {
                    "n": 2,
                    "filename": "Golf Handbuch.pdf",
                    "kind": "pdf",
                    "page": 213,
                    "location": "",
                    "text": "Setzen Sie den Wagenheber an der Markierung an.",
                },
                {
                    "n": 3,
                    "filename": "Notiz.txt",
                    "kind": "text",
                    "page": None,
                    "location": "",
                    "text": "Nicht zitiert.",
                },
            ],
            "usage": None,
        },
        {"role": "user", "content": "Und das Öl?", "sources": None, "usage": None},
        {
            "role": "assistant",
            "content": "5W-30 [1].",
            "usage": None,
            "sources": [
                {
                    "n": 1,
                    "filename": "Wartung.xlsx",
                    "kind": "xlsx",
                    "page": None,
                    "location": "Öl",
                    "text": "Öl: 5W-30",
                }
            ],
        },
    ],
}


def pdf_text(path) -> str:
    document = pdfium.PdfDocument(path)
    try:
        return "\n".join(document[i].get_textpage().get_text_range() for i in range(len(document)))
    finally:
        document.close()


def test_whole_conversation_with_cited_sources(tmp_path):
    path = conversation_pdf(CONVERSATION, None, tmp_path, language="de")

    text = pdf_text(path)
    assert path.name == "Wie wechsle ich den Reifen.pdf"
    for expected in (
        "Wie wechsle ich den Reifen?",
        "Frage",
        "Antwort",
        "Radmuttern lösen [1]",
        "Wagenheber ansetzen [2]",
        "Größe beachten",
        "Quellen",
        "Golf Handbuch.pdf · Seite 212 · Räder",
        "Lösen Sie die Radmuttern gegen den Uhrzeigersinn.",
        "Und das Öl?",
        "Wartung.xlsx · Tabelle: Öl",
    ):
        assert expected in text, expected
    assert "Nicht zitiert." not in text  # only sources the answer cites
    assert "**" not in text


def test_single_answer_in_english(tmp_path):
    path = conversation_pdf(CONVERSATION, 3, tmp_path, language="en")

    text = pdf_text(path)
    assert "Question" in text and "Answer" in text and "Sources" in text
    assert "Und das Öl?" in text and "5W-30 [1]." in text
    assert "Wagenheber" not in text
    assert "Wartung.xlsx · Sheet: Öl" in text


def test_files_are_never_overwritten(tmp_path):
    (tmp_path / "Antwort.pdf").write_bytes(b"old")

    assert unique_path(tmp_path, "Antwort").name == "Antwort (2).pdf"
    assert unique_path(tmp_path, 'Böse/Zeichen:*?"<>|').name == "Böse Zeichen.pdf"


def test_numbered_steps_keep_their_full_stop(tmp_path):
    text = pdf_text(conversation_pdf(CONVERSATION, 1, tmp_path, language="de"))

    assert "1. Radmuttern lösen [1]." in text
    assert "2. Wagenheber ansetzen [2]." in text
