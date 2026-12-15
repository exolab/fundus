"""Desktop entry point: local API server on a random loopback port, shown in a native window."""

import argparse
import json
import logging
import logging.handlers
import os
import secrets as secrets_module
import shutil
import socket
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from . import __version__, config

log = logging.getLogger("fundus")


@dataclass
class Services:
    data_dir: Path
    library: object
    ingestor: object
    embedder: object
    secrets: object
    scratch_dir: Path
    pictures: object = None


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="fundus", description="Search and ask your documents.")
    parser.add_argument("--headless", action="store_true", help="run only the local server (development)")
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--token", default=None)
    parser.add_argument("--data-dir", default=None)
    parser.add_argument("--selftest", metavar="REPORT.json", default=None, help="check the bundle and exit")
    # macOS passes -psn_* when launched from Finder on older systems; ignore unknown arguments.
    args, _ = parser.parse_known_args(argv)
    return args


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class InstanceLock:
    """Advisory lock on a file in the data directory; released automatically if the process dies."""

    def __init__(self, path: Path):
        self.path = path
        self._handle = None

    def acquire(self) -> bool:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        handle = open(self.path, "a+")  # noqa: SIM115 - kept open for the lifetime of the lock
        try:
            if sys.platform == "win32":
                import msvcrt

                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            handle.close()
            return False
        self._handle = handle
        return True

    def release(self):
        if self._handle is None:
            return
        try:
            if sys.platform == "win32":
                import msvcrt

                self._handle.seek(0)
                msvcrt.locking(self._handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(self._handle.fileno(), fcntl.LOCK_UN)
        finally:
            self._handle.close()
            self._handle = None


def setup_logging(data_dir: Path):
    logs = data_dir / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    handlers: list[logging.Handler] = [
        logging.handlers.RotatingFileHandler(
            logs / "fundus.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8"
        )
    ]
    if sys.stderr is not None:  # windowed apps on Windows have no console
        handlers.append(logging.StreamHandler())
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=handlers,
        force=True,
    )


def build_services(data_dir: Path, embedder=None, ocr=None, secrets=None) -> Services:
    from .describer import PictureWorker
    from .embed import E5Embedder
    from .extract.ocr import RapidOcr
    from .ingest import Ingestor
    from .keys import KeyringSecrets
    from .library import Library

    config.make_private(data_dir)
    files = data_dir / "files"
    files.mkdir(exist_ok=True)
    scratch = data_dir / "open"
    shutil.rmtree(scratch, ignore_errors=True)

    embedder = embedder or E5Embedder(config.model_dir())
    library = Library(data_dir / "fundus.db", embedder_name=embedder.name, dim=embedder.dim)
    secrets = secrets or KeyringSecrets()
    ingestor = Ingestor(
        library, files, embedder, ocr or RapidOcr(), picture_mode=picture_mode(library, secrets)
    )
    pictures = PictureWorker(
        library, ingestor, embedder, make_describer(library, secrets), library.monthly_limit
    )
    return Services(data_dir, library, ingestor, embedder, secrets, scratch, pictures)


def picture_mode(library, secrets):
    """The describe_pictures setting; "always" only takes effect once a provider and key exist."""

    def mode() -> str:
        value = library.get_setting("describe_pictures") or "ask"
        provider = library.get_setting("provider")
        if value == "always" and (provider is None or secrets.get(provider) is None):
            return "ask"
        return value

    return mode


def make_describer(library, secrets):
    def describe(image, filename, page):
        from . import llm
        from .pictures import prepare_jpeg

        provider = library.get_setting("provider")
        if provider not in llm.PROVIDERS:
            raise llm.LlmError("no_provider")
        key = secrets.get(provider)
        if key is None:
            raise llm.LlmError("no_key")
        model = library.get_setting("picture_model") or llm.DEFAULT_PICTURE_MODELS[provider]
        language = "en" if library.get_setting("language") == "en" else "de"
        text, usage = llm.describe_picture(
            provider, model, key, prepare_jpeg(image), filename, page, language
        )
        return text, provider, usage

    return describe


def serve(services: Services, port: int, token: str):
    import uvicorn

    from .api import create_app

    app = create_app(
        library=services.library,
        ingestor=services.ingestor,
        embedder=services.embedder,
        secrets=services.secrets,
        token=token,
        allowed_hosts={f"127.0.0.1:{port}", f"localhost:{port}"},
        static_dir=config.static_dir(),
        scratch_dir=services.scratch_dir,
        pictures_worker=services.pictures,
    )
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host="127.0.0.1",
            port=port,
            loop="asyncio",
            http="h11",
            lifespan="off",
            log_config=None,
            access_log=False,
        )
    )
    thread = threading.Thread(target=server.run, name="fundus-server", daemon=True)
    thread.start()
    deadline = time.time() + 20
    while not server.started:
        if not thread.is_alive() or time.time() > deadline:
            raise RuntimeError(f"local server did not start on port {port}")
        time.sleep(0.02)
    server._fundus_thread = thread  # type: ignore[attr-defined]

    services.ingestor.start()
    if services.pictures is not None:
        services.pictures.start()

    def warm_up():
        if hasattr(services.embedder, "load"):
            services.embedder.load()
        try:
            services.library.reembed_messages(services.embedder)
        except Exception:
            log.exception("could not re-index saved conversations")

    threading.Thread(target=warm_up, name="fundus-warmup", daemon=True).start()
    log.info("Fundus %s serving on 127.0.0.1:%s, data in %s", __version__, port, services.data_dir)
    return server


