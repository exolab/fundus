import json
import socket
import urllib.error
import urllib.request

import pytest

from fundus import app as desktop
from fundus.keys import MemorySecrets
from fundus.library import Hit


def test_free_port_is_bindable_on_loopback():
    port = desktop.find_free_port()

    with socket.socket() as s:
        s.bind(("127.0.0.1", port))


def test_only_one_instance_holds_the_lock(tmp_path):
    first = desktop.InstanceLock(tmp_path / "fundus.lock")
    second = desktop.InstanceLock(tmp_path / "fundus.lock")

    assert first.acquire() is True
    assert second.acquire() is False

    first.release()
    assert second.acquire() is True
    second.release()


def test_parse_args_defaults_to_desktop_mode():
    args = desktop.parse_args([])

    assert (args.headless, args.port, args.token) == (False, None, None)
    assert desktop.parse_args(["--headless", "--port", "8899", "--token", "dev"]).port == 8899


@pytest.fixture
def running(tmp_path, embedder, fake_ocr):
    services = desktop.build_services(
        tmp_path / "data", embedder=embedder, ocr=fake_ocr, secrets=MemorySecrets()
    )
    port = desktop.find_free_port()
    server = desktop.serve(services, port=port, token="tok")
    yield services, port
    desktop.shutdown(services, server)


def get(port, path, token="tok"):
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", headers={"X-Fundus-Token": token})
    with urllib.request.urlopen(request, timeout=5) as response:
        return response.status, json.loads(response.read())


def test_serve_answers_over_real_http_on_loopback(running):
    services, port = running

    status, body = get(port, "/api/status")

    assert status == 200
    assert body["documents"] == 0
    assert (services.data_dir / "fundus.db").exists()


def test_serve_rejects_requests_without_token(running):
    _, port = running

    with pytest.raises(urllib.error.HTTPError) as err:
        get(port, "/api/status", token="nope")

    assert err.value.code == 401


def test_build_services_clears_leftover_opened_copies(tmp_path, embedder, fake_ocr):
    leftover = tmp_path / "data" / "open" / "1" / "alt.pdf"
    leftover.parent.mkdir(parents=True)
    leftover.write_text("x")

    services = desktop.build_services(
        tmp_path / "data", embedder=embedder, ocr=fake_ocr, secrets=MemorySecrets()
    )

    assert not leftover.exists()
    services.library.close()


@pytest.fixture
def memory_keyring(monkeypatch):
    import keyring

    store = {}
    monkeypatch.setattr(keyring, "set_password", lambda s, u, p: store.__setitem__((s, u), p))
    monkeypatch.setattr(keyring, "get_password", lambda s, u: store.get((s, u)))
    monkeypatch.setattr(keyring, "delete_password", lambda s, u: store.pop((s, u)))
    return store


@pytest.mark.slow
def test_selftest_checks_every_bundled_component(tmp_path, memory_keyring, monkeypatch):
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("<!doctype html>")
    monkeypatch.setattr(desktop.config, "static_dir", lambda: static)

    results = desktop.selftest(tmp_path / "data")

    assert results == {
        name: "ok" for name in ("ui", "database", "embeddings", "ocr", "pdf", "export", "keyring")
    }
    assert memory_keyring == {}


def test_selftest_reports_failures_without_raising(tmp_path, memory_keyring, monkeypatch):
    monkeypatch.setattr(desktop.config, "static_dir", lambda: tmp_path / "missing")
    monkeypatch.setattr(desktop.config, "model_dir", lambda: tmp_path / "no-model")

    results = desktop.selftest(tmp_path / "data")

    assert results["ui"].startswith("error")
    assert results["embeddings"].startswith("error")
    assert results["database"] == "ok"


def test_main_selftest_writes_report_and_exit_code(tmp_path, monkeypatch):
    report = tmp_path / "report.json"
    monkeypatch.setattr(desktop, "selftest", lambda data_dir: {"ui": "ok", "ocr": "error: boom"})

    code = desktop.main(["--selftest", str(report), "--data-dir", str(tmp_path / "d")])

    assert code == 1
    assert json.loads(report.read_text()) == {"ui": "ok", "ocr": "error: boom"}


def test_headless_development_mode_keeps_keys_out_of_the_real_keychain(monkeypatch):
    from fundus.keys import KeyringSecrets

    monkeypatch.delenv("FUNDUS_REAL_KEYCHAIN", raising=False)

    assert isinstance(desktop.secrets_for(desktop.parse_args(["--headless"])), MemorySecrets)
    assert isinstance(desktop.secrets_for(desktop.parse_args([])), KeyringSecrets)


def test_fake_ai_is_only_available_for_headless_development(monkeypatch):
    from fundus import llm

    original = llm.stream_answer
    for name in ("stream_answer", "check_key", "list_models", "describe_picture"):
        monkeypatch.setattr(llm, name, getattr(llm, name))  # restored after the test, whatever install() does
    monkeypatch.setenv("FUNDUS_FAKE_AI", "1")

    assert desktop.install_fake_ai(desktop.parse_args([])) is False
    assert llm.stream_answer is original

    assert desktop.install_fake_ai(desktop.parse_args(["--headless"])) is True
    seen = []
    hit = Hit(1, 1, "Golf.pdf", "pdf", 1, "", "Radmuttern", "Radmuttern lösen", 1.0)
    text = "".join(llm.stream_answer("anthropic", None, "k", "Frage", [hit], [], on_usage=seen.append))
    assert "[1]" in text and seen[0].model == "claude-opus-5-5"
    llm.check_key("anthropic", "anything")
    assert llm.describe_picture("anthropic", None, "k", b"x", "a.jpg", 1, "de")[0]


def test_describer_uses_the_small_picture_model_by_default(tmp_path, monkeypatch, embedder, fake_ocr):
    from PIL import Image

    from fundus import llm
    from fundus.costs import make_usage

    services = desktop.build_services(
        tmp_path / "d", embedder=embedder, ocr=fake_ocr, secrets=MemorySecrets()
    )
    services.library.set_setting("provider", "anthropic")
    services.library.set_setting("model", "claude-opus-5-5")
    services.secrets.set("anthropic", "sk")
    seen = []

    def fake_describe(provider, model, key, jpeg, filename, page, language, client=None):
        seen.append(model)
        return "Bild", make_usage(model, 10, 10)

    monkeypatch.setattr(llm, "describe_picture", fake_describe)
    describe = desktop.make_describer(services.library, services.secrets)

    describe(Image.new("RGB", (200, 200)), "a.jpg", None)
    services.library.set_setting("picture_model", "claude-sonnet-5-5")
    describe(Image.new("RGB", (200, 200)), "a.jpg", None)

    assert seen == ["claude-haiku-5-5", "claude-sonnet-5-5"]
    services.library.close()


def test_quitting_puts_the_document_being_read_back_in_the_queue(tmp_path, embedder, fake_ocr):
    services = desktop.build_services(
        tmp_path / "data", embedder=embedder, ocr=fake_ocr, secrets=MemorySecrets()
    )
    doc = services.library.add_document("a.pdf", "pdf", "sha", 1, "sha.pdf")
    services.library.start_processing(doc.id)

    class Server:
        should_exit = False

    desktop.shutdown(services, Server())

    assert services.library.get_document(doc.id).status == "queued"
    services.library.close()
