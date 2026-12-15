"""Download the embedding model into models/ (bundled into the app at build time).

intfloat/multilingual-e5-small (MIT), dynamically int8-quantized ONNX export from the
model's own repository, pinned to a revision and checked by SHA-256.
"""

import hashlib
import sys
import urllib.request
from pathlib import Path

REPO = "intfloat/multilingual-e5-small"
REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
FILES = {
    # target name: (path in repo, sha256)
    "model.onnx": (
        "onnx/model_qint8_avx512_vnni.onnx",
        "dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88",
    ),
    "tokenizer.json": (
        "onnx/tokenizer.json",
        "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
    ),
}
TARGET = Path(__file__).resolve().parent.parent / "models" / "e5-small"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> int:
    TARGET.mkdir(parents=True, exist_ok=True)
    for name, (repo_path, expected) in FILES.items():
        target = TARGET / name
        if target.exists() and sha256(target) == expected:
            print(f"ok       {name}")
            continue
        url = f"https://huggingface.co/{REPO}/resolve/{REVISION}/{repo_path}"
        print(f"download {name} <- {url}")
        tmp = target.with_suffix(".part")
        urllib.request.urlretrieve(url, tmp)
        actual = sha256(tmp)
        if actual != expected:
            tmp.unlink()
            print(f"checksum mismatch for {name}: {actual}", file=sys.stderr)
            return 1
        tmp.replace(target)
    return 0


if __name__ == "__main__":
    sys.exit(main())
