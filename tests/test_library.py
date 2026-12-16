import pytest

from fundus.chunk import Chunk
from fundus.library import Library, make_snippet, query_terms


def add_ready(library, embedder, filename, chunks):
    doc = library.add_document(filename, "pdf", sha256=filename, size=10, stored_name=filename)
    texts = [c.text for c in chunks]
    library.replace_chunks(doc.id, chunks, embedder.embed_passages(texts))
    library.set_status(doc.id, "ready", progress=1.0, pages=len(chunks))
    return library.get_document(doc.id)


def test_new_document_is_queued(library):
    doc = library.add_document("Handbuch.pdf", "pdf", sha256="abc", size=1234, stored_name="abc.pdf")

    assert doc.status == "queued"
    assert doc.progress == 0
    assert doc.chunks == 0
    assert library.find_by_sha("abc").id == doc.id
    assert library.next_queued().id == doc.id


def test_documents_are_listed_newest_first(library):
    a = library.add_document("a.pdf", "pdf", sha256="a", size=1, stored_name="a.pdf")
    b = library.add_document("b.pdf", "pdf", sha256="b", size=1, stored_name="b.pdf")

    assert [d.id for d in library.list_documents()] == [b.id, a.id]


def test_status_updates_and_error_codes(library):
    doc = library.add_document("x.pdf", "pdf", sha256="x", size=1, stored_name="x.pdf")

    library.set_status(doc.id, "processing", progress=0.5)
    assert library.get_document(doc.id).progress == 0.5
    assert library.next_queued() is None

    library.set_status(doc.id, "error", error="encrypted")
    assert library.get_document(doc.id).error == "encrypted"


def test_interrupted_processing_is_requeued(library):
    doc = library.add_document("x.pdf", "pdf", sha256="x", size=1, stored_name="x.pdf")
    library.set_status(doc.id, "processing", progress=0.7)

    assert library.requeue_interrupted() == 1

    again = library.get_document(doc.id)
    assert (again.status, again.progress) == ("queued", 0)


def test_search_finds_chunks_by_keyword_and_meaning(library, embedder):
    add_ready(
        library,
        embedder,
        "Golf.pdf",
        [
            Chunk("Zum Reifenwechsel lösen Sie die Radmuttern.", page=212, location=""),
            Chunk("Der Ölwechsel ist alle 15.000 km fällig.", page=300, location=""),
        ],
    )
    add_ready(library, embedder, "Garten.pdf", [Chunk("Rasen im Frühjahr vertikutieren.", page=1)])

    hits = library.search("Radmuttern lösen", embedder.embed_query("Radmuttern lösen"), limit=5)

    assert hits[0].filename == "Golf.pdf"
    assert hits[0].page == 212
    assert "Radmuttern" in hits[0].snippet
    assert hits[0].kind == "pdf"
    assert hits[0].score > hits[-1].score or len(hits) == 1


def test_keyword_search_matches_inside_compound_words(library, embedder):
    add_ready(library, embedder, "Golf.pdf", [Chunk("Hinweise zum Reifenwechsel im Winter.", page=5)])

    hits = library.search("wechsel", embedder.embed_query("völlig anderes"), limit=5)

    assert hits and hits[0].page == 5


def test_search_with_only_short_words_still_uses_vectors(library, embedder):
    add_ready(library, embedder, "a.pdf", [Chunk("Öl ist da", page=1)])

    assert library.search("Öl", embedder.embed_query("Öl"), limit=5)[0].page == 1


def test_search_ignores_fts_syntax_in_queries(library, embedder):
    add_ready(library, embedder, "a.pdf", [Chunk("Druck 2,5 bar", page=1)])

    hits = library.search('"Druck" AND (bar OR NEAR*', embedder.embed_query("Druck"), limit=5)

    assert hits[0].page == 1


def test_empty_library_returns_no_hits(library, embedder):
    assert library.search("Reifen", embedder.embed_query("Reifen"), limit=5) == []


def test_delete_removes_document_and_its_chunks(library, embedder):
    doc = add_ready(library, embedder, "Golf.pdf", [Chunk("Radmuttern lösen", page=1)])

    removed = library.delete_document(doc.id)

    assert removed.stored_name == "Golf.pdf"
    assert library.get_document(doc.id) is None
    assert library.search("Radmuttern", embedder.embed_query("Radmuttern"), limit=5) == []
    assert library.stats()["chunks"] == 0


