import threading

import numpy as np
from PIL import Image


class RapidOcr:
    """PP-OCRv6 via RapidOCR/onnxruntime. Reads German and English; models ship inside the package."""

    def __init__(self):
        self._engine = None
        self._lock = threading.Lock()

    def _get_engine(self):
        with self._lock:
            if self._engine is None:
                from rapidocr import RapidOCR

                self._engine = RapidOCR(params={"Global.log_level": "error"})
            return self._engine

    def reset(self):
        """Drop the engine; the next read loads a fresh one."""
        with self._lock:
            self._engine = None

    def read(self, image: Image.Image) -> str:
        result = self._get_engine()(np.asarray(image.convert("RGB")))
        return "\n".join(result.txts or ()) if result is not None else ""
