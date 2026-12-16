import json

import pytest
from fastapi.testclient import TestClient

from fundus import api as api_module
from fundus.costs import make_usage
from fundus.ingest import Ingestor
from fundus.keys import MemorySecrets
from fundus.llm import LlmError

TOKEN = "s3cret"


@pytest.fixture
def opened():
    return []


@pytest.fixture
def secrets():
    return MemorySecrets()


@pytest.fixture
def ingestor(library, embedder, fake_ocr, tmp_path):
    files = tmp_path / "files"
    files.mkdir()
    return Ingestor(library, files, embedder, fake_ocr)


@pytest.fixture
def static(tmp_path):
    d = tmp_path / "static"
    d.mkdir()
    (d / "index.html").write_text("<!doctype html><title>Fundus</title>")
    return d


@pytest.fixture
def make_client(library, ingestor, embedder, secrets, opened, static, tmp_path):
    def _make(allowed_hosts=("testserver",), base_url="http://testserver", token_header=True):
        app = api_module.create_app(
            library=library,
            ingestor=ingestor,
            embedder=embedder,
            secrets=secrets,
            token=TOKEN,
            allowed_hosts=set(allowed_hosts),
            static_dir=static,
            open_file=opened.append,
            scratch_dir=tmp_path / "scratch",
            downloads_dir=tmp_path / "Downloads",
        )
        headers = {"X-Fundus-Token": TOKEN} if token_header else {}
        return TestClient(app, base_url=base_url, headers=headers)

    return _make


@pytest.fixture
def client(make_client):
    return make_client()


def upload(client, *files):
    return client.post("/api/documents", files=[("files", (name, data)) for name, data in files])


def sse(response) -> list[tuple[str, object]]:
    events = []
    for block in response.text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.split("\n"))
        events.append((lines["event"], json.loads(lines["data"])))
    return events


# -- access --------------------------------------------------------------------------------------


def test_api_requires_the_launch_token(make_client):
    anonymous = make_client(token_header=False)

    assert anonymous.get("/api/status").status_code == 401
    assert anonymous.get("/api/status", headers={"X-Fundus-Token": "wrong"}).status_code == 401
    # The token in the query string is only for viewing files (pdf.js, <img>); everything else needs the
    # header, which a web page cannot send cross-origin without a preflight the server never grants.
    assert anonymous.get(f"/api/status?token={TOKEN}").status_code == 401


def test_foreign_host_header_is_rejected(make_client):
    client = make_client(allowed_hosts={"127.0.0.1:4321"}, base_url="http://evil.example")

    assert client.get("/api/status").status_code == 403


def test_ui_is_served_without_token(make_client):
    anonymous = make_client(token_header=False)

    response = anonymous.get("/")

    assert response.status_code == 200
    assert "<title>Fundus</title>" in response.text


# -- documents -----------------------------------------------------------------------------------


def test_upload_queues_documents_and_flags_duplicates_and_unsupported(client, make_pdf):
    data = make_pdf(["Radmuttern lösen."]).read_bytes()

    response = upload(client, ("Golf.pdf", data), ("Golf Kopie.pdf", data), ("setup.exe", b"MZ"))

    assert response.status_code == 200
    first, duplicate, unsupported = response.json()["results"]
    assert first["filename"] == "Golf.pdf"
    assert first["document"]["status"] == "queued"
    assert set(first["document"]) == {
        "id", "filename", "kind", "size", "pages", "status", "progress", "error", "chunks", "added_at",
        "folder", "pictures", "pictures_status", "pictures_done", "pictures_error", "pictures_cost_usd",
        "error_detail",
    }  # fmt: skip
    assert duplicate == {"filename": "Golf Kopie.pdf", "document": first["document"], "duplicate": True}
    assert unsupported == {"filename": "setup.exe", "error": "unsupported"}


def test_documents_and_status_reflect_processing(client, ingestor, make_pdf):
    upload(client, ("Golf.pdf", make_pdf(["Radmuttern lösen, dann den Wagenheber ansetzen."]).read_bytes()))
    assert client.get("/api/status").json()["busy"] is True

    ingestor.process_next()

    status = client.get("/api/status").json()
    assert (status["documents"], status["chunks"], status["busy"]) == (1, 1, False)
    assert status["version"]
    [doc] = client.get("/api/documents").json()
    assert (doc["status"], doc["pages"], doc["chunks"]) == ("ready", 1, 1)