def test_replace_chunks_overwrites_previous_ones(library, embedder):
    doc = add_ready(library, embedder, "a.pdf", [Chunk("alt", page=1)])

    library.replace_chunks(
        doc.id,
        [Chunk("neu eins", page=1), Chunk("neu zwei", page=2)],
        embedder.embed_passages(["neu eins", "neu zwei"]),
    )

    assert library.get_document(doc.id).chunks == 2
    assert library.search("alt", embedder.embed_query("alt"), limit=5)[0].text != "alt"


def test_stats_reports_busy_while_work_is_pending(library, embedder):
    assert library.stats() == {"documents": 0, "chunks": 0, "busy": False, "trash": 0}

    library.add_document("a.pdf", "pdf", sha256="a", size=1, stored_name="a.pdf")

    assert library.stats()["busy"] is True


def test_changing_the_embedding_model_requeues_documents(tmp_path, embedder):
    lib = Library(tmp_path / "f.db", embedder_name="old-model", dim=embedder.dim)
    doc = add_ready(lib, embedder, "a.pdf", [Chunk("Radmuttern", page=1)])
    lib.close()

    lib = Library(tmp_path / "f.db", embedder_name="new-model", dim=32)

    again = lib.get_document(doc.id)
    assert (again.status, again.chunks) == ("queued", 0)
    lib.close()


def test_settings_roundtrip(library):
    assert library.get_setting("provider") is None
    library.set_setting("provider", "anthropic")
    assert library.get_setting("provider") == "anthropic"


def test_query_terms_drop_stopwords_and_short_words():
    assert query_terms("Wie wechsle ich den Reifen am Golf?") == ["wechsle", "reifen", "golf"]
    assert query_terms("How do I change the tires") == ["change", "tires"]


@pytest.mark.parametrize(
    "text,expected_start",
    [
        ("Radmuttern lösen. " + "x " * 300, "Radmuttern"),
        ("x " * 300 + "Radmuttern lösen. " + "y " * 300, "…"),
    ],
)
def test_snippet_centers_on_query_terms(text, expected_start):
    snippet = make_snippet(text, ["radmuttern"], width=120)

    assert "Radmuttern" in snippet
    assert snippet.startswith(expected_start)
    assert len(snippet) <= 130


def test_snippet_without_match_is_start_of_text():
    assert make_snippet("Erster Satz. Zweiter Satz.", ["nichts"], width=300) == "Erster Satz. Zweiter Satz."


def test_snippet_matches_ignoring_umlaut_case():
    assert "ÖLWECHSEL" in make_snippet("x " * 200 + "ÖLWECHSEL jetzt", ["ölwechsel"], width=60)


def test_inflected_question_words_match_compound_words(library, embedder):
    add_ready(
        library,
        embedder,
        "Scan.pdf",
        [Chunk("Reifendruck vorne: 2,5 bar. Reifendruck hinten: 2,3 bar.", page=1)],
    )
    add_ready(
        library, embedder, "Golf.pdf", [Chunk("Reifenwechsel: Radmuttern lösen, Rad abnehmen.", page=2)]
    )

    hits = library.search("Wie wechsle ich einen Reifen?", embedder.embed_query("x"), limit=2)

    assert hits[0].filename == "Golf.pdf"


@pytest.mark.parametrize(
    "word,stem",
    [
        ("wechsle", "wechs"),
        ("reifen", "reife"),
        ("tires", "tire"),
        ("change", "chang"),
        ("öl", "öl"),
        ("golf", "golf"),
    ],
)
def test_search_stem_trims_endings(word, stem):
    from fundus.library import search_stem

    assert search_stem(word) == stem


OLD_SCHEMA = """
create table meta (key text primary key, value text);
create table documents (
    id integer primary key, filename text not null, kind text not null, sha256 text not null unique,
    size integer not null, stored_name text not null, pages integer, status text not null default 'queued',
    progress real not null default 0, error text, chunk_count integer not null default 0,
    added_at text not null
);
create table chunks (
    id integer primary key, document_id integer not null references documents(id) on delete cascade,
    ord integer not null, page integer, location text not null default '', text text not null
);
insert into meta values ('embed_model', 'hash-test:64');
insert into documents (filename, kind, sha256, size, stored_name, status, chunk_count, added_at)
    values ('Alt.pdf', 'pdf', 'old', 10, 'old.pdf', 'ready', 1, '2026-12-15T10:00:00+00:00');
insert into chunks (document_id, ord, page, text) values (1, 0, 1, 'Radmuttern lösen');
"""


