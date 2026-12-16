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

    ingestor.purge(library.trash_document(doc.id).trash_id)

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
    assert (gave_up.status, gave_up.error) == ("error", "internal")


def test_a_single_interruption_is_retried(ingestor, library, make_pdf):
    doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")

    library.start_processing(doc.id)
    library.requeue_interrupted()

    assert library.get_document(doc.id).status == "queued"


# -- false "damaged" verdicts (bug report after 0.2.0) ------------------------------------------


class ScriptedOcr:
    """OCR whose behaviour per call is scripted: text to return, or an exception to raise."""

    def __init__(self, *steps):
        self.steps, self.calls = list(steps), 0

    def read(self, image):
        self.calls += 1
        step = self.steps.pop(0) if self.steps else "Seite mit Text"
        if callable(step):
            return step()
        if isinstance(step, Exception):
            raise step
        return step


def scanned_bytes(make_scanned_pdf, pages=2):
    from PIL import Image

    images = [Image.new("RGB", (600, 400), "white") for _ in range(pages)]
    path = make_scanned_pdf(["x"])
    images[0].save(path, "PDF", save_all=True, append_images=images[1:])
    return path.read_bytes()


def test_closing_the_app_while_reading_is_not_an_error(ingestor, library, make_scanned_pdf):
    ingestor.ocr = ScriptedOcr(lambda: (ingestor._stop.set(), "Seite eins")[1])
    doc, _ = ingestor.submit(scanned_bytes(make_scanned_pdf), "Ulmia.pdf")

    ingestor.process_next()

    again = library.get_document(doc.id)
    assert (again.status, again.error) == ("queued", None)
    assert library._db().execute("select attempts from documents").fetchone()[0] == 0


def test_shutdown_releases_documents_in_progress(library, ingestor, make_pdf):
    doc, _ = ingestor.submit(make_pdf(["Text genug für eine Seite."]).read_bytes(), "a.pdf")
    for _ in range(3):  # closing the app again and again while a long manual is being read
        library.start_processing(doc.id)
        library.release_interrupted()

    again = library.get_document(doc.id)
    assert (again.status, again.error) == ("queued", None)


def test_one_failed_ocr_page_is_retried_and_does_not_fail_the_document(ingestor, library, make_scanned_pdf):
    crash = RuntimeError("[ONNXRuntimeError] : 6 : RUNTIME_EXCEPTION : GetElementType is not implemented")
    ingestor.ocr = ScriptedOcr("Seite eins", crash, "Seite zwei")
    doc, _ = ingestor.submit(scanned_bytes(make_scanned_pdf), "Ulmia.pdf")

    ingestor.process_next()

    ready = library.get_document(doc.id)
    assert (ready.status, ready.pages) == ("ready", 2)
    assert ready.chunks == 2


def test_ocr_that_never_works_is_our_problem_not_a_damaged_file(ingestor, library, make_scanned_pdf):
    ingestor.ocr = ScriptedOcr(*[RuntimeError("engine")] * 20)
    doc, _ = ingestor.submit(scanned_bytes(make_scanned_pdf), "Ulmia.pdf")

    ingestor.process_next()

    assert library.get_document(doc.id).error == "internal"


def test_adding_a_failed_file_again_retries_it(ingestor, library, make_pdf):
    data = make_pdf(["Text genug für eine Seite."]).read_bytes()
    doc, _ = ingestor.submit(data, "a.pdf")
    library.set_status(doc.id, "error", error="internal")

    again, duplicate = ingestor.submit(data, "a.pdf")

    assert (again.id, again.status, duplicate) == (doc.id, "queued", False)


def test_a_link_saved_as_pdf_is_explained(ingestor, library):
    doc, _ = ingestor.submit(b"https://shop.example/manuals/router_lift.pdf", "router_lift.pdf")

    ingestor.process_next()

    failed = library.get_document(doc.id)
    assert (failed.error, failed.error_detail) == ("link", "https://shop.example/manuals/router_lift.pdf")
