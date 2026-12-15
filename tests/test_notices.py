"""The license bundle that ships with the app must contain the full texts, not just license names."""

import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "third_party_notices.py"


@pytest.fixture(scope="module")
def notices():
    spec = importlib.util.spec_from_file_location("third_party_notices", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_python_packages_contribute_their_own_license_files(notices):
    texts = dict(
        notices.python_license_texts(["anthropic", "pypdfium2", "pi-heif", "opencv-python-headless"])
    )

    assert "Apache License" in texts["anthropic"]
    assert "PDFium" in texts["pypdfium2"] or "pdfium" in texts["pypdfium2"].lower()
    assert "GNU LESSER GENERAL PUBLIC LICENSE" in texts["pi-heif"].upper()
    assert len(texts["opencv-python-headless"]) > 1000


def test_python_itself_is_included(notices):
    name, text = notices.python_runtime_license()

    assert name.startswith("Python")
    assert "PYTHON SOFTWARE FOUNDATION LICENSE" in text.upper()


def test_model_license_is_stated_without_inventing_a_copyright_holder(notices):
    text = dict(notices.model_license_texts())["multilingual-e5-small (embedding model)"]

    assert "MIT License" in text
    assert "model card" in text
    assert "Copyright (c)" not in text