def test_existing_library_is_upgraded_in_place(tmp_path, embedder):
    import sqlite3

    db = sqlite3.connect(tmp_path / "f.db")
    db.executescript(OLD_SCHEMA)
    db.close()

    lib = Library(tmp_path / "f.db", embedder_name=embedder.name, dim=embedder.dim)

    [doc] = lib.list_documents()
    assert (doc.filename, doc.status, doc.chunks, doc.folder) == ("Alt.pdf", "ready", 1, "")
    assert (doc.pictures, doc.pictures_status, doc.pictures_done, doc.pictures_error) == (0, "none", 0, None)
    columns = {r[1] for r in lib._db().execute("pragma table_info(chunks)")}
    assert "origin" in columns
    lib.close()


def test_documents_remember_their_folder(library):
    doc = library.add_document(
        "Handbuch.pdf", "pdf", sha256="a", size=1, stored_name="a.pdf", folder="Auto/Golf"
    )

    assert library.get_document(doc.id).folder == "Auto/Golf"
    assert library.get_document(doc.id).public()["folder"] == "Auto/Golf"


def test_deleting_a_folder_includes_subfolders_but_not_lookalikes(library):
    ids = {}
    for name, folder in [("a", "Auto"), ("b", "Auto/Golf"), ("c", "Autos"), ("d", "")]:
        ids[name] = library.add_document(
            f"{name}.pdf", "pdf", sha256=name, size=1, stored_name=name, folder=folder
        ).id

    library.trash_folder("Auto")

    assert sorted(d.id for d in library.list_documents()) == sorted([ids["c"], ids["d"]])


def test_vector_cutoff_drops_unrelated_meaning_only_matches(library, embedder):
    add_ready(library, embedder, "Golf.pdf", [Chunk("Radmuttern lösen und Rad abnehmen.", page=1)])
    add_ready(library, embedder, "Lasagne.html", [Chunk("Lasagne im Ofen backen.", page=None)])

    loose = library.search("Lasagne", embedder.embed_query("Lasagne"), limit=5)
    strict = library.search(
        "Lasagne", embedder.embed_query("Lasagne"), limit=5, vector_margin=0.025, vector_max=0.19
    )

    assert {h.filename for h in loose} == {"Golf.pdf", "Lasagne.html"}
    assert [h.filename for h in strict] == ["Lasagne.html"]


def test_vector_cutoff_keeps_close_meaning_matches_without_keywords(library, embedder):
    add_ready(library, embedder, "Golf.pdf", [Chunk("Radmuttern lösen", page=1)])

    hits = library.search(
        "zzz", embedder.embed_query("Radmuttern lösen"), limit=5, vector_margin=0.025, vector_max=0.19
    )

    assert [h.filename for h in hits] == ["Golf.pdf"]


def test_move_document_to_another_folder(library):
    doc = library.add_document("a.pdf", "pdf", sha256="a", size=1, stored_name="a", folder="Alt")

    assert library.move_document(doc.id, "Auto/Golf").count == 1

    assert library.get_document(doc.id).folder == "Auto/Golf"
    assert library.move_document(999, "x") is None


def test_move_folder_with_subfolders_but_not_lookalikes(library):
    ids = {}
    for name, folder in [("a", "Auto"), ("b", "Auto/Golf"), ("c", "Autos"), ("d", "Ablage")]:
        ids[name] = library.add_document(
            f"{name}.pdf", "pdf", sha256=name, size=1, stored_name=name, folder=folder
        ).id

    assert library.move_folder("Auto", "Ablage/Fahrzeuge").count == 2

    folders = {library.get_document(i).folder for i in ids.values()}
    assert folders == {"Ablage/Fahrzeuge", "Ablage/Fahrzeuge/Golf", "Autos", "Ablage"}


def test_folder_cannot_move_into_itself(library):
    library.add_document("a.pdf", "pdf", sha256="a", size=1, stored_name="a", folder="Auto")

    with pytest.raises(ValueError):
        library.move_folder("Auto", "Auto/Golf")
    assert library.move_folder("Auto", "Auto").count == 0


def test_earlier_damaged_verdicts_are_rechecked_once_after_the_update(tmp_path, embedder):
    import sqlite3

    db = sqlite3.connect(tmp_path / "f.db")
    db.executescript(OLD_SCHEMA)
    db.execute("update documents set status = 'error', error = 'unreadable', chunk_count = 0")
    db.commit()
    db.close()

    lib = Library(tmp_path / "f.db", embedder_name=embedder.name, dim=embedder.dim)
    [doc] = lib.list_documents()
    assert (doc.status, doc.error) == ("queued", None)
    lib.set_status(doc.id, "error", error="unreadable")  # now it really is damaged
    lib.close()

    lib = Library(tmp_path / "f.db", embedder_name=embedder.name, dim=embedder.dim)
    assert lib.list_documents()[0].status == "error"
    lib.close()
