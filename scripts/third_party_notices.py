"""Write THIRD_PARTY_NOTICES.md (an overview) and THIRD_PARTY_LICENSES.txt (the full license texts).

Redistributing the app's bundled components requires shipping their license texts and notices, not
just their names. Python packages contribute the license files they ship (dist-info/licenses and
LICENSE/NOTICE/COPYING files in the package); JavaScript packages bundled into the UI contribute the
files from node_modules; models and the Python runtime are added explicitly.
Run after `npm ci` in frontend/: uv run python scripts/third_party_notices.py
"""

import hashlib
import importlib.metadata as metadata
import platform
import subprocess
import sys
import sysconfig
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent

OTHER_COMPONENTS = [
    ("Python", "3.12", "PSF-2.0", "https://www.python.org/"),
    ("SQLite", "bundled with Python", "Public Domain", "https://sqlite.org/"),
    ("PDFium (via pypdfium2)", "", "BSD-3-Clause / Apache-2.0", "https://pdfium.googlesource.com/pdfium/"),
    ("libheif, libde265 (via pi-heif; separate shared libraries, replaceable)", "", "LGPL-3.0",
     "https://github.com/strukturag/libheif"),
    ("multilingual-e5-small (embedding model, int8 ONNX)", "", "MIT", "https://huggingface.co/intfloat/multilingual-e5-small"),
    ("PP-OCRv6 detection/recognition models (via RapidOCR)", "", "Apache-2.0", "https://github.com/RapidAI/RapidOCR"),
    ("React, React DOM", "", "MIT", "https://react.dev/"),
    ("pdf.js (pdfjs-dist)", "", "Apache-2.0", "https://github.com/mozilla/pdf.js"),
    ("Lexend (font)", "", "OFL-1.1", "https://fonts.google.com/specimen/Lexend"),
    ("Literata (font)", "", "OFL-1.1", "https://fonts.google.com/specimen/Literata"),
    ("Microsoft Edge WebView2 bootstrapper (Windows installer only)", "", "Microsoft redistributable",
     "https://developer.microsoft.com/microsoft-edge/webview2/"),
]  # fmt: skip


