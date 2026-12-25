"""Loading a starter database through the REST API on a private database (replaces the process's database file).

Not collected by the normal run (no ``test_`` prefix): ``test_starter_api.py`` starts it in a subprocess.
"""
import os
import sys
from datetime import date, timedelta

assert os.environ.get("DATABASE_URL", "").startswith("sqlite:///")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import starter as starter_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import restore_service  # noqa: E402

init_db()
client = TestClient(app)


@pytest.fixture(autouse=True)
def _no_indexing(monkeypatch):
    monkeypatch.setattr(restore_service, "requeue_search_index", lambda: 0)


def test_list_confirm_unknown_and_flag():
    listing = client.get("/api/starter").json()
    assert listing["is_empty"] is True and {t["id"] for t in listing["templates"]} == {"example"}
    example = next(t for t in listing["templates"] if t["id"] == "example")
    assert example["counts"]["accounts"] >= 20 and example["counts"]["notes"] >= 100
    assert client.post("/api/starter/nope/load", json={"confirm": True}).status_code == 404
    assert client.post("/api/starter/example/load", json={}).status_code == 400  # needs confirm
    client.put("/api/admin/features/backup_restore", json={"enabled": False})
    assert client.post("/api/starter/example/load", json={"confirm": True}).status_code == 403
    client.put("/api/admin/features/backup_restore", json={"enabled": True})


def _refused():
    assert client.get("/api/starter").json()["is_empty"] is False
    assert client.post("/api/starter/example/load", json={"confirm": True}).status_code == 409
    assert client.post("/api/starter/restore-backup", json={"filename": "notes_2026-12-01.db", "confirm": True}).status_code == 409


def test_own_content_is_never_replaced():
    """#182: one own account, goal, opportunity or cluster is enough to refuse the example data."""
    account = client.post("/api/accounts", json={"name": "Tulip Trading"}).json()["id"]
    _refused()
    deal = client.post("/api/opportunities", json={"title": "Deal", "link": "https://example.com/deal", "account_id": account})
    assert deal.status_code == 200, deal.text
    assert [a["name"] for a in client.get("/api/accounts").json()] == ["Tulip Trading"]
    assert client.delete(f"/api/accounts/{account}").status_code == 204
    assert client.get("/api/starter").json()["is_empty"] is True

    goal = client.post("/api/goals", json={"title": "Ten workshops", "year": date.today().year})
    assert goal.status_code in (200, 201), goal.text
    _refused()
    assert client.delete(f"/api/goals/{goal.json()['id']}").status_code in (200, 204)
    cluster = client.post("/api/clusters", json={"name": "North"})
    assert cluster.status_code in (200, 201), cluster.text
    _refused()
    client.delete(f"/api/clusters/{cluster.json()['id']}")

    # own templates, roles and prompts count too, the built-in ones do not (#270)
    assert client.get("/api/ai-settings").status_code == 200
    assert client.get("/api/starter").json()["is_empty"] is True
    template = client.post("/api/note-templates", json={"name": "My visit", "content_template": "## Visit"})
    assert template.status_code in (200, 201), template.text
    _refused()
    client.delete(f"/api/note-templates/{template.json()['id']}")
    role = client.post("/api/roles", json={"name": "Partner Lead"})
    assert role.status_code in (200, 201), role.text
    _refused()
    client.delete(f"/api/roles/{role.json()['id']}")
    prompt = client.post("/api/prompts", json={"name": "My report", "application": "manager_report", "body": "Be short."})
    assert prompt.status_code in (200, 201), prompt.text
    _refused()
    client.delete(f"/api/prompts/{prompt.json()['id']}")
    before = client.get("/api/ai-settings").json()["summary_prompt"]
    assert client.put("/api/ai-settings", json={"summary_prompt": "Three bullets, please."}).status_code == 200
    _refused()
    client.put("/api/ai-settings", json={"summary_prompt": before})
    assert client.get("/api/starter").json()["is_empty"] is True

    counts = restore_service.table_counts(starter_api.resolve_sqlite_path())
    assert starter_api.is_empty_installation(counts) is True
    assert starter_api.is_empty_installation({**counts, "goals": None}) is False  # could not be counted: refuse


def test_load_example_shifts_dates_and_refuses_a_second_load(monkeypatch):
    built = starter_api.built_on("example")
    assert built is not None
    monkeypatch.setattr(starter_api, "built_on", lambda template_id: date.today() - timedelta(days=10))  # pretend it is 10 days old
    response = client.post("/api/starter/example/load", json={"confirm": True})
    assert response.status_code == 200, response.text
    assert response.json()["loaded"] == "example" and response.json()["dates_shifted_days"] == 10
    accounts = client.get("/api/accounts").json()
    assert {a["name"] for a in accounts} >= {"Acme Retail", "Bluefield Energy", "Cedar Health"}
    assert len(client.get("/api/persons").json()) >= 20
    assert client.get("/api/starter").json()["is_empty"] is False
    refused = client.post("/api/starter/example/load", json={"confirm": True})
    assert refused.status_code == 409 and "already has data" in refused.json()["detail"]
    # the database is still the example one and the migrations are applied
    assert len(client.get("/api/accounts").json()) == len(accounts)
    assert client.get("/api/admin/migrations").status_code == 200


def test_protected_template_needs_the_right_password(tmp_path, monkeypatch):
    """A password protected template (same format as encrypted backups, test password) in a temporary starter folder."""
    import json as _json
    import shutil

    from app.backup_crypto import encrypt_file

    fake = tmp_path / "starter"
    fake.mkdir()
    shutil.copy(starter_api.STARTER_DIR / "example.db", fake / "example.db")
    encrypt_file(str(starter_api.STARTER_DIR / "example.db"), str(fake / "secured.db.enc"), "test passphrase 123")
    (fake / "meta.json").write_text(_json.dumps({"secured": {"built_on": "2026-01-01", "encrypted": True, "counts": {"accounts": 3, "notes": 0}}}))
    monkeypatch.setattr(starter_api, "STARTER_DIR", fake)
    monkeypatch.setitem(starter_api.TEMPLATES, "secured", {"name": "Secured", "description": "test"})

    listing = client.get("/api/starter").json()
    secured = next(t for t in listing["templates"] if t["id"] == "secured")
    assert secured["encrypted"] is True and secured["counts"]["accounts"] == 3  # counts come from meta, the file stays closed
    assert next(t for t in listing["templates"] if t["id"] == "example")["encrypted"] is False

    missing = client.post("/api/starter/secured/load", json={"confirm": True})
    assert missing.status_code == 400 and "password" in missing.json()["detail"].lower()
    wrong = client.post("/api/starter/secured/load", json={"confirm": True, "passphrase": "not the password 1"})
    assert wrong.status_code == 400 and "password is wrong" in wrong.json()["detail"] and "not the password" not in wrong.text
    assert client.get("/api/starter").json()["is_empty"] is True  # nothing changed
    ok = client.post("/api/starter/secured/load", json={"confirm": True, "passphrase": "test passphrase 123"})
    assert ok.status_code == 200, ok.text
    assert client.get("/api/starter").json()["is_empty"] is False
    assert "test passphrase" not in ok.text
