"""Markdown folder import (#245): preview, one transaction, no duplicates when run again, the free note limit."""
import io
import json
import os
import sys
import tempfile
import zipfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_markdown_import.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app import sponsor  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import markdown_import  # noqa: E402

init_db()
client = TestClient(app)


def _png():
    out = io.BytesIO()
    Image.new("RGB", (4, 4), "red").save(out, "PNG")
    return out.getvalue()


KICKOFF = """---
title: "Kickoff"
created: 2026-03-04
tags:
  - pilot
  - "#pricing"
---
# Kickoff

![Plan](../pics/my%20plan.png) and ![[my plan.png|300]]
![gone](gone.png) ![web](https://example.com/a.png)
"""
FOLDER = [("Vault/Notes/a.md", 1767225600, KICKOFF.encode()), ("Vault/Notes/Workshop 0123456789abcdef0123456789abcdef.md", 1767225600, b"Agenda\r\n- [ ] one"),
          ("Vault/pics/my plan.png", 1767225600, _png()), ("Vault/.obsidian/x.md", None, b"hidden"), ("Vault/data.csv", None, b"a;b")]


@pytest.fixture
def account():
    return client.post("/api/accounts", json={"name": f"Markdown Acme Retail {os.urandom(4).hex()}"}).json()["id"]


def _send(account_id, files, dry_run=False, info=True):
    data = {"account_id": str(account_id), "dry_run": str(dry_run).lower()}
    if info:
        data["info"] = json.dumps([{"path": p, "modified": m} for p, m, _ in files])
    return client.post("/api/import/markdown", data=data, files=[("files", (p.rsplit("/", 1)[-1], d)) for p, _, d in files])


def _notes(account_id):
    return {n["title"]: n for n in client.get(f"/api/accounts/{account_id}/notes").json()}


def _zip(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for path, _, data in files:
            archive.writestr(path, data)
    return out.getvalue()


def test_preview_writes_nothing_and_says_what_would_happen(account):
    r = _send(account, FOLDER, dry_run=True)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["files"], body["new"], body["existing"], body["images"], body["fits"]) == (2, 2, 0, 1, True)
    assert body["missing_images"] == [{"path": "Vault/Notes/a.md", "image": "gone.png"}]
    assert _notes(account) == {}


def test_import_keeps_title_date_tags_and_pictures(account):
    assert _send(account, FOLDER).json()["new"] == 2
    notes = _notes(account)
    assert set(notes) == {"Kickoff", "Workshop"}
    kickoff = client.get(f"/api/notes/{notes['Kickoff']['id']}").json()
    assert kickoff["created_at"].startswith("2026-03-04") and sorted(kickoff["tags"]) == ["pilot", "pricing"]
    assert "# Kickoff" not in kickoff["content"] and "https://example.com/a.png" in kickoff["content"] and "![gone](gone.png)" in kickoff["content"]
    pictures = client.get(f"/api/images/note/{kickoff['id']}").json()
    assert len(pictures) == 1 and kickoff["content"].count(f"/api/images/{pictures[0]['id']}") == 2
    assert client.get(f"/api/images/{pictures[0]['id']}").content == _png()
    assert notes["Workshop"]["created_at"].startswith("2026-01-01") and notes["Workshop"]["content"] == "Agenda\n- [ ] one"


def test_running_it_again_creates_nothing_even_after_an_edit(account):
    _send(account, FOLDER)
    note = _notes(account)["Kickoff"]["id"]
    assert client.put(f"/api/notes/{note}", json={"content": "rewritten in Bublex"}).status_code == 200
    again = _send(account, FOLDER).json()
    assert (again["new"], again["existing"], again["created_ids"]) == (0, 2, [])
    # without file dates the text decides
    assert _send(account, [FOLDER[1]], info=False).json()["existing"] == 1
    assert len(_notes(account)) == 2


def test_same_title_in_two_folders_are_two_notes(account):
    files = [("A/Meeting.md", 1767225600, b"first"), ("B/Meeting.md", 1767225600, b"second"), ("C/Meeting.md", 1767225600, b"second")]
    assert _send(account, files).json()["new"] == 2
    assert _send(account, files).json()["new"] == 0


def test_preview_lists_the_files_in_reading_order(account):
    files = [(f"n/{name}.md", None, name.encode()) for name in ("Meeting 10", "Meeting 2", "10 first", "Agenda")]
    assert [n["title"] for n in _send(account, files, dry_run=True).json()["notes"]] == ["10 first", "Agenda", "Meeting 2", "Meeting 10"]


def test_zip_is_read_and_a_broken_one_refused(account):
    zipped = [("export.zip", None, _zip(FOLDER))]
    assert _send(account, zipped).json()["new"] == 2
    assert _send(account, zipped).json()["new"] == 0
    r = _send(account, [("export.zip", None, b"PK not a zip")])
    assert r.status_code == 422 and ".zip" in r.json()["detail"]


def test_limits(account, monkeypatch):
    monkeypatch.setattr(markdown_import, "MAX_NOTE_BYTES", 10)
    body = _send(account, [("big.zip", None, _zip([("big.md", None, b"x" * 11), ("ok.md", None, b"x")]))]).json()
    assert body["new"] == 1 and [s["path"] for s in body["skipped"]] == ["big.md"]
    monkeypatch.setattr(markdown_import, "MAX_FILES", 1)
    assert _send(account, [("a.md", None, b"a"), ("b.md", None, b"b")]).status_code == 422
    assert _send(999999, [("a.md", None, b"a")]).status_code == 404
    assert client.post("/api/import/markdown", data={"account_id": "x"}, files=[("files", ("a.md", b"a"))]).status_code == 422


def test_more_than_a_thousand_files(account):
    files = [(f"n/{i}.md", 1767225600, f"text {i}".encode()) for i in range(1100)]
    body = _send(account, files, dry_run=True)
    assert body.status_code == 200 and body.json()["new"] == 1100


def test_an_import_that_does_not_fit_writes_nothing(account, monkeypatch):
    monkeypatch.delenv("BUBLEX_SPONSOR_TOKEN", raising=False)
    from app.database import engine

    with engine.connect() as conn:
        monkeypatch.setattr(sponsor, "FREE_NOTE_LIMIT", sponsor.count_notes(conn) + 1)
    preview = _send(account, FOLDER, dry_run=True).json()
    assert (preview["room"], preview["fits"]) == (1, False)
    r = _send(account, FOLDER)
    assert r.status_code == 402 and r.json()["error"] == "note_limit"
    assert _notes(account) == {}
    assert _send(account, FOLDER[1:2]).json()["new"] == 1
