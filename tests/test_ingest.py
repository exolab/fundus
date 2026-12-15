import time

import pytest

from fundus.ingest import Ingestor, UnsupportedFile


@pytest.fixture
def ingestor(library, embedder, fake_ocr, tmp_path):
    files = tmp_path / "files"
    files.mkdir()
    return Ingestor(library, files, embedder, fake_ocr)


def test_submit_stores_a_copy_and_queues_it(ingestor, make_pdf, tmp_path):
    source = make_pdf(["Radmuttern lösen."], name="Golf.pdf")

    doc, duplicate = ingestor.submit(source.read_bytes(), "Golf.pdf")

    assert not duplicate
    assert doc.status == "queued"
    assert doc.kind == "pdf"
    assert doc.size == source.stat().st_size
    stored = tmp_path / "files" / doc.stored_name
    assert stored.read_bytes() == source.read_bytes()


def test_same_content_twice_is_a_duplicate(ingestor, make_pdf):
    data = make_pdf(["Radmuttern lösen."]).read_bytes()

    first, _ = ingestor.submit(data, "Golf.pdf")
    second, duplicate = ingestor.submit(data, "Kopie von Golf.pdf")

    assert duplicate
    assert second.id == first.id


def test_unsupported_file_type_is_rejected(ingestor):
    with pytest.raises(UnsupportedFile):
        ingestor.submit(b"MZ...", "setup.exe")


def test_processing_makes_document_searchable(ingestor, library, embedder, make_pdf):
    data = make_pdf(["Zum Reifenwechsel die Radmuttern lösen.", "Ölwechsel alle 15.000 km."]).read_bytes()
    doc, _ = ingestor.submit(data, "Golf.pdf")

    assert ingestor.process_next() is True

    done = library.get_document(doc.id)
    assert (done.status, done.progress, done.pages, done.error) == ("ready", 1.0, 2, None)
    assert done.chunks == 2
    hits = library.search("Radmuttern", embedder.embed_query("Radmuttern"), limit=3)
    assert hits[0].page == 1
    assert ingestor.process_next() is False


def test_embedding_input_carries_document_title_and_location(ingestor, library, embedder, make_docx):
    seen = []
    original = embedder.embed_passages
    embedder.embed_passages = lambda texts: (seen.extend(texts), original(texts))[1]
    data = make_docx([("h1", "Räder"), ("p", "Radmuttern über Kreuz anziehen.")]).read_bytes()

    ingestor.submit(data, "Golf Handbuch.docx")
    ingestor.process_next()

    assert seen == ["Golf Handbuch – Räder\nRadmuttern über Kreuz anziehen."]


def test_extraction_problem_is_stored_as_error_code(ingestor, library, tmp_path):
    doc, _ = ingestor.submit(b"not a pdf", "kaputt.pdf")

    ingestor.process_next()

    failed = library.get_document(doc.id)
    assert (failed.status, failed.error) == ("error", "unreadable")


def test_unexpected_failure_is_stored_as_internal_error(ingestor, library, embedder, make_pdf):
    embedder.embed_passages = lambda texts: (_ for _ in ()).throw(RuntimeError("boom"))
    doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")

    ingestor.process_next()

    assert library.get_document(doc.id).error == "internal"


def test_progress_is_written_while_processing(ingestor, library, make_pdf):
    seen = []
    original = library.set_progress
    library.set_progress = lambda doc_id, p: (seen.append(p), original(doc_id, p))
    ingestor.submit(make_pdf([f"Seite {i} mit etwas Text." for i in range(5)]).read_bytes(), "a.pdf")

    ingestor.process_next()

    assert seen and seen == sorted(seen)
    assert 0 < seen[0] < 1


def test_delete_removes_stored_file(ingestor, library, make_pdf, tmp_path):
    doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")
    ingestor.process_next()

    ingestor.delete(doc.id)

    assert library.get_document(doc.id) is None
    assert not (tmp_path / "files" / doc.stored_name).exists()


def test_document_deleted_while_processing_leaves_nothing_behind(ingestor, library, embedder, make_pdf):
    doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")
    original = embedder.embed_passages

    def delete_midway(texts):
        library.delete_document(doc.id)
        return original(texts)

    embedder.embed_passages = delete_midway

    ingestor.process_next()

    assert library.get_document(doc.id) is None
    assert library.stats()["chunks"] == 0


def test_background_worker_processes_new_uploads(ingestor, library, make_pdf):
    ingestor.start()
    try:
        doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")
        deadline = time.time() + 10
        while library.get_document(doc.id).status != "ready" and time.time() < deadline:
            time.sleep(0.05)
        assert library.get_document(doc.id).status == "ready"
    finally:
        ingestor.stop()


def test_start_requeues_documents_interrupted_by_a_crash(ingestor, library, make_pdf):
    doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")
    library.set_status(doc.id, "processing", progress=0.4)

    ingestor.start()
    try:
        deadline = time.time() + 10
        while library.get_document(doc.id).status != "ready" and time.time() < deadline:
            time.sleep(0.05)
        assert library.get_document(doc.id).status == "ready"
    finally:
        ingestor.stop()


def test_a_document_that_keeps_crashing_the_app_is_given_up(ingestor, library, make_pdf):
    doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")

    for _ in range(2):  # the app dies twice while reading this document
        library.start_processing(doc.id)
        library.requeue_interrupted()

    gave_up = library.get_document(doc.id)
    assert (gave_up.status, gave_up.error) == ("error", "unreadable")


def test_a_single_interruption_is_retried(ingestor, library, make_pdf):
    doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")

    library.start_processing(doc.id)
    library.requeue_interrupted()

    assert library.get_document(doc.id).status == "queued"
