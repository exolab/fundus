"""Background worker: stored file → sections → chunks → vectors → library."""

import hashlib
import logging
import sqlite3
import threading
import unicodedata
from collections.abc import Callable
from pathlib import Path

from .chunk import Chunk, chunk_sections
from .embed import Embedder
from .extract import EngineError, ExtractionError, Ocr, detect_kind, extract
from .library import Document, Library

log = logging.getLogger(__name__)


def clean_name(name: str) -> str:
    """Drop control and format characters, e.g. a right-to-left override that makes x.html look like x.txt."""
    cleaned = "".join(ch for ch in name if unicodedata.category(ch)[0] != "C").strip()
    return cleaned or "Dokument"


EXTRACT_SHARE = 0.6  # progress bar: extraction fills the first 60 %, embedding the rest
# Even with "always", a document with more pictures than this waits for the user's go-ahead,
# so one dropped zip of picture-heavy manuals cannot run up a bill unnoticed.
ALWAYS_MAX_PICTURES = 50
EMBED_STEP = 16


class UnsupportedFile(Exception):
    pass


class DocumentGone(Exception):
    pass


class Interrupted(EngineError):
    """The app is closing; the document is read again on the next start."""


class RetryingOcr:
    """One failed recognition gets a second try with a fresh engine; failing twice is an EngineError."""

    def __init__(self, ocr: Ocr, check_stop: Callable[[], None]):
        self.ocr = ocr
        self.check_stop = check_stop

    def read(self, image) -> str:
        self.check_stop()
        try:
            return self.ocr.read(image)
        except Exception:
            self.check_stop()
            log.warning("text recognition failed, trying again", exc_info=True)
        if hasattr(self.ocr, "reset"):
            self.ocr.reset()
        try:
            return self.ocr.read(image)
        except Exception as exc:
            raise EngineError(f"text recognition failed twice: {exc}") from exc


