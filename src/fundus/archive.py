"""Unpack uploaded zip files into the documents inside them, with limits against zip bombs."""

import io
import zipfile
import zlib
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import BinaryIO

ARCHIVE_EXTENSIONS = {".zip"}
MAX_DEPTH = 3
MAX_ENTRIES = 5000
MAX_TOTAL_BYTES = 4 * 1024**3
MAX_MEMBER_BYTES = 1024**3
SEPARATOR = " › "

JUNK_NAMES = {"thumbs.db", "desktop.ini"}


class ArchiveError(Exception):
    """code: unreadable | too_large | empty_archive"""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code


@dataclass
class Member:
    name: str
    archive: str
    data: bytes | None = None
    error: str | None = None  # unsupported | encrypted | unreadable | too_large | empty_archive


def is_archive(filename: str) -> bool:
    return PurePosixPath(filename).suffix.lower() in ARCHIVE_EXTENSIONS


def _is_junk(info: zipfile.ZipInfo) -> bool:
    if info.is_dir():
        return True
    path = PurePosixPath(info.filename)
    return (
        "__MACOSX" in path.parts
        or path.name.startswith(".")
        or path.name.lower() in JUNK_NAMES
        or not path.name
    )


def iter_members(
    fileobj: BinaryIO, archive_name: str, wanted: Callable[[str], bool], depth: int = 1
) -> Iterator[Member]:
    """Yield the files in a zip: data for wanted files, an error code for the others.

    Raises ArchiveError for problems with the archive as a whole; all limits are checked
    against the central directory before anything is decompressed.
    """
    try:
        zf = zipfile.ZipFile(fileobj)
    except (zipfile.BadZipFile, OSError, ValueError) as exc:
        raise ArchiveError("unreadable", str(exc)) from exc

    with zf:
        infos = [i for i in zf.infolist() if not _is_junk(i)]
        if not infos:
            raise ArchiveError("empty_archive")
        if len(infos) > MAX_ENTRIES:
            raise ArchiveError("too_large", f"{len(infos)} entries")
        if sum(i.file_size for i in infos) > MAX_TOTAL_BYTES:
            raise ArchiveError("too_large", "unpacked size")

        for info in infos:
            name = PurePosixPath(info.filename).name
            nested = is_archive(name)
            if not nested and not wanted(name):
                yield Member(name, archive_name, error="unsupported")
            elif info.flag_bits & 0x1:
                yield Member(name, archive_name, error="encrypted")
            elif info.file_size > MAX_MEMBER_BYTES or (nested and depth >= MAX_DEPTH):
                yield Member(name, archive_name, error="too_large")
            else:
                try:
                    data = zf.read(info)
                except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, RuntimeError):
                    yield Member(name, archive_name, error="unreadable")
                    continue
                if not nested:
                    yield Member(name, archive_name, data=data)
                    continue
                label = f"{archive_name}{SEPARATOR}{name}"
                try:
                    yield from iter_members(io.BytesIO(data), label, wanted, depth + 1)
                except ArchiveError as exc:
                    yield Member(name, archive_name, error=exc.code)