def runtime_packages() -> list[str]:
    out = subprocess.run(
        ["uv", "export", "--no-dev", "--no-hashes", "--format", "requirements-txt", "--quiet"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    names = set()
    for line in out.splitlines():
        line = line.strip()
        if line and not line.startswith(("#", "-", ".")):
            names.add(line.split("==")[0].split(";")[0].strip())
    names.discard("fundus")
    return sorted(names, key=str.lower)


def license_of(md) -> str:
    expression = md.get("License-Expression")
    if expression:
        return expression
    classifiers = [
        c.split("::")[-1].strip() for c in md.get_all("Classifier") or [] if c.startswith("License ::")
    ]
    if classifiers:
        return ", ".join(dict.fromkeys(classifiers))
    return (md.get("License") or "see project").splitlines()[0][:80]


# JavaScript packages that end up in the built UI (react-dom pulls in scheduler).
BUNDLED_JS = [
    "react",
    "react-dom",
    "scheduler",
    "pdfjs-dist",
    "@fontsource-variable/lexend",
    "@fontsource-variable/literata",
]
LICENSE_MARKERS = ("LICEN", "COPYING", "NOTICE", "THIRDPARTYNOTICES")
# License texts a package requires but does not ship: pi-heif bundles libheif and libde265 (LGPL-3.0),
# whose terms require the LGPL and GPL texts to accompany copies. Official texts from gnu.org.
EXTRA_LICENSE_FILES = {"pi-heif": ["licenses/LGPL-3.0.txt", "licenses/GPL-3.0.txt"]}
MIT_TEXT = """\
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
USE OR OTHER DEALINGS IN THE SOFTWARE."""


def _is_license_file(path: PurePosixPath) -> bool:
    if path.suffix in (".py", ".pyc", ".pyi", ".so", ".dll", ".dylib"):
        return False
    if any(part.endswith(".dist-info") for part in path.parts) and "licenses" in path.parts:
        return True
    name = path.name.upper().replace("-", "").replace("_", "")
    return any(name.startswith(marker) for marker in LICENSE_MARKERS)


def _join(files: list[tuple[str, str]]) -> str:
    seen, parts = set(), []
    for label, text in files:
        digest = hashlib.sha256(text.encode()).hexdigest()
        if digest not in seen:
            seen.add(digest)
            parts.append(f"--- {label} ---\n{text.strip()}")
    return "\n\n".join(parts)


def python_license_texts(names: list[str]) -> list[tuple[str, str]]:
    out = []
    for name in names:
        try:
            dist = metadata.distribution(name)
        except metadata.PackageNotFoundError:
            out.append((name, "(platform-specific package, not installed where this file was generated)"))
            continue
        files = []
        for path in dist.files or []:
            if _is_license_file(PurePosixPath(str(path))):
                try:
                    files.append(
                        (str(path), dist.locate_file(path).read_text(encoding="utf-8", errors="replace"))
                    )
                except OSError:
                    continue
        for extra in EXTRA_LICENSE_FILES.get(name, []):
            files.append((extra, (ROOT / extra).read_text(encoding="utf-8")))
        out.append((name, _join(files) or f"(no license file shipped; license: {license_of(dist.metadata)})"))
    return out


def python_runtime_license() -> tuple[str, str]:
    # macOS/Linux builds keep it next to the standard library, Windows builds in the install root.
    candidates = [
        Path(sysconfig.get_paths()["stdlib"]) / "LICENSE.txt",
        Path(sys.base_prefix) / "LICENSE.txt",
        Path(sys.base_prefix) / "LICENSE",
    ]
    path = next((c for c in candidates if c.is_file()), None)
    if path is None:
        raise SystemExit(f"Python's LICENSE file not found in {[str(c) for c in candidates]}")
    return f"Python {platform.python_version()}", path.read_text(encoding="utf-8", errors="replace")


def model_license_texts() -> list[tuple[str, str]]:
    e5 = (
        "MIT License\n\nThe model card of intfloat/multilingual-e5-small "
        "(https://huggingface.co/intfloat/multilingual-e5-small) declares license: mit; the repository "
        "publishes no separate copyright notice.\n\n" + MIT_TEXT
    )
    ocr = "Covered by RapidOCR's MODEL_LICENSES.md and LICENSE (Apache-2.0), included under rapidocr above."
    return [("multilingual-e5-small (embedding model)", e5), ("PP-OCRv6 models (via RapidOCR)", ocr)]


def js_license_texts(node_modules: Path) -> list[tuple[str, str]]:
    if not node_modules.is_dir():
        raise SystemExit(f"{node_modules} is missing: run `npm ci` in frontend/ first")
    out = []
    for package in BUNDLED_JS:
        folder = node_modules / package
        files = [
            (f"{package}/{f.name}", f.read_text(encoding="utf-8", errors="replace"))
            for f in sorted(folder.iterdir())
            if f.is_file() and _is_license_file(PurePosixPath(f.name))
        ]
        out.append((package, _join(files) or "(no license file in the package)"))
    return out


def write_license_texts(path: Path, python_names: list[str]):
    sections = [python_runtime_license(), *python_license_texts(python_names)]
    sections += js_license_texts(ROOT / "frontend" / "node_modules")
    sections += model_license_texts()
    header = (
        "Third-party licenses of the components bundled in the Fundus desktop app.\n"
        "Fundus itself is licensed under the Apache License 2.0 (LICENSE). Generated by "
        "scripts/third_party_notices.py.\n"
    )
    body = "\n\n".join(f"{'=' * 78}\n{name}\n{'=' * 78}\n{text.strip()}" for name, text in sections)
    path.write_text(header + "\n" + body + "\n", encoding="utf-8")


def main() -> int:
    rows = []
    for name in runtime_packages():
        try:
            md = metadata.metadata(name)
        except metadata.PackageNotFoundError:
            rows.append((name, "", "see project (platform-specific, not installed here)", ""))
            continue
        url = md.get("Home-page") or next(
            (u.split(",", 1)[1].strip() for u in md.get_all("Project-URL") or [] if "," in u), ""
        )
        rows.append((name, md.get("Version") or "", license_of(md), url))

    lines = [
        "# Third-party notices",
        "",
        "Fundus is licensed under the Apache License 2.0 (see LICENSE). The desktop app bundles the",
        "following third-party components, each under its own license; the full license texts ship with",
        "the app as THIRD_PARTY_LICENSES.txt. Generated by `scripts/third_party_notices.py`.",
        "",
        "## Python packages",
        "",
        "| Package | Version | License | Project |",
        "|---|---|---|---|",
        *[f"| {n} | {v} | {lic} | {u} |" for n, v, lic, u in rows],
        "",
        "## Other components",
        "",
        "| Component | Version | License | Project |",
        "|---|---|---|---|",
        *[f"| {n} | {v} | {lic} | {u} |" for n, v, lic, u in OTHER_COMPONENTS],
        "",
    ]
    (ROOT / "THIRD_PARTY_NOTICES.md").write_text("\n".join(lines), encoding="utf-8")
    write_license_texts(ROOT / "THIRD_PARTY_LICENSES.txt", runtime_packages())
    print(f"wrote THIRD_PARTY_NOTICES.md and THIRD_PARTY_LICENSES.txt ({len(rows)} Python packages)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