class Ingestor:
    def __init__(
        self,
        library: Library,
        files_dir: Path,
        embedder: Embedder,
        ocr: Ocr,
        picture_mode: Callable[[], str] = lambda: "ask",
    ):
        self.library = library
        self.files_dir = files_dir
        self.embedder = embedder
        self.ocr = ocr
        self.picture_mode = picture_mode  # off | ask | always (always only when a provider and key are set)
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._submit_lock = threading.Lock()

    # -- uploads -----------------------------------------------------------------------------------

    def submit(self, data: bytes, filename: str, folder: str = "") -> tuple[Document, bool]:
        filename = clean_name(Path(filename).name)
        kind = detect_kind(filename)
        if kind is None:
            raise UnsupportedFile(filename)
        sha256 = hashlib.sha256(data).hexdigest()
        with self._submit_lock:
            existing = self.library.find_by_sha(sha256)
            restored = existing is not None and existing.trash_id is not None
            if restored:  # adding a file that is in the trash brings it back
                self.library.restore_document(existing.id, folder)
                existing = self.library.get_document(existing.id)
                self._wake.set()
            if existing is not None and existing.status != "error":
                return existing, not restored
            if existing is not None:  # adding a failed file again means: try again
                self.path_of(existing).write_bytes(data)
                return self.retry(existing.id), False
            stored_name = f"{sha256}{Path(filename).suffix.lower()}"
            (self.files_dir / stored_name).write_bytes(data)
            doc = self.library.add_document(Path(filename).name, kind, sha256, len(data), stored_name, folder)
        self._wake.set()
        return doc, False

    def retry(self, doc_id: int) -> Document | None:
        self.library.requeue_failed(doc_id)
        self._wake.set()
        return self.library.get_document(doc_id)

    def restore(self, trash_id: int) -> bool:
        restored = self.library.restore(trash_id)
        self._wake.set()  # it may contain documents that were still waiting
        return restored

    def purge(self, trash_id: int | None = None) -> tuple[int, list[Document]]:
        """Delete one trash item, or everything in the trash, including the stored files."""
        items, documents = self.library.purge(trash_id)
        for doc in documents:
            self.path_of(doc).unlink(missing_ok=True)
        return items, documents

    def path_of(self, doc: Document) -> Path:
        return self.files_dir / doc.stored_name

    # -- processing --------------------------------------------------------------------------------

    def process_next(self) -> bool:
        doc = self.library.next_queued()
        if doc is None:
            return False
        self.library.start_processing(doc.id)
        try:
            self._process(doc)
        except DocumentGone:
            log.info("document %s deleted while processing", doc.id)
        except Exception as exc:
            if (
                self._stop.is_set()
            ):  # closing the app can break anything midway; that says nothing about the file
                log.info("stopped while reading %s; it is read again on the next start", doc.filename)
                self.library.release_interrupted()
            elif isinstance(exc, ExtractionError):
                log.warning("could not read %s: %s", doc.filename, exc)
                detail = exc.detail if exc.code == "link" else None
                self.library.set_status(doc.id, "error", error=exc.code, error_detail=detail)
            else:
                log.exception("failed to process %s", doc.filename)
                if self.library.get_document(doc.id) is not None:
                    self.library.set_status(doc.id, "error", error="internal")
        return True

    def _check_stop(self):
        if self._stop.is_set():
            raise Interrupted()

    def _process(self, doc: Document):
        last = [0.0]

        def report(fraction: float):
            self._check_stop()
            # Throttle writes: every 2 % is plenty for a progress bar.
            if fraction - last[0] >= 0.02 or fraction >= 1.0:
                last[0] = fraction
                self.library.set_progress(doc.id, round(fraction, 3))

        ocr = RetryingOcr(self.ocr, self._check_stop)
        extraction = extract(self.path_of(doc), ocr=ocr, progress=lambda f: report(f * EXTRACT_SHARE))
        chunks = chunk_sections(extraction.sections)
        if not chunks:
            raise ExtractionError("empty")

        title = Path(doc.filename).stem
        texts = [f"{title} – {c.location}\n{c.text}" if c.location else f"{title}\n{c.text}" for c in chunks]
        vectors = []
        for start in range(0, len(texts), EMBED_STEP):
            vectors.extend(self.embedder.embed_passages(texts[start : start + EMBED_STEP]))
            report(EXTRACT_SHARE + (1 - EXTRACT_SHARE) * min(1.0, (start + EMBED_STEP) / len(texts)))

        if self.library.get_document(doc.id) is None:
            raise DocumentGone()
        try:
            self.library.replace_chunks(doc.id, chunks, vectors)
        except sqlite3.IntegrityError as exc:  # deleted between the check and the write
            raise DocumentGone() from exc
        self.library.set_status(doc.id, "ready", progress=1.0, pages=extraction.pages)
        self._register_pictures(doc)

    def _register_pictures(self, doc: Document):
        from .pictures import find_pictures

        keys = {p.key for p in find_pictures(self.path_of(doc), doc.kind)}
        described = {d["key"] for d in self.library.picture_descriptions(doc.id)} & keys
        if described:
            self.index_pictures(doc)  # re-indexing reuses saved descriptions: no new cost
        if not keys:
            status = "none"
        elif described == keys:
            status = "done"
        elif doc.pictures_status in ("skipped", "error", "pending"):
            status = doc.pictures_status  # keep the user's earlier choice
        else:
            status = {"off": "skipped", "always": "queued"}.get(self.picture_mode(), "pending")
            if status == "queued" and len(keys) > ALWAYS_MAX_PICTURES:
                status = "pending"
        self.library.set_pictures(doc.id, len(keys), status, done=len(described))

    @staticmethod
    def _picture_text(doc: Document, text: str) -> str:
        return f"{Path(doc.filename).stem} – Bild\n{text}"

    def index_picture(self, doc: Document, page: int | None, location: str, text: str):
        """Make one new description searchable right away; index_pictures later rebuilds them all."""
        vectors = self.embedder.embed_passages([self._picture_text(doc, text)])
        self.library.add_chunks(doc.id, [Chunk(text=text, page=page, location=location)], vectors, "picture")

    def index_pictures(self, doc: Document):
        descriptions = self.library.picture_descriptions(doc.id)
        chunks = [Chunk(text=d["text"], page=d["page"], location=d["location"]) for d in descriptions]
        vectors = (
            self.embedder.embed_passages([self._picture_text(doc, c.text) for c in chunks]) if chunks else []
        )
        self.library.replace_chunks(doc.id, chunks, vectors, origin="picture")

    # -- background thread -------------------------------------------------------------------------

    def start(self):
        self.library.requeue_interrupted()
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="fundus-ingest", daemon=True)
        self._thread.start()
        self._wake.set()

    def stop(self, timeout: float = 5.0):
        self._stop.set()
        self._wake.set()
        if self._thread is not None:
            self._thread.join(timeout)

    def _run(self):
        while not self._stop.is_set():
            self._wake.wait(timeout=5.0)
            self._wake.clear()
            while not self._stop.is_set() and self.process_next():
                pass
