"""Development stand-in for the AI providers: canned answers and token counts, no network, no cost."""

import time

from . import llm
from .costs import make_usage


def stream_answer(provider, model, key, question, hits, history, client=None, on_usage=None):
    cited = " [1]" if hits else ""
    words = (
        f"(Test-Antwort) Zu „{question}“: Die Fundstelle beschreibt die Schritte{cited}.\n\n"
        f"1. Erster Schritt{cited}.\n2. Zweiter Schritt."
    )
    for word in words.split(" "):
        time.sleep(0.02)
        yield word + " "
    if on_usage:
        on_usage(make_usage(model or llm.DEFAULT_MODELS.get(provider, "claude-opus-5-5"), 4200, 380))


def check_key(provider, key, client=None):
    return None


def list_models(provider, key, client=None):
    return [{"id": llm.DEFAULT_MODELS[provider], "name": "Test model"}]


def describe_picture(provider, model, key, jpeg, filename, page, language, client=None):
    time.sleep(0.2)
    where = f", Seite {page}" if page is not None else ""
    return f"(Test-Bildbeschreibung) Abbildung aus {filename}{where}.", make_usage(
        model or llm.DEFAULT_MODELS.get(provider, "claude-opus-5-5"), 1800, 350
    )


def install():
    llm.stream_answer = stream_answer
    llm.check_key = check_key
    llm.list_models = list_models
    llm.describe_picture = describe_picture
