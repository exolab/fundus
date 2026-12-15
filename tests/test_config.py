from fundus import config


def test_data_dir_can_be_overridden(tmp_path, monkeypatch):
    monkeypatch.setenv("FUNDUS_DATA_DIR", str(tmp_path / "daten"))

    data = config.data_dir()

    assert data == tmp_path / "daten"
    assert data.is_dir()
    assert config.files_dir().is_dir()
    assert config.files_dir().parent == data


def test_default_data_dir_is_per_user_app_dir(monkeypatch):
    monkeypatch.delenv("FUNDUS_DATA_DIR", raising=False)

    assert config.default_data_dir().name == "Fundus"


def test_windows_data_stays_in_local_appdata(monkeypatch):
    seen = {}

    def fake_user_data_dir(appname, appauthor=None, roaming=False, **kwargs):
        seen["roaming"] = roaming
        return "/x/Fundus"

    monkeypatch.setattr(config, "user_data_dir", fake_user_data_dir)
    monkeypatch.delenv("FUNDUS_DATA_DIR", raising=False)

    config.default_data_dir()

    assert seen["roaming"] is False


def test_data_dir_is_private_to_the_user(tmp_path, monkeypatch):
    import os
    import stat
    import sys

    if sys.platform == "win32":
        return  # per-user ACLs protect %LOCALAPPDATA%
    monkeypatch.setenv("FUNDUS_DATA_DIR", str(tmp_path / "privat"))

    data = config.data_dir()

    assert stat.S_IMODE(os.stat(data).st_mode) == 0o700