def test_search_returns_hits(client, ingestor, make_pdf):
    upload(client, ("Golf.pdf", make_pdf(["Zum Reifenwechsel die Radmuttern lösen."]).read_bytes()))
    ingestor.process_next()

    hits = client.get("/api/search", params={"q": "Radmuttern"}).json()["results"]

    assert hits[0]["filename"] == "Golf.pdf"
    assert hits[0]["page"] == 1
    assert set(hits[0]) == {
        "chunk_id", "document_id", "filename", "kind", "page", "location", "snippet", "text", "score",
        "origin",
    }  # fmt: skip
    assert hits[0]["origin"] == "text"
    assert client.get("/api/search", params={"q": "  "}).json() == {"results": []}


def test_delete_removes_document(client, ingestor, make_pdf):
    doc = upload(client, ("a.pdf", make_pdf(["Text genug für eine Seite."]).read_bytes())).json()["results"][
        0
    ]

    assert client.delete(f"/api/documents/{doc['document']['id']}").status_code == 200
    assert client.get("/api/documents").json() == []
    assert client.delete("/api/documents/999").status_code == 404


def test_original_file_is_served_inline(make_client, make_pdf):
    client = make_client()
    data = make_pdf(["Text genug für eine Seite."]).read_bytes()
    doc_id = upload(client, ("Golf Handbuch.pdf", data)).json()["results"][0]["document"]["id"]

    response = make_client(token_header=False).get(f"/api/documents/{doc_id}/file?token={TOKEN}")

    assert response.status_code == 200
    assert response.content == data
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"].startswith("inline")


def test_open_hands_a_copy_with_the_original_name_to_the_os(client, opened, make_pdf):
    data = make_pdf(["Text genug für eine Seite."]).read_bytes()
    doc_id = upload(client, ("Golf Handbuch.pdf", data)).json()["results"][0]["document"]["id"]

    assert client.post(f"/api/documents/{doc_id}/open").status_code == 204

    [path] = opened
    assert path.name == "Golf Handbuch.pdf"
    assert path.read_bytes() == data


# -- settings ------------------------------------------------------------------------------------


def test_default_settings(client):
    assert client.get("/api/settings").json() == {
        "provider": None,
        "model": None,
        "language": "auto",
        "has_key": {"anthropic": False, "openai": False},
        "default_models": {"anthropic": "claude-opus-5-5", "openai": "gpt-5-mini"},
        "default_picture_models": {"anthropic": "claude-haiku-5-5", "openai": "gpt-5-mini"},
        "monthly_limit_usd": None,
        "answer_depth": "normal",
        "describe_pictures": "ask",
        "picture_model": None,
        "sidebar_width": None,
    }


def test_settings_update(client):
    response = client.put("/api/settings", json={"provider": "anthropic", "language": "de"})

    assert response.json()["provider"] == "anthropic"
    assert response.json()["language"] == "de"
    assert client.put("/api/settings", json={"provider": "other"}).status_code == 422
    assert client.put("/api/settings", json={"model": None}).json()["model"] is None


def test_key_is_checked_before_it_is_stored(client, secrets, monkeypatch):
    monkeypatch.setattr(api_module.llm, "check_key", lambda provider, key: None)

    assert client.put("/api/settings/key", json={"provider": "anthropic", "key": " sk-ant-1 "}).json() == {
        "ok": True
    }
    assert secrets.get("anthropic") == "sk-ant-1"
    assert client.get("/api/settings").json()["has_key"]["anthropic"] is True


def test_rejected_key_is_not_stored(client, secrets, monkeypatch):
    def reject(provider, key):
        raise LlmError("auth", "401")

    monkeypatch.setattr(api_module.llm, "check_key", reject)

    response = client.put("/api/settings/key", json={"provider": "openai", "key": "sk-bad"})

    assert response.status_code == 400
    assert response.json()["code"] == "auth"
    assert secrets.get("openai") is None


