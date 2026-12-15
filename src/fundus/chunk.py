"""Split extracted sections into passages small enough to embed and to quote as a source."""

import re
from dataclasses import dataclass

from .extract import Section

TARGET_CHARS = 1200
OVERLAP_CHARS = 200

_SENTENCE_END = re.compile(r"(?<=[.!?:;])\s+")


@dataclass
class Chunk:
    text: str
    page: int | None = None
    location: str = ""


def normalize_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"([^\W\d_])-\n([a-zäöüß])", r"\1\2", text)
    text = re.sub(r"([^\W\d_])-\n(?=[^\W\d_])", r"\1-", text)
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _units(text: str, limit: int) -> list[tuple[str, str]]:
    """Break text into (separator_before, piece) units, each at most `limit` chars."""
    units: list[tuple[str, str]] = []
    for p_index, paragraph in enumerate(text.split("\n\n")):
        for l_index, line in enumerate(paragraph.split("\n")):
            sep = "\n\n" if p_index and not l_index else "\n" if l_index else ""
            for s_index, sentence in enumerate(_SENTENCE_END.split(line)):
                if not sentence:
                    continue
                for w_index, piece in enumerate(_hard_split(sentence, limit)):
                    units.append((sep if not s_index and not w_index else " ", piece))
    if units:
        units[0] = ("", units[0][1])
    return units


def _hard_split(sentence: str, limit: int) -> list[str]:
    if len(sentence) <= limit:
        return [sentence]
    pieces, current = [], ""
    for word in sentence.split(" "):
        while len(word) > limit:
            if current:
                pieces.append(current)
                current = ""
            pieces.append(word[:limit])
            word = word[limit:]
        candidate = f"{current} {word}" if current else word
        if len(candidate) > limit:
            pieces.append(current)
            current = word
        else:
            current = candidate
    if current:
        pieces.append(current)
    return pieces


def _join(units: list[tuple[str, str]]) -> str:
    return "".join(sep + piece for sep, piece in units).strip()


def _split_section(text: str, target: int, overlap: int) -> list[str]:
    units = _units(text, target)
    chunks: list[str] = []
    current: list[tuple[str, str]] = []
    for unit in units:
        if current and len(_join([*current, unit])) > target:
            chunks.append(_join(current))
            carried: list[tuple[str, str]] = []
            for previous in reversed(current):
                if len(_join([previous, *carried, unit])) > min(overlap, target - len(unit[1]) - 1):
                    break
                carried.insert(0, previous)
            current = [*carried, unit]
        else:
            current.append(unit)
    if current:
        chunks.append(_join(current))
    return [c for c in chunks if c]


def chunk_sections(
    sections: list[Section], target: int = TARGET_CHARS, overlap: int = OVERLAP_CHARS
) -> list[Chunk]:
    chunks = []
    for section in sections:
        text = normalize_text(section.text)
        if not text:
            continue
        for piece in _split_section(text, target, overlap):
            chunks.append(Chunk(text=piece, page=section.page, location=section.location))
    return chunks
