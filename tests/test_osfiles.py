import pytest

from fundus.osfiles import mark_from_internet, safe_filename


def test_windows_copies_get_a_zone_identifier(tmp_path):
    copy = tmp_path / "Makros.xlsm"
    copy.write_bytes(b"x")

    mark_from_internet(copy, platform="win32")

    stream = tmp_path / "Makros.xlsm:Zone.Identifier"  # an NTFS alternate data stream on Windows
    assert stream.read_text().replace("\r\n", "\n") == "[ZoneTransfer]\nZoneId=3\n"


def test_mac_copies_get_the_quarantine_attribute(tmp_path):
    copy = tmp_path / "Makros.xlsm"
    copy.write_bytes(b"x")
    calls = []

    mark_from_internet(copy, platform="darwin", run=lambda args, **kw: calls.append(args))

    [args] = calls
    assert args[:3] == ["xattr", "-w", "com.apple.quarantine"]
    assert args[3].startswith("0081;") and args[3].endswith(";Fundus;")
    assert args[4] == str(copy)


def test_marking_never_breaks_opening(tmp_path):
    def failing(args, **kw):
        raise OSError("no xattr")

    mark_from_internet(tmp_path / "missing.pdf", platform="darwin", run=failing)
    mark_from_internet(tmp_path / "missing" / "deep.pdf", platform="win32")


@pytest.mark.parametrize(
    "name,expected",
    [
        ("Handbuch Golf.pdf", "Handbuch Golf.pdf"),
        ("rechnung‮fdp.html", "rechnungfdp.html"),  # right-to-left override hides the real extension
        ("a\x07b\x00c.txt", "abc.txt"),
        ("CON.pdf", "_CON.pdf"),
        ("nul", "_nul"),
        ("a:b.pdf", "a_b.pdf"),
        ('x<y>z"|?*.txt', "x_y_z____.txt"),
        ("ende. ", "ende"),
        ("", "Dokument"),
    ],
)
def test_safe_filename(name, expected):
    assert safe_filename(name) == expected