def test_key_can_be_removed(client, secrets):
    secrets.set("openai", "sk-1")

    assert client.delete("/api/settings/key/openai").status_code == 204
    assert secrets.get("openai") is None


def test_models_need_a_key(client, secrets, monkeypatch):
    assert client.get("/api/models", params={"provider": "anthropic"}).status_code == 400

    secrets.set("anthropic", "sk")
    monkeypatch.setattr(
        api_module.llm, "list_models", lambda p, k: [{"id": "claude-opus-5-5", "name": "Opus"}]
    )

    assert client.get("/api/models", params={"provider": "anthropic"}).json() == {
        "models": [{"id": "claude-opus-5-5", "name": "Opus"}]
    }


# -- ask -----------------------------------------------------------------------------------------


def test_ask_without_provider_or_key_explains_why(client, secrets):
    assert sse(client.post("/api/ask", json={"question": "Frage"}))[-1] == (
        "error",
        {"code": "no_provider", "message": "no provider selected"},
    )

    client.put("/api/settings", json={"provider": "openai"})

    assert sse(client.post("/api/ask", json={"question": "Frage"}))[-1][1]["code"] == "no_key"


def test_ask_streams_sources_then_answer_and_saves_the_conversation(
    client, ingestor, secrets, make_pdf, monkeypatch
):
    upload(client, ("Golf.pdf", make_pdf(["Zum Reifenwechsel die Radmuttern lösen."]).read_bytes()))
    ingestor.process_next()
    configure_claude(client, secrets)
    calls = []

    def fake_stream(provider, model, key, question, hits, history, on_usage=None):
        calls.append({"key": key, "model": model, "question": question, "hits": hits, "history": history})
        yield "Lösen Sie "
        yield "die Radmuttern [1]."
        on_usage(make_usage("claude-opus-5-5", 5200, 640))

    monkeypatch.setattr(api_module.llm, "stream_answer", fake_stream)

    response = client.post("/api/ask", json={"question": "Wie wechsle ich den Reifen?"})

    assert response.headers["content-type"].startswith("text/event-stream")
    events = sse(response)
    assert [e for e, _ in events] == ["sources", "delta", "delta", "done"]
    sources = events[0][1]
    assert sources[0]["n"] == 1 and sources[0]["filename"] == "Golf.pdf" and sources[0]["page"] == 1
    assert "".join(d["text"] for e, d in events if e == "delta") == "Lösen Sie die Radmuttern [1]."
    done = events[-1][1]
    assert done["title"] == "Wie wechsle ich den Reifen?"
    assert calls[0]["key"] == "sk-ant" and calls[0]["model"] is None and calls[0]["history"] == []
    assert len(calls[0]["hits"]) == len(sources)

    sse(client.post("/api/ask", json={"question": "Und dann?", "conversation_id": done["conversation_id"]}))

    assert calls[1]["history"] == [
        {"role": "user", "content": "Wie wechsle ich den Reifen?"},
        {"role": "assistant", "content": "Lösen Sie die Radmuttern [1]."},
    ]
    conversation = client.get(f"/api/conversations/{done['conversation_id']}").json()
    assert [m["role"] for m in conversation["messages"]] == ["user", "assistant", "user", "assistant"]
    assert conversation["messages"][1]["sources"][0]["filename"] == "Golf.pdf"
    assert conversation["messages"][1]["usage"]["cost_usd"] == 0.0336


def test_ask_reports_provider_errors_after_partial_answer(client, secrets, monkeypatch):
    client.put("/api/settings", json={"provider": "openai", "model": "gpt-5-mini"})
    secrets.set("openai", "sk")

    def failing(*args, **kwargs):
        yield "Teil"
        raise LlmError("rate_limit", "429")

    monkeypatch.setattr(api_module.llm, "stream_answer", failing)

    events = sse(client.post("/api/ask", json={"question": "Frage"}))

    assert [e for e, _ in events] == ["sources", "delta", "error"]
    assert events[-1][1]["code"] == "rate_limit"


