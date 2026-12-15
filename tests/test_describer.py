"""Describing pictures in the background: queueing, resuming, costs, limits, re-indexing."""

import pytest
from PIL import Image

from fundus.costs import make_usage
from fundus.describer import PictureWorker
from fundus.ingest import Ingestor
from fundus.llm import LlmError


class FakeDescriber:
    def __init__(self, fail_at=None, error="network"):
        self.calls = []
        self.fail_at, self.error = fail_at, error

    def __call__(self, image, filename, page):
        self.calls.append((filename, page))
        if self.fail_at is not None and len(self.calls) == self.fail_at:
            raise LlmError(self.error, "boom")
        return (
            f"Abbildung: Wagenheber an der Markierung ansetzen (Seite {page})",
            "anthropic",
            make_usage("claude-opus-5-5", 1800, 400),
        )


def figure_pdf(tmp_path, pages=3, name="handbuch.pdf"):
    from fpdf import FPDF

    pdf = FPDF()
    pdf.set_font("Helvetica", size=12)
    for i in range(pages):
        pdf.add_page()
        pdf.multi_cell(0, 6, f"Kapitel {i + 1}: Text zur Abbildung.")
        pdf.image(Image.new("RGB", (600, 400), (30, 90, 160)), x=30, y=40, w=150)
    path = tmp_path / name
    pdf.output(str(path))
    return path.read_bytes()


@pytest.fixture
def mode():
    return {"value": "ask"}


@pytest.fixture
def ingestor(library, embedder, fake_ocr, tmp_path, mode):
    files = tmp_path / "files"
    files.mkdir()
    return Ingestor(library, files, embedder, fake_ocr, picture_mode=lambda: mode["value"])


def make_worker(library, ingestor, embedder, describer, limit=None):
    return PictureWorker(library, ingestor, embedder, describer, monthly_limit=lambda: limit)


def ready_doc(ingestor, tmp_path, pages=3):
    doc, _ = ingestor.submit(figure_pdf(tmp_path, pages), "Handbuch.pdf")
    ingestor.process_next()
    return doc.id


@pytest.mark.parametrize("setting,status", [("ask", "pending"), ("off", "skipped"), ("always", "queued")])
def test_reading_a_document_counts_pictures_and_applies_the_setting(
    library, ingestor, tmp_path, mode, setting, status
):
    mode["value"] = setting

    doc = library.get_document(ready_doc(ingestor, tmp_path))

    assert (doc.status, doc.pictures, doc.pictures_status) == ("ready", 3, status)


def test_documents_without_pictures_say_so(library, ingestor):
    doc, _ = ingestor.submit(b"Nur Text.", "notiz.txt")
    ingestor.process_next()

    assert library.get_document(doc.id).pictures_status == "none"


def test_queued_pictures_are_described_indexed_and_paid_for(library, ingestor, embedder, tmp_path):
    doc_id = ready_doc(ingestor, tmp_path)
    describer = FakeDescriber()
    library.queue_pictures([doc_id])

    assert make_worker(library, ingestor, embedder, describer).process_next() is True

    doc = library.get_document(doc_id)
    assert (doc.pictures_status, doc.pictures_done, doc.pictures_error) == ("done", 3, None)
    assert doc.pictures_cost_usd == pytest.approx(3 * make_usage("claude-opus-5-5", 1800, 400).cost_usd)
    assert describer.calls == [("Handbuch.pdf", 1), ("Handbuch.pdf", 2), ("Handbuch.pdf", 3)]
    hits = library.search("Wagenheber Markierung", embedder.embed_query("Wagenheber Markierung"), limit=10)
    assert any(h.origin == "picture" and h.page == 2 for h in hits)
    assert library.cost_summary()["months"][0]["pictures_usd"] == pytest.approx(doc.pictures_cost_usd)


def test_a_failure_keeps_finished_descriptions_and_resumes_without_paying_twice(
    library, ingestor, embedder, tmp_path
):
    doc_id = ready_doc(ingestor, tmp_path)
    library.queue_pictures([doc_id])

    make_worker(library, ingestor, embedder, FakeDescriber(fail_at=2, error="rate_limit")).process_next()

    doc = library.get_document(doc_id)
    assert (doc.pictures_status, doc.pictures_error, doc.pictures_done) == ("error", "rate_limit", 1)
    retry = FakeDescriber()
    library.queue_pictures([doc_id])
    make_worker(library, ingestor, embedder, retry).process_next()
    assert retry.calls == [("Handbuch.pdf", 2), ("Handbuch.pdf", 3)]
    assert library.get_document(doc_id).pictures_status == "done"