def shutdown(services: Services, server):
    server.should_exit = True
    thread = getattr(server, "_fundus_thread", None)
    if thread is not None:
        thread.join(timeout=5)
    services.ingestor.stop()
    if services.pictures is not None:
        services.pictures.stop()
    services.library.release_interrupted()  # in case the worker did not stop in time
    services.library.close()


def install_fake_ai(args: argparse.Namespace) -> bool:
    """FUNDUS_FAKE_AI=1 with --headless: canned AI responses for UI development; never in the real app."""
    if not (args.headless and os.environ.get("FUNDUS_FAKE_AI") == "1"):
        return False
    from . import fake_ai

    fake_ai.install()
    log.warning("FAKE AI active: answers and picture descriptions are canned test data")
    return True


def secrets_for(args: argparse.Namespace):
    """Headless runs are development sessions: keep test keys out of the real credential store."""
    from .keys import KeyringSecrets, MemorySecrets

    if args.headless and not os.environ.get("FUNDUS_REAL_KEYCHAIN"):
        return MemorySecrets()
    return KeyringSecrets()


def selftest(data_dir: Path) -> dict[str, str]:
    """Exercise every bundled component once; used by CI on the packaged app and for support."""
    import tempfile

    import numpy as np

    results: dict[str, str] = {}

    def check(name, fn):
        try:
            fn()
            results[name] = "ok"
        except Exception as exc:  # report, never raise: the point is a complete diagnosis
            results[name] = f"error: {type(exc).__name__}: {exc}"

    def ui():
        if not (config.static_dir() / "index.html").exists():
            raise FileNotFoundError(config.static_dir() / "index.html")

    def database():
        from .library import Library

        with tempfile.TemporaryDirectory() as tmp:
            library = Library(Path(tmp) / "selftest.db", embedder_name="selftest", dim=4)
            try:
                library.search("probe", np.ones(4, dtype=np.float32), limit=1)
            finally:
                library.close()

    def embeddings():
        from .embed import E5Embedder

        vector = E5Embedder(config.model_dir()).embed_query("Reifenwechsel")
        if vector.shape != (E5Embedder.dim,):
            raise ValueError(f"unexpected shape {vector.shape}")

    def ocr():
        from PIL import Image, ImageDraw, ImageFont

        from .extract.ocr import RapidOcr

        image = Image.new("RGB", (900, 160), "white")
        ImageDraw.Draw(image).text(
            (30, 40), "FUNDUS 2468", fill="black", font=ImageFont.load_default(size=64)
        )
        text = RapidOcr().read(image)
        if "2468" not in text:
            raise ValueError(f"OCR read {text!r}")

    def pdf():
        import pypdfium2 as pdfium

        document = pdfium.PdfDocument.new()
        document.new_page(200, 200)
        if len(document) != 1:
            raise ValueError("pdfium could not create a page")
        document.close()

    def export():
        from .export import conversation_pdf

        conversation = {
            "title": "Selbsttest",
            "updated_at": "2026-01-01T00:00:00+00:00",
            "messages": [
                {"role": "user", "content": "Größe?"},
                {
                    "role": "assistant",
                    "content": "1. **205/55** [1]",
                    "sources": [{"n": 1, "filename": "a.pdf"}],
                },
            ],
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = conversation_pdf(conversation, None, Path(tmp), language="de")
            if not path.read_bytes().startswith(b"%PDF"):
                raise ValueError("not a PDF")

    def credential_store():
        import keyring

        service, user = "Fundus-selftest", "probe"
        keyring.set_password(service, user, "ok")
        try:
            if keyring.get_password(service, user) != "ok":
                raise ValueError("stored value not read back")
        finally:
            keyring.delete_password(service, user)

    for name, fn in (
        ("ui", ui),
        ("database", database),
        ("embeddings", embeddings),
        ("ocr", ocr),
        ("pdf", pdf),
        ("export", export),
        ("keyring", credential_store),
    ):
        check(name, fn)
    return results


def notify_already_running():
    message = "Fundus ist bereits geöffnet. / Fundus is already open."
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, message, "Fundus", 0x40)
    elif sys.platform == "darwin":
        subprocess.run(["osascript", "-e", f'display dialog "{message}" buttons {{"OK"}}'], check=False)


def run_window(url: str):
    import webview

    webview.create_window("Fundus", url, width=1280, height=840, min_size=(1000, 700), text_select=True)
    # On Windows insist on Edge WebView2; the legacy IE engine cannot run the UI.
    gui = "edgechromium" if sys.platform == "win32" else None
    webview.start(gui=gui, debug=os.environ.get("FUNDUS_DEBUG") == "1")


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])
    data = Path(args.data_dir) if args.data_dir else config.data_dir()
    setup_logging(data)

    if args.selftest:
        results = selftest(data)
        Path(args.selftest).write_text(json.dumps(results, indent=2), encoding="utf-8")
        log.info("selftest: %s", results)
        return 0 if all(v == "ok" for v in results.values()) else 1

    lock = None
    if not args.headless:
        lock = InstanceLock(data / "fundus.lock")
        if not lock.acquire():
            notify_already_running()
            return 0

    install_fake_ai(args)
    services = build_services(data, secrets=secrets_for(args))
    port = args.port or find_free_port()
    token = args.token or secrets_module.token_urlsafe(32)
    server = serve(services, port, token)
    url = f"http://127.0.0.1:{port}/#token={token}"
    try:
        if args.headless:
            print(f"Fundus API on http://127.0.0.1:{port}  (token: {token})", flush=True)
            threading.Event().wait()
        else:
            run_window(url)
    except KeyboardInterrupt:
        pass
    except Exception:
        log.exception("window failed")
        raise
    finally:
        shutdown(services, server)
        if lock is not None:
            lock.release()
    return 0
