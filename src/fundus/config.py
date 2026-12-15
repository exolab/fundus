import os
import sys
from pathlib import Path

from platformdirs import user_data_dir

APP_NAME = "Fundus"


def default_data_dir() -> Path:
    return Path(user_data_dir(APP_NAME, appauthor=False, roaming=False))


def data_dir() -> Path:
    path = Path(os.environ["FUNDUS_DATA_DIR"]) if os.environ.get("FUNDUS_DATA_DIR") else default_data_dir()
    return make_private(path)


def make_private(path: Path) -> Path:
    """Create the directory readable only by the user (matters on Linux; Windows uses per-user ACLs)."""
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name != "nt":
        os.chmod(path, 0o700)
    return path


def files_dir() -> Path:
    path = data_dir() / "files"
    path.mkdir(exist_ok=True)
    return path


def logs_dir() -> Path:
    path = data_dir() / "logs"
    path.mkdir(exist_ok=True)
    return path


def resource_root() -> Path:
    """Where bundled resources live: the PyInstaller bundle, or the repo root in development."""
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent.parent.parent


def model_dir() -> Path:
    if os.environ.get("FUNDUS_MODEL_DIR"):
        return Path(os.environ["FUNDUS_MODEL_DIR"])
    return resource_root() / "models" / "e5-small"


def static_dir() -> Path:
    if getattr(sys, "frozen", False):
        return resource_root() / "fundus" / "static"
    return Path(__file__).resolve().parent / "static"