def test_ui_assets_get_web_content_types_even_if_the_os_registry_disagrees(make_client, static):
    import mimetypes

    mimetypes.add_type("text/plain", ".js")  # what some Windows registries report
    assets = static / "assets"
    assets.mkdir()
    for name in ("app.js", "pdf.worker.mjs", "app.css"):
        (assets / name).write_text("x")

    client = make_client(token_header=False)

    assert client.get("/assets/app.js").headers["content-type"].startswith("text/javascript")
    assert client.get("/assets/pdf.worker.mjs").headers["content-type"].startswith("text/javascript")
    assert client.get("/assets/app.css").headers["content-type"].startswith("text/css")


def zip_bytes(entries: dict[str, bytes]) -> bytes:
    import io
    import zipfile

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buffer.getvalue()


def test_uploaded_zip_adds_each_supported_file(client, ingestor, make_pdf):
    pdf = make_pdf(["Zum Reifenwechsel die Radmuttern lösen."]).read_bytes()
    data = zip_bytes({"Golf/Handbuch.pdf": pdf, "notiz.txt": b"Reifendruck 2,5 bar", "setup.exe": b"MZ"})

    results = upload(client, ("Auto.zip", data)).json()["results"]

    assert [(r["filename"], r.get("archive"), r.get("error")) for r in results] == [
        ("Handbuch.pdf", "Auto.zip", None),
        ("notiz.txt", "Auto.zip", None),
        ("setup.exe", "Auto.zip", "unsupported"),
    ]
    assert [d["filename"] for d in client.get("/api/documents").json()] == ["notiz.txt", "Handbuch.pdf"]
    while ingestor.process_next():
        pass
    hits = client.get("/api/search", params={"q": "Radmuttern"}).json()["results"]
    assert hits[0]["filename"] == "Handbuch.pdf"


def test_zip_content_already_in_the_library_is_a_duplicate(client):
    upload(client, ("notiz.txt", b"Reifendruck 2,5 bar"))

    [result] = upload(client, ("Auto.zip", zip_bytes({"kopie.txt": b"Reifendruck 2,5 bar"}))).json()[
        "results"
    ]

    assert (result["filename"], result["archive"], result["duplicate"]) == ("kopie.txt", "Auto.zip", True)


def test_damaged_zip_is_reported_once(client):
    assert upload(client, ("Auto.zip", b"PK\x03\x04 kaputt")).json()["results"] == [
        {"filename": "Auto.zip", "error": "unreadable"}
    ]
    assert client.get("/api/documents").json() == []


def folders_of(client):
    return {d["filename"]: d["folder"] for d in client.get("/api/documents").json()}


def test_files_from_a_dropped_folder_keep_their_folder(client):
    response = client.post(
        "/api/documents",
        files=[
            ("files", ("Handbuch.txt", b"Reifen")),
            ("files", ("Notiz.txt", b"Werkstatt")),
            ("files", ("lose.txt", b"x")),
        ],
        data={"paths": ["Auto Unterlagen/Golf/Handbuch.txt", "Auto Unterlagen/Notiz.txt", "lose.txt"]},
    )

    assert response.status_code == 200
    assert folders_of(client) == {
        "Handbuch.txt": "Auto Unterlagen/Golf",
        "Notiz.txt": "Auto Unterlagen",
        "lose.txt": "",
    }


def test_zip_contents_go_into_a_folder_named_after_the_zip(client):
    data = zip_bytes({"Golf/Handbuch.txt": b"Reifen", "Notiz.txt": b"Werkstatt"})

    client.post("/api/documents", files=[("files", ("Auto.zip", data))], data={"paths": ["Ablage/Auto.zip"]})

    assert folders_of(client) == {"Handbuch.txt": "Ablage/Auto/Golf", "Notiz.txt": "Ablage/Auto"}


def test_folder_paths_cannot_escape_or_smuggle_control_characters(client):
    client.post(
        "/api/documents", files=[("files", ("a.txt", b"x"))], data={"paths": ["../../etc/./\x00böse/a.txt"]}
    )

    assert folders_of(client) == {"a.txt": "etc/böse"}


