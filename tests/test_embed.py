import numpy as np
import pytest

from fundus.config import model_dir


def test_model_dir_points_at_bundled_e5_model():
    assert (model_dir() / "model.onnx").exists(), "run: uv run python scripts/fetch_models.py"
    assert (model_dir() / "tokenizer.json").exists()


@pytest.fixture(scope="module")
def e5():
    from fundus.embed import E5Embedder

    return E5Embedder(model_dir())


@pytest.mark.slow
def test_passages_are_normalized_float32_vectors(e5):
    vectors = e5.embed_passages(["Reifenwechsel", "Ölwechsel alle 15.000 km", ""])

    assert vectors.shape == (3, e5.dim)
    assert vectors.dtype == np.float32
    assert np.allclose(np.linalg.norm(vectors, axis=1), 1.0, atol=1e-3)


@pytest.mark.slow
def test_query_finds_matching_passage_across_languages(e5):
    passages = [
        "Zum Reifenwechsel lösen Sie zuerst die Radmuttern und setzen dann den Wagenheber an.",
        "Der Ölwechsel ist alle 15.000 km fällig.",
        "Die Klimaanlage sollte jährlich gewartet werden.",
    ]
    vectors = e5.embed_passages(passages)

    for question in ("Wie wechsle ich einen Reifen?", "how do I change a flat tire"):
        scores = vectors @ e5.embed_query(question)
        assert int(np.argmax(scores)) == 0, question


@pytest.mark.slow
def test_batching_does_not_change_results(e5):
    texts = [f"Abschnitt {i}: " + "Text " * (i * 7 % 60) for i in range(40)]

    together = e5.embed_passages(texts)
    one_by_one = np.vstack([e5.embed_passages([t]) for t in texts])

    assert np.allclose(together, one_by_one, atol=2e-3)
