"""Background worker that has the AI describe queued pictures, one at a time."""

import logging
import threading
from collections.abc import Callable

from .ingest import Ingestor
from .library import Library
from .llm import LlmError
from .pictures import find_pictures

log = logging.getLogger(__name__)

# describer(image, filename, page) -> (text, provider, Usage)
Describer = Callable


class PictureWorker:
    def __init__(
        self,
        library: Library,
        ingestor: Ingestor,
        embedder,
        describer: Describer,
        monthly_limit: Callable[[], float | None] = lambda: None,
    ):
        self.library = library
        self.ingestor = ingestor
        self.embedder = embedder
        self.describer = describer
        self.monthly_limit = monthly_limit
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def process_next(self) -> bool:
        doc = self.library.next_picture_job()
        if doc is None:
            return False
        self.library.set_picture_status(doc.id, "processing")
        pictures = find_pictures(self.ingestor.path_of(doc), doc.kind)
        described = {d["key"] for d in self.library.picture_descriptions(doc.id)}
        done = sum(1 for p in pictures if p.key in described)
        self.library.set_picture_progress(doc.id, done)
        status, error = "done", None
        try:
            for picture in pictures:
                if picture.key in described:
                    continue
                current = self.library.get_document(doc.id)
                if current is None:
                    return True  # deleted meanwhile
                if current.pictures_status != "processing":
                    status = current.pictures_status  # stopped by the user ("skipped")
                    break
                if current.trash_id is not None:
                    status = "queued"  # costs nothing in the trash; continues if it is restored
                    break
                limit = self.monthly_limit()
                if limit is not None and self.library.month_spend() >= limit:
                    raise LlmError("budget")
                text, provider, usage = self.describer(picture.load(), doc.filename, picture.page)
                self.library.record_usage("picture", provider, usage, document_id=doc.id)
                self.library.save_picture_description(
                    doc.id, picture.key, picture.page, picture.location, text
                )
                self.ingestor.index_picture(doc, picture.page, picture.location, text)
                done += 1
                self.library.set_picture_progress(doc.id, done)
        except LlmError as exc:
            status, error = "error", exc.code
        except Exception:
            log.exception("describing pictures of %s failed", doc.filename)
            status, error = "error", "provider"
        if self.library.get_document(doc.id) is None:
            return True
        self.ingestor.index_pictures(doc)
        self.library.finish_pictures(doc.id, status, error, self.library.picture_cost(doc.id))
        return True

    def wake(self):
        self._wake.set()

    def start(self):
        self.library.requeue_interrupted_pictures()
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="fundus-pictures", daemon=True)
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
