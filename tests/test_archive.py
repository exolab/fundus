import io
import struct
import zipfile

import pytest

from fundus import archive
from fundus.archive import ArchiveError, is_archive, iter_members
from fundus.extract import detect_kind


def make_zip(entries: dict[str, bytes], encrypted: tuple[str, ...] = ()) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            if name.endswith("/"):
                zf.writestr(name, b"")
                continue
            zf.writestr(name, data)
    data = buffer.getvalue()
    for name in encrypted:
        data = set_encrypted_flag(data, name)
    return data


def set_encrypted_flag(data: bytes, name: str) -> bytes:
    """Mark an entry as password-protected (zipfile cannot write encrypted entries itself)."""
    buf = bytearray(data)
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        info = zf.getinfo(name)
    struct.pack_into("<H", buf, info.header_offset + 6, info.flag_bits | 1)  # local file header
    i = buf.find(b"PK\x01\x02")  # central directory entries
    while i != -1:
        name_length = struct.unpack_from("<H", buf, i + 28)[0]
        if bytes(buf[i + 46 : i + 46 + name_length]).decode() == name:
            struct.pack_into("<H", buf, i + 8, struct.unpack_from("<H", buf, i + 8)[0] | 1)
        i = buf.find(b"PK\x01\x02", i + 4)
    return bytes(buf)


def supported(name: str) -> bool:
    return detect_kind(name) is not None


def members(data: bytes, name="Handbuch.zip"):
    return [(m.name, m.archive, m.data, m.error) for m in iter_members(io.BytesIO(data), name, supported)]


def test_zip_extension_is_recognized():
    assert is_archive("Handbücher.ZIP")
    assert not is_archive("Handbuch.pdf")


def test_supported_files_come_out_with_their_archive_and_junk_is_ignored():
    data = make_zip(
        {
            "Golf/": b"",
            "Golf/Handbuch.pdf": b"%PDF-1.4 fake",
            "notiz.txt": b"Reifendruck 2,5 bar",
            "setup.exe": b"MZ",
            "__MACOSX/Golf/._Handbuch.pdf": b"junk",
            ".DS_Store": b"junk",
            "Golf/Thumbs.db": b"junk",
        }
    )

    assert members(data) == [
        ("Handbuch.pdf", "Handbuch.zip", b"%PDF-1.4 fake", None),
        ("notiz.txt", "Handbuch.zip", b"Reifendruck 2,5 bar", None),
        ("setup.exe", "Handbuch.zip", None, "unsupported"),
    ]


def test_nested_zips_are_unpacked_with_a_path_label():
    inner = make_zip({"alt.txt": b"altes Handbuch"})
    outer = make_zip({"Archiv.zip": inner, "neu.txt": b"neues Handbuch"})

    assert members(outer, "Alles.zip") == [
        ("alt.txt", "Alles.zip › Archiv.zip", b"altes Handbuch", None),
        ("neu.txt", "Alles.zip", b"neues Handbuch", None),
    ]


def test_nesting_stops_at_the_depth_limit():
    data = make_zip({"a.txt": b"tief"})
    for level in range(4):
        data = make_zip({f"ebene{level}.zip": data})

    result = members(data, "oben.zip")

    assert len(result) == 1
    name, label, payload, error = result[0]
    assert (payload, error) == (None, "too_large")
    assert label.count(" › ") == archive.MAX_DEPTH - 1


def test_password_protected_entries_are_reported_not_read():
    data = make_zip({"geheim.pdf": b"x", "offen.txt": b"y"}, encrypted=("geheim.pdf",))

    assert members(data) == [
        ("geheim.pdf", "Handbuch.zip", None, "encrypted"),
        ("offen.txt", "Handbuch.zip", b"y", None),
    ]


def test_damaged_zip_is_unreadable():
    with pytest.raises(ArchiveError) as err:
        members(b"PK\x03\x04 this is not really a zip")

    assert err.value.code == "unreadable"


def test_damaged_nested_zip_is_reported_as_an_entry():
    data = make_zip({"kaputt.zip": b"not a zip", "ok.txt": b"fine"})

    assert members(data) == [
        ("kaputt.zip", "Handbuch.zip", None, "unreadable"),
        ("ok.txt", "Handbuch.zip", b"fine", None),
    ]


def test_zip_with_only_junk_is_empty():
    with pytest.raises(ArchiveError) as err:
        members(make_zip({"__MACOSX/._x": b"j", "leer/": b""}))

    assert err.value.code == "empty_archive"


