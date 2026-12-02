"""The settings API cannot switch on program runs, change the token file, or point readers outside home."""
import json
import os
import sys
import tempfile
from pathlib import Path

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_api_guard.db')}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402

from app.api import personal_sources as api  # noqa: E402


@pytest.fixture()
def cfg_file(tmp_path, monkeypatch):
    f = tmp_path / "ps.json"
    f.write_text(json.dumps({"presales_loop": {"path": "~/loop", "run_review": True}, "monday": {"token_file": "~/t", "boards": []}}))
    monkeypatch.setattr(api, "config_path", lambda: f)
    monkeypatch.setattr(api, "_require_enabled", lambda db: None)
    monkeypatch.setattr(api, "is_enabled", lambda db, key: True)
    return f


def put(body):
    return api.update_personal_sources(api.SourcesConfig(**body), db=None)


def test_file_only_settings_cannot_be_changed(cfg_file):
    put({"presales_loop": {"path": "~/other", "run_review": False}, "monday": {"token_file": "~/.ssh/id_rsa", "me": "x"}})
    saved = json.loads(cfg_file.read_text())
    assert saved["presales_loop"]["path"] == "~/other" and saved["presales_loop"]["run_review"] is True
    assert saved["monday"]["token_file"] == "~/t" and saved["monday"]["me"] == "x"


def test_file_only_settings_cannot_be_added(cfg_file):
    cfg_file.write_text(json.dumps({}))
    put({"presales_loop": {"path": "~/loop", "run_review": True}, "monday": {"token_file": "~/x"}})
    saved = json.loads(cfg_file.read_text())
    assert "run_review" not in saved["presales_loop"]
    assert "token_file" not in saved["monday"]


@pytest.mark.parametrize("body", [
    {"wiki": {"path": "/etc"}},
    {"wiki": {"extra_paths": ["~/ok", "/var/log"]}},
    {"skills_folders": ["/"]},
    {"bob": {"db_file": "~/../../etc/passwd"}},
])
def test_paths_outside_home_are_refused(cfg_file, body):
    with pytest.raises(api.HTTPException) as err:
        put(body)
    assert err.value.status_code == 422
    assert json.loads(cfg_file.read_text())["presales_loop"]["path"] == "~/loop"   # nothing saved


def test_paths_inside_home_are_fine(cfg_file):
    put({"wiki": {"path": str(Path.home() / "notes"), "extra_paths": ["~/more"]}, "skills_folders": ["~/.skills"]})
    assert json.loads(cfg_file.read_text())["wiki"]["path"].endswith("notes")


@pytest.mark.parametrize("body", [
    {"schedule": {"day": "someday"}}, {"schedule": {"time": "6"}}, {"schedule": {"time": "25:00"}},
    {"schedule": {"enabled": "yes"}}, {"news": {"feeds": [{"name": "x", "url": "http://plain.example/rss"}]}},
])
def test_invalid_schedule_and_feeds_are_refused(body):
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        api.SourcesConfig(**body)


def test_valid_schedule_is_accepted():
    assert api.SourcesConfig(schedule={"enabled": True, "day": "daily", "time": "06:00"}).schedule["day"] == "daily"


def test_monday_token_is_stored_outside_settings_and_never_returned(cfg_file):
    from app.services import secret_store

    res = api.set_monday_token(api.TokenRequest(token="tok-123456789"), db=None)
    assert res == {"token_set": True, "stored_in": "private file"}
    assert "tok-123456789" not in cfg_file.read_text()
    secret = cfg_file.parent / "secrets" / "monday_token"
    assert secret.read_text() == "tok-123456789"
    if os.name == "posix":
        assert secret.stat().st_mode & 0o077 == 0
    got = api.get_personal_sources(db=_FakeDb())
    assert "tok-123456789" not in json.dumps(got) and got["status"]["monday"]["token_set"] is True
    assert api.build_sync_config(_FakeDb())["_monday_token"] == "tok-123456789"
    with pytest.raises(api.HTTPException):
        api.set_monday_token(api.TokenRequest(token="two words here"), db=None)
    assert api.delete_monday_token(db=None) == {"token_set": False}
    assert not secret.exists() and secret_store.get_secret(cfg_file.parent, "monday_token") is None


class _FakeDb:
    pass
