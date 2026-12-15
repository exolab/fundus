"""Handing documents to the operating system safely."""

import logging
import os
import re
import subprocess
import sys
import time
import unicodedata
from pathlib import Path

log = logging.getLogger(__name__)

_WINDOWS_INVALID = re.compile(r'[<>:"/\\|?*]')
_RESERVED = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def safe_filename(name: str) -> str:
    """A file name safe on every OS: no control or format characters (e.g. right-to-left overrides
    that disguise an extension), no characters Windows forbids, no reserved device names."""
    cleaned = "".join(ch for ch in name if unicodedata.category(ch)[0] != "C")
    cleaned = _WINDOWS_INVALID.sub("_", cleaned).strip().rstrip(". ")
    if not cleaned:
        return "Dokument"
    if cleaned.split(".")[0].upper() in _RESERVED:
        cleaned = f"_{cleaned}"
    return cleaned


def mark_from_internet(path: Path, platform: str = sys.platform, run=subprocess.run):
    """Mark a copy as coming from the internet, as browsers and mail apps do, so Office opens it in
    Protected View and macOS Gatekeeper treats it as downloaded. Failures never block opening."""
    try:
        if platform == "win32":
            # newline="" keeps the CRLFs as written; text mode on Windows would turn them into CR CR LF.
            with open(f"{path}:Zone.Identifier", "w", encoding="ascii", newline="") as stream:
                stream.write("[ZoneTransfer]\r\nZoneId=3\r\n")
        elif platform == "darwin":
            run(["xattr", "-w", "com.apple.quarantine", f"0081;{int(time.time()):x};Fundus;", str(path)],
                check=False, capture_output=True)  # fmt: skip
    except OSError:
        log.warning("could not mark %s as downloaded", path.name, exc_info=True)


def open_with_os(path: Path):
    if sys.platform == "darwin":
        subprocess.run(["open", str(path)], check=False)
    elif sys.platform == "win32":
        os.startfile(str(path))  # type: ignore[attr-defined]
    else:
        subprocess.run(["xdg-open", str(path)], check=False)