def test_too_many_entries_is_refused(monkeypatch):
    monkeypatch.setattr(archive, "MAX_ENTRIES", 3)

    with pytest.raises(ArchiveError) as err:
        members(make_zip({f"{i}.txt": b"x" for i in range(5)}))

    assert err.value.code == "too_large"


def test_too_much_unpacked_data_is_refused(monkeypatch):
    monkeypatch.setattr(archive, "MAX_TOTAL_BYTES", 1000)

    with pytest.raises(ArchiveError) as err:
        members(make_zip({"gross.txt": b"0" * 5000}))

    assert err.value.code == "too_large"


def test_single_oversized_entry_is_skipped(monkeypatch):
    monkeypatch.setattr(archive, "MAX_MEMBER_BYTES", 100)

    assert members(make_zip({"gross.txt": b"0" * 500, "klein.txt": b"ok"})) == [
        ("gross.txt", "Handbuch.zip", None, "too_large"),
        ("klein.txt", "Handbuch.zip", b"ok", None),
    ]


def test_umlaut_file_names_survive():
    data = make_zip({"Bedienungsanleitung Größe.pdf": b"%PDF"})

    assert members(data)[0][0] == "Bedienungsanleitung Größe.pdf"


def test_members_carry_their_folder_inside_the_archive():
    inner = make_zip({"Belege/rechnung.txt": b"389,50"})
    data = make_zip({"Golf/Handbuch.pdf": b"%PDF", "lose.txt": b"x", "Altes.zip": inner})

    found = {(m.name, m.folder) for m in iter_members(io.BytesIO(data), "Auto.zip", supported)}

    assert found == {("Handbuch.pdf", "Golf"), ("lose.txt", ""), ("rechnung.txt", "Altes/Belege")}


def test_email_attachments_come_out_like_archive_members(tmp_path):
    from email.message import EmailMessage

    from fundus.archive import iter_email_attachments

    msg = EmailMessage()
    msg["Subject"] = "Rechnung"
    msg.set_content("Anbei die Rechnung.")
    msg.add_attachment(b"389,50 EUR", maintype="text", subtype="plain", filename="Rechnung.txt")
    msg.add_attachment(b"MZ", maintype="application", subtype="octet-stream", filename="tool.exe")
    msg.add_attachment(
        make_zip({"a.txt": b"aus dem zip"}), maintype="application", subtype="zip", filename="Belege.zip"
    )

    found = [
        (m.name, m.archive, m.folder, m.data, m.error)
        for m in iter_email_attachments(bytes(msg), "Rechnung.eml", supported)
    ]

    assert found == [
        ("Rechnung.txt", "Rechnung.eml", "", b"389,50 EUR", None),
        ("tool.exe", "Rechnung.eml", "", None, "unsupported"),
        ("a.txt", "Rechnung.eml › Belege.zip", "Belege", b"aus dem zip", None),
    ]


def test_nested_zips_share_one_size_budget(monkeypatch):
    monkeypatch.setattr(archive, "MAX_TOTAL_BYTES", 1000)
    a = make_zip({"a.txt": b"a" * 800})
    b = make_zip({"b.txt": b"b" * 800})
    data = make_zip({"a.zip": a, "b.zip": b})

    found = members(data)

    assert sum(len(d) for _, _, d, _ in found if d) <= 1000
    assert any(error == "too_large" for *_, error in found)


def test_nested_zips_share_one_entry_budget(monkeypatch):
    monkeypatch.setattr(archive, "MAX_ENTRIES", 4)
    inner = make_zip({f"{i}.txt": b"x" for i in range(3)})
    data = make_zip({"a.zip": inner, "b.zip": make_zip({f"{i}.md": b"y" for i in range(3)})})

    found = members(data)

    assert len([d for _, _, d, _ in found if d]) <= 4
    assert any(error == "too_large" for *_, error in found)


def test_email_attachment_count_is_capped(monkeypatch):
    from email.message import EmailMessage

    from fundus.archive import iter_email_attachments

    monkeypatch.setattr(archive, "MAX_ATTACHMENTS", 2)
    msg = EmailMessage()
    msg["Subject"] = "Viele"
    msg.set_content("x")
    for i in range(3):
        msg.add_attachment(f"{i}".encode(), maintype="text", subtype="plain", filename=f"{i}.txt")

    found = [(m.name, m.error) for m in iter_email_attachments(bytes(msg), "Viele.eml", supported)]

    assert found == [("0.txt", None), ("1.txt", None), ("2.txt", "too_large")]
