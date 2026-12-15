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
MAX_ATTACHMENTS = 500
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
    folder: str = ""  # directories inside the archive; nested archives add their own name


@dataclass
class Budget:
    """Shared by an archive and everything nested in it, so nesting cannot multiply the limits."""

    entries: int
    bytes: int

    @classmethod
    def fresh(cls) -> "Budget":
        return cls(MAX_ENTRIES, MAX_TOTAL_BYTES)

    def allows(self, size: int) -> bool:
        return self.entries > 0 and size <= self.bytes

    def spend(self, size: int):
        self.entries -= 1
        self.bytes -= size


def join_folder(*parts: str) -> str:
    return "/".join(p.strip("/") for p in parts if p and p.strip("/"))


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
    fileobj: BinaryIO,
    archive_name: str,
    wanted: Callable[[str], bool],
    depth: int = 1,
    folder: str = "",
    budget: Budget | None = None,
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
        budget = budget or Budget.fresh()
        if len(infos) > budget.entries:
            raise ArchiveError("too_large", f"{len(infos)} entries")
        if sum(i.file_size for i in infos) > budget.bytes:
            raise ArchiveError("too_large", "unpacked size")

        for info in infos:
            path = PurePosixPath(info.filename)
            name, where = path.name, join_folder(folder, *path.parent.parts)
            nested = is_archive(name)
            if not nested and not wanted(name):
                yield Member(name, archive_name, error="unsupported", folder=where)
            elif info.flag_bits & 0x1:
                yield Member(name, archive_name, error="encrypted", folder=where)
            elif (
                info.file_size > MAX_MEMBER_BYTES
                or (nested and depth >= MAX_DEPTH)
                or not budget.allows(info.file_size)
            ):
                yield Member(name, archive_name, error="too_large", folder=where)
            else:
                try:
                    data = zf.read(info)
                except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, RuntimeError):
                    yield Member(name, archive_name, error="unreadable", folder=where)
                    continue
                budget.spend(len(data))
                if not nested:
                    yield Member(name, archive_name, data=data, folder=where)
                    continue
                label = f"{archive_name}{SEPARATOR}{name}"
                try:
                    yield from iter_members(
                        io.BytesIO(data),
                        label,
                        wanted,
                        depth + 1,
                        join_folder(where, PurePosixPath(name).stem),
                        budget,
                    )
                except ArchiveError as exc:
                    yield Member(name, archive_name, error=exc.code, folder=where)


def is_email(filename: str) -> bool:
    return PurePosixPath(filename).suffix.lower() == ".eml"


def iter_email_attachments(data: bytes, email_name: str, wanted: Callable[[str], bool]) -> Iterator[Member]:
    """Attachments of an e-mail, like archive members; attached zips are unpacked too."""
    from .extract.mail import parse

    budget, count = Budget.fresh(), 0
    for part in parse(data).iter_attachments():
        name = PurePosixPath((part.get_filename() or "").replace("\\", "/")).name
        if not name or name.startswith("."):
            continue
        count += 1
        if count > MAX_ATTACHMENTS:
            yield Member(name, email_name, error="too_large")
            continue
        payload = part.get_payload(decode=True) or b""
        if is_archive(name):
            label = f"{email_name}{SEPARATOR}{name}"
            try:
                yield from iter_members(
                    io.BytesIO(payload), label, wanted, folder=PurePosixPath(name).stem, budget=budget
                )
            except ArchiveError as exc:
                yield Member(name, email_name, error=exc.code)
        elif not wanted(name):
            yield Member(name, email_name, error="unsupported")
        elif len(payload) > MAX_MEMBER_BYTES or not budget.allows(len(payload)):
            yield Member(name, email_name, error="too_large")
        else:
            budget.spend(len(payload))
            yield Member(name, email_name, data=payload)
