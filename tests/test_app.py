import json
import socket
import urllib.error
import urllib.request

import pytest

from fundus import app as desktop
from fundus.keys import MemorySecrets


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


def test_headless_development_mode_keeps_keys_out_of_the_real_keychain(monkeypatch):
    from fundus.keys import KeyringSecrets

    monkeypatch.delenv("FUNDUS_REAL_KEYCHAIN", raising=False)

    assert isinstance(desktop.secrets_for(desktop.parse_args(["--headless"])), MemorySecrets)
    assert isinstance(desktop.secrets_for(desktop.parse_args([])), KeyringSecrets)