def test_uploaded_email_and_its_attachments(client):
    from email.message import EmailMessage

    msg = EmailMessage()
    msg["Subject"] = "Termin Inspektion"
    msg.set_content("Ihr Termin ist am 12. März.")
    msg.add_attachment(b"Rechnung 389,50", maintype="text", subtype="plain", filename="Rechnung.txt")

    results = upload(client, ("Termin.eml", bytes(msg))).json()["results"]

    assert [(r["filename"], r.get("archive"), r.get("error")) for r in results] == [
        ("Termin.eml", None, None),
        ("Rechnung.txt", "Termin.eml", None),
    ]
    assert folders_of(client) == {"Termin.eml": "", "Rechnung.txt": "Termin"}


def test_delete_folder_removes_its_documents_and_subfolders(client):
    client.post(
        "/api/documents",
        files=[("files", ("a.txt", b"1")), ("files", ("b.txt", b"2")), ("files", ("c.txt", b"3"))],
        data={"paths": ["Auto/a.txt", "Auto/Golf/b.txt", "Autos/c.txt"]},
    )

    response = client.delete("/api/folders", params={"path": "Auto"})

    assert response.json()["deleted"] == 2
    assert folders_of(client) == {"c.txt": "Autos"}


# -- costs ---------------------------------------------------------------------------------------


def configure_claude(client, secrets):
    client.put("/api/settings", json={"provider": "anthropic"})
    secrets.set("anthropic", "sk-ant")


def test_answer_cost_is_reported_and_recorded(client, secrets, monkeypatch):
    configure_claude(client, secrets)

    def answering(*args, on_usage=None, **kwargs):
        yield "Antwort"
        on_usage(make_usage("claude-opus-5-5", 5200, 640))

    monkeypatch.setattr(api_module.llm, "stream_answer", answering)

    done = sse(client.post("/api/ask", json={"question": "Frage"}))[-1]

    assert done[0] == "done"
    assert done[1]["usage"] == {
        "input_tokens": 5200,
        "output_tokens": 640,
        "cost_usd": 0.0336,
        "estimated": False,
        "model": "claude-opus-5-5",
    }
    costs = client.get("/api/costs").json()
    assert costs["this_month_usd"] == 0.0336
    assert costs["currency"] == "USD"
    assert costs["limit_usd"] is None


def test_monthly_limit_stops_asking(client, library, secrets, monkeypatch):
    configure_claude(client, secrets)
    library.record_usage("answer", "anthropic", make_usage("claude-opus-5-5", 1_000_000, 0))
    assert client.put("/api/settings", json={"monthly_limit_usd": 3.5}).json()["monthly_limit_usd"] == 3.5
    monkeypatch.setattr(api_module.llm, "stream_answer", lambda *a, **k: pytest.fail("must not call the AI"))

    events = sse(client.post("/api/ask", json={"question": "Frage"}))

    assert events == [("error", {"code": "budget", "message": "monthly limit of 3.50 USD reached"})]


def test_monthly_limit_validation(client):
    assert client.put("/api/settings", json={"monthly_limit_usd": -1}).status_code == 422
    assert client.put("/api/settings", json={"monthly_limit_usd": None}).json()["monthly_limit_usd"] is None


# -- conversations -------------------------------------------------------------------------------


def answer_with(monkeypatch, text="Antwort"):
    def answering(*args, on_usage=None, **kwargs):
        yield text
        on_usage(make_usage("claude-opus-5-5", 1000, 100))

    monkeypatch.setattr(api_module.llm, "stream_answer", answering)


def test_conversations_can_be_listed_searched_opened_and_deleted(client, secrets, monkeypatch):
    configure_claude(client, secrets)
    answer_with(monkeypatch, "Zuerst die Radmuttern lösen.")
    tire = sse(client.post("/api/ask", json={"question": "Wie wechsle ich den Reifen?"}))[-1][1][
        "conversation_id"
    ]
    answer_with(monkeypatch, "5W-30.")
    oil = sse(client.post("/api/ask", json={"question": "Welches Öl?"}))[-1][1]["conversation_id"]

    listed = client.get("/api/conversations").json()["conversations"]
    assert [c["id"] for c in listed] == [oil, tire]
    found = client.get("/api/conversations", params={"q": "Radmuttern"}).json()["conversations"]
    assert [c["id"] for c in found] == [tire]
    assert client.get("/api/conversations/999").status_code == 404

    assert client.delete(f"/api/conversations/{tire}").status_code == 200
    assert [c["id"] for c in client.get("/api/conversations").json()["conversations"]] == [oil]
    assert client.delete("/api/conversations").status_code == 200
    assert client.get("/api/conversations").json() == {"conversations": []}