def test_monthly_limit_stops_describing(library, ingestor, embedder, tmp_path):
    doc_id = ready_doc(ingestor, tmp_path)
    library.queue_pictures([doc_id])
    per_picture = make_usage("claude-opus-5-5", 1800, 400).cost_usd

    make_worker(library, ingestor, embedder, FakeDescriber(), limit=per_picture * 1.5).process_next()

    doc = library.get_document(doc_id)
    assert (doc.pictures_status, doc.pictures_error, doc.pictures_done) == ("error", "budget", 2)


def test_reindexing_reuses_saved_descriptions_for_free(library, ingestor, embedder, tmp_path):
    doc_id = ready_doc(ingestor, tmp_path)
    library.queue_pictures([doc_id])
    make_worker(library, ingestor, embedder, FakeDescriber()).process_next()

    library.set_status(doc_id, "queued", progress=0)  # what an embedding-model change does
    ingestor.process_next()

    doc = library.get_document(doc_id)
    assert (doc.pictures_status, doc.pictures_done) == ("done", 3)
    hits = library.search("Wagenheber Markierung", embedder.embed_query("Wagenheber Markierung"), limit=10)
    assert any(h.origin == "picture" for h in hits)


def test_skipping_and_nothing_to_do(library, ingestor, embedder, tmp_path):
    doc_id = ready_doc(ingestor, tmp_path)

    library.skip_pictures([doc_id])

    assert library.get_document(doc_id).pictures_status == "skipped"
    assert make_worker(library, ingestor, embedder, FakeDescriber()).process_next() is False


def test_each_description_is_searchable_as_soon_as_it_is_written(library, ingestor, embedder, tmp_path):
    doc_id = ready_doc(ingestor, tmp_path)
    library.queue_pictures([doc_id])
    searchable_before_call = []

    class Watching(FakeDescriber):
        def __call__(self, image, filename, page):
            hits = library.search(
                "Wagenheber Markierung", embedder.embed_query("Wagenheber Markierung"), limit=20
            )
            searchable_before_call.append(sum(1 for h in hits if h.origin == "picture"))
            return super().__call__(image, filename, page)

    make_worker(library, ingestor, embedder, Watching()).process_next()

    assert searchable_before_call == [0, 1, 2]
    hits = library.search("Wagenheber Markierung", embedder.embed_query("Wagenheber Markierung"), limit=20)
    assert sum(1 for h in hits if h.origin == "picture") == 3  # and no duplicates after the final re-index


def test_stopping_halts_after_the_current_picture_and_keeps_the_rest(library, ingestor, embedder, tmp_path):
    doc_id = ready_doc(ingestor, tmp_path)
    library.queue_pictures([doc_id])

    class StopAfterFirst(FakeDescriber):
        def __call__(self, image, filename, page):
            result = super().__call__(image, filename, page)
            if len(self.calls) == 1:
                library.skip_pictures([doc_id])  # the user presses "Anhalten" while picture 1 is described
            return result

    describer = StopAfterFirst()
    make_worker(library, ingestor, embedder, describer).process_next()

    doc = library.get_document(doc_id)
    assert len(describer.calls) == 1
    assert (doc.pictures_status, doc.pictures_done) == ("skipped", 1)
    hits = library.search("Wagenheber Markierung", embedder.embed_query("Wagenheber Markierung"), limit=20)
    assert sum(1 for h in hits if h.origin == "picture") == 1


def test_overall_picture_progress(library, ingestor, embedder, tmp_path):
    assert library.picture_progress() == {
        "active": False, "done": 0, "total": 0, "documents": 0, "current": None, "cost_usd": 0,
    }  # fmt: skip
    first = ready_doc(ingestor, tmp_path, pages=3)
    second, _ = ingestor.submit(figure_pdf(tmp_path, 2, name="zweites.pdf"), "Zweites.pdf")
    ingestor.process_next()
    library.queue_pictures([first, second.id])
    library.set_picture_status(first, "processing")
    library.set_picture_progress(first, 1)
    library.record_usage("picture", "anthropic", make_usage("claude-haiku-5-5", 1800, 700), document_id=first)

    progress = library.picture_progress()

    assert progress["active"] is True
    assert (progress["done"], progress["total"], progress["documents"]) == (1, 5, 2)
    assert progress["current"] == "Handbuch.pdf"
    assert progress["cost_usd"] == pytest.approx(make_usage("claude-haiku-5-5", 1800, 700).cost_usd)


def test_always_mode_still_asks_before_describing_a_huge_number_of_pictures(
    library, ingestor, tmp_path, mode, monkeypatch
):
    from fundus import ingest

    mode["value"] = "always"
    monkeypatch.setattr(ingest, "ALWAYS_MAX_PICTURES", 2)

    doc = library.get_document(ready_doc(ingestor, tmp_path, pages=3))

    assert (doc.pictures, doc.pictures_status) == (3, "pending")
