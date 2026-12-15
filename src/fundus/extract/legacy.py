"""Word 97–2003 (.doc): text from the piece table, per [MS-DOC]."""

import re
import struct
from pathlib import Path

from . import Extraction, ExtractionError, Section

FIB_FLAGS = 0x000A
FLAG_ENCRYPTED = 0x0100
FLAG_TABLE_1 = 0x0200
FIB_FC_CLX = 0x01A2  # FibRgFcLcb97.fcClx / lcbClx
COMPRESSED = 0x40000000
MAX_DOC_CHARS = 50_000_000  # piece lengths are file-controlled; never build more text than this

# Field codes: \x13 instruction \x14 result \x15 — keep the result, drop the instruction.
_FIELD_WITH_RESULT = re.compile(r"\x13[^\x13\x14\x15]*\x14([^\x13\x15]*)\x15")
_FIELD_WITHOUT_RESULT = re.compile(r"\x13[^\x13\x15]*\x15")
_CONTROL = re.compile(r"[\x00-\x08\x0e-\x1d]")


def _pieces(word: bytes, table: bytes) -> str:
    fc_clx, lcb_clx = struct.unpack_from("<II", word, FIB_FC_CLX)
    clx = table[fc_clx : fc_clx + lcb_clx]
    i = 0
    while i < len(clx) and clx[i] == 0x01:  # Prc entries (formatting) precede the piece table
        i += 3 + struct.unpack_from("<H", clx, i + 1)[0]
    if i >= len(clx) or clx[i] != 0x02:
        raise ExtractionError("unreadable", "no piece table")
    lcb = struct.unpack_from("<I", clx, i + 1)[0]
    plc = clx[i + 5 : i + 5 + lcb]
    count = (lcb - 4) // 12
    cps = struct.unpack_from(f"<{count + 1}I", plc, 0)
    text, total = [], 0
    for k in range(count):
        fc = struct.unpack_from("<I", plc, 4 * (count + 1) + 8 * k + 2)[0]
        length = max(0, min(cps[k + 1] - cps[k], MAX_DOC_CHARS - total))
        if fc & COMPRESSED:
            start = (fc & ~COMPRESSED) // 2
            piece = word[start : start + length].decode("cp1252", errors="replace")
        else:
            piece = word[fc : fc + 2 * length].decode("utf-16-le", errors="replace")
        text.append(piece)
        total += len(piece)
        if total >= MAX_DOC_CHARS:
            break
    return "".join(text)


def clean(text: str) -> str:
    for _ in range(3):  # nested fields
        text = _FIELD_WITH_RESULT.sub(r"\1", text)
    text = _FIELD_WITHOUT_RESULT.sub("", text)
    text = text.replace("\r", "\n").replace("\x0b", "\n").replace("\x0c", "\n").replace("\x07", "\t")
    text = text.replace("\x1e", "-").replace("\x1f", "")
    return _CONTROL.sub("", text)


def extract_doc(path: Path) -> Extraction:
    import olefile

    if not olefile.isOleFile(str(path)):
        raise ExtractionError("unreadable", "not a Word 97-2003 file")
    with olefile.OleFileIO(str(path)) as ole:
        word = ole.openstream("WordDocument").read()
        flags = struct.unpack_from("<H", word, FIB_FLAGS)[0]
        if flags & FLAG_ENCRYPTED:
            raise ExtractionError("encrypted")
        table = ole.openstream("1Table" if flags & FLAG_TABLE_1 else "0Table").read()
    lines = [line.strip() for line in clean(_pieces(word, table)).split("\n")]
    text = "\n".join(line for line in lines if line)
    return Extraction(kind="docx", pages=None, sections=[Section(text=text)])