def test_nothing_is_saved_when_the_answer_fails(client, secrets, monkeypatch):
    configure_claude(client, secrets)

    def failing(*args, **kwargs):
        yield "Teil"
        raise LlmError("network", "offline")

    monkeypatch.setattr(api_module.llm, "stream_answer", failing)

    sse(client.post("/api/ask", json={"question": "Frage"}))

    assert client.get("/api/conversations").json() == {"conversations": []}


def test_answer_depth_controls_how_many_passages_are_read(client, library, secrets, monkeypatch):
    configure_claude(client, secrets)
    answer_with(monkeypatch)
    limits = []
    original = library.search
    monkeypatch.setattr(
        library, "search", lambda q, v, limit=20, **kw: (limits.append(limit), original(q, v, limit, **kw))[1]
    )

    assert client.get("/api/settings").json()["answer_depth"] == "normal"
    sse(client.post("/api/ask", json={"question": "Frage"}))
    client.put("/api/settings", json={"answer_depth": "thorough"})
    sse(client.post("/api/ask", json={"question": "Frage"}))

    assert limits == [12, 30]
    assert client.put("/api/settings", json={"answer_depth": "deep"}).status_code == 422


# -- export --------------------------------------------------------------------------------------


def test_answer_can_be_exported_as_pdf(make_client, secrets, opened, tmp_path, monkeypatch):
    client = make_client()
    configure_claude(client, secrets)
    answer_with(monkeypatch, "Radmuttern lösen.")
    conversation_id = sse(client.post("/api/ask", json={"question": "Reifen?"}))[-1][1]["conversation_id"]

    response = client.post(
        f"/api/conversations/{conversation_id}/export", json={"message": 1, "language": "de"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["filename"] == "Reifen.pdf"
    assert opened and opened[-1].name == "Reifen.pdf"
    assert opened[-1].read_bytes().startswith(b"%PDF")
    assert client.post(f"/api/conversations/{conversation_id}/export", json={"message": 0}).status_code == 400
    assert client.post("/api/conversations/999/export", json={}).status_code == 404


def test_search_hides_unrelated_meaning_only_matches(client, ingestor):
    upload(
        client,
        ("Golf.txt", b"Radmuttern loesen und Rad abnehmen."),
        ("Lasagne.txt", b"Lasagne im Ofen backen."),
    )
    while ingestor.process_next():
        pass

    hits = client.get("/api/search", params={"q": "Lasagne"}).json()["results"]

    assert [h["filename"] for h in hits] == ["Lasagne.txt"]


# -- pictures ------------------------------------------------------------------------------------


def figure_pdf_bytes(tmp_path, pages=2):
    from fpdf import FPDF
    from PIL import Image

    pdf = FPDF()
    pdf.set_font("Helvetica", size=12)
    for i in range(pages):
        pdf.add_page()
        pdf.multi_cell(0, 6, f"Seite {i + 1} mit einer Abbildung.")
        pdf.image(Image.new("RGB", (600, 400), (30, 90, 160)), x=30, y=40, w=150)
    path = tmp_path / "fig.pdf"
    pdf.output(str(path))
    return path.read_bytes()


def test_picture_settings_default_to_asking(client):
    settings = client.get("/api/settings").json()

    assert (settings["describe_pictures"], settings["picture_model"]) == ("ask", None)
    assert (
        client.put("/api/settings", json={"describe_pictures": "always"}).json()["describe_pictures"]
        == "always"
    )
    assert client.put("/api/settings", json={"describe_pictures": "sometimes"}).status_code == 422


def test_picture_estimate_describe_and_skip(client, ingestor, secrets, tmp_path):
    doc_id = upload(client, ("fig.pdf", figure_pdf_bytes(tmp_path))).json()["results"][0]["document"]["id"]
    ingestor.process_next()
    doc = next(d for d in client.get("/api/documents").json() if d["id"] == doc_id)
    assert (doc["pictures"], doc["pictures_status"]) == (2, "pending")

    assert client.post("/api/pictures/describe", json={"ids": [doc_id]}).json() == {"code": "no_provider"}
    configure_claude(client, secrets)
    estimate = client.get("/api/pictures/estimate", params={"ids": str(doc_id)}).json()
    assert (estimate["pictures"], estimate["model"], estimate["provider"]) == (
        2,
        "claude-haiku-5-5",
        "anthropic",
    )
    assert estimate["cost_usd"] > 0

    assert client.post("/api/pictures/describe", json={"ids": [doc_id]}).json() == {"queued": 1}
    assert (
        next(d for d in client.get("/api/documents").json() if d["id"] == doc_id)["pictures_status"]
        == "queued"
    )
    assert client.post("/api/pictures/skip", json={"ids": [doc_id]}).status_code == 204
    assert (
        next(d for d in client.get("/api/documents").json() if d["id"] == doc_id)["pictures_status"]
        == "skipped"
    )


def test_sidebar_width_is_remembered(client):
    assert client.get("/api/settings").json()["sidebar_width"] is None

    assert client.put("/api/settings", json={"sidebar_width": 340}).json()["sidebar_width"] == 340
    assert client.get("/api/settings").json()["sidebar_width"] == 340
    assert client.put("/api/settings", json={"sidebar_width": 50}).status_code == 422
    assert client.put("/api/settings", json={"sidebar_width": None}).json()["sidebar_width"] is None


def test_documents_and_folders_can_be_moved_and_renamed(client):
    client.post(
        "/api/documents",
        files=[("files", ("a.txt", b"1")), ("files", ("b.txt", b"2")), ("files", ("c.txt", b"3"))],
        data={"paths": ["Auto/a.txt", "Auto/Golf/b.txt", "c.txt"]},
    )
    doc_c = next(d for d in client.get("/api/documents").json() if d["filename"] == "c.txt")

    moved = client.patch(
        f"/api/documents/{doc_c['id']}", json={"folder": "Auto/../Belege"}
    )  # ".." is dropped
    assert moved.json()["folder"] == "Auto/Belege"
    assert client.post("/api/folders/move", json={"path": "Auto", "to": "Fahrzeuge/VW"}).json() == {
        "moved": 3
    }
    assert folders_of(client) == {
        "a.txt": "Fahrzeuge/VW",
        "b.txt": "Fahrzeuge/VW/Golf",
        "c.txt": "Fahrzeuge/VW/Belege",
    }

    assert (
        client.post("/api/folders/move", json={"path": "Fahrzeuge", "to": "Fahrzeuge/X"}).status_code == 400
    )
    assert client.post("/api/folders/move", json={"path": "", "to": "X"}).status_code == 400
    assert client.patch("/api/documents/999", json={"folder": "x"}).status_code == 404
    assert client.patch(f"/api/documents/{doc_c['id']}", json={"folder": ""}).json()["folder"] == ""


def test_pictures_default_to_the_small_model_unless_one_is_chosen(client, secrets, library):
    from fundus.pictures import estimate_cost

    configure_claude(client, secrets)
    doc = library.add_document("f.pdf", "pdf", sha256="f", size=1, stored_name="f.pdf")
    library.set_pictures(doc.id, 10, "pending")

    cheap = client.get("/api/pictures/estimate", params={"ids": str(doc.id)}).json()
    assert cheap["model"] == "claude-haiku-5-5"
    assert cheap["cost_usd"] == estimate_cost("claude-haiku-5-5", 10)[0]

    client.put("/api/settings", json={"picture_model": "claude-opus-5-5"})
    assert (
        client.get("/api/pictures/estimate", params={"ids": str(doc.id)}).json()["model"] == "claude-opus-5-5"
    )


def test_status_reports_picture_progress(client):
    pictures = client.get("/api/status").json()["pictures"]

    assert pictures == {
        "active": False,
        "done": 0,
        "total": 0,
        "documents": 0,
        "current": None,
        "cost_usd": 0,
    }


def test_opened_copies_are_marked_as_from_the_internet_and_removed_with_the_document(
    library, ingestor, embedder, secrets, static, tmp_path
):
    marked, opened = [], []
    app = api_module.create_app(
        library=library, ingestor=ingestor, embedder=embedder, secrets=secrets, token=TOKEN,
        allowed_hosts={"testserver"}, static_dir=static, open_file=opened.append, mark_file=marked.append,
        scratch_dir=tmp_path / "scratch", downloads_dir=tmp_path / "Downloads",
    )  # fmt: skip
    client = TestClient(app, headers={"X-Fundus-Token": TOKEN})
    doc_id = upload(client, ("rechnung‮fdp.html", b"<p>x</p>")).json()["results"][0]["document"]["id"]

    client.post(f"/api/documents/{doc_id}/open")

    assert marked == opened
    assert opened[0].name == "rechnungfdp.html"
    client.delete(f"/api/documents/{doc_id}")
    client.delete("/api/trash")
    assert not opened[0].exists()


def test_names_and_folders_from_uploads_and_zips_are_cleaned(client):
    upload(client, ("rechnung‮fdp.html", b"<p>x</p>"))
    upload(client, ("Paket.zip", zip_bytes({"z/../../‮evil\x07dir/..​/brief‮txt.html": b"<p>y</p>"})))

    names = folders_of(client)

    assert names["rechnungfdp.html"] == ""
    assert names["brieftxt.html"] == "Paket/z/evildir"


# -- hardening (security review) -----------------------------------------------------------------


def test_query_token_only_unlocks_viewing_files(make_client, make_pdf):
    client = make_client()
    doc_id = upload(client, ("a.pdf", make_pdf(["Text genug für eine Seite."]).read_bytes())).json()[
        "results"
    ][0]["document"]["id"]
    anonymous = make_client(token_header=False)

    assert anonymous.get(f"/api/documents/{doc_id}/file?token={TOKEN}").status_code == 200
    assert anonymous.post(f"/api/documents/{doc_id}/open?token={TOKEN}").status_code == 401
    assert (
        anonymous.post(f"/api/documents?token={TOKEN}", files=[("files", ("x.txt", b"x"))]).status_code == 401
    )


def test_security_headers_on_every_response(make_client):
    client = make_client(token_header=False)

    for response in (client.get("/"), client.get("/api/status")):
        assert "default-src 'self'" in response.headers["content-security-policy"]
        assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "no-referrer"


def test_only_pdfs_and_images_are_served_inline(client, make_pdf):
    pdf = upload(client, ("a.pdf", make_pdf(["Text genug für eine Seite."]).read_bytes())).json()["results"][
        0
    ]
    html = upload(client, ("b.html", b"<script>alert(1)</script>")).json()["results"][0]

    inline = client.get(f"/api/documents/{pdf['document']['id']}/file")
    download = client.get(f"/api/documents/{html['document']['id']}/file")

    assert inline.headers["content-disposition"].startswith("inline")
    assert download.headers["content-disposition"].startswith("attachment")
    assert "sandbox" in download.headers["content-security-policy"]
    assert not download.headers["content-type"].startswith("text/html")


def test_key_check_errors_do_not_echo_provider_text(client, monkeypatch):
    def reject(provider, key):
        raise LlmError("auth", "Incorrect API key provided: sk-pro***cret")

    monkeypatch.setattr(api_module.llm, "check_key", reject)

    body = client.put("/api/settings/key", json={"provider": "openai", "key": "sk-pro-secret"}).json()

    assert body["code"] == "auth"
    assert "sk-" not in str(body)


def test_failed_documents_can_be_retried(client, library):
    doc_id = upload(client, ("a.txt", b"Text")).json()["results"][0]["document"]["id"]
    library.set_status(doc_id, "error", error="internal")

    assert client.post(f"/api/documents/{doc_id}/retry").json()["status"] == "queued"
    assert client.post("/api/documents/999/retry").status_code == 404
