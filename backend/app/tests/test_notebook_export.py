"""Notes to NotebookLM (#280): what may leave, shown first, not twice, the Google sign-in, the switch."""
import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urlsplit

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_notebook_export.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import notebook_export as svc  # noqa: E402
from app.services.connections import google, http, store  # noqa: E402

init_db()
client = TestClient(app)
API = "/api/notebook"
CLIENT = "123-abc.apps.googleusercontent.com"
BOOK = "notebooks/11111111-2222"


def _flag(on):
    db = SessionLocal()
    features.set_enabled(db, svc.FLAG, on)
    db.close()


class Fake:
    def __init__(self):
        self.sources, self.fail_after, self.token_forms = [], None, []

    def __call__(self, request):
        if request.url.host == "oauth2.googleapis.com":
            form = dict(httpx.QueryParams(request.content.decode()))
            self.token_forms.append(form)
            return httpx.Response(200, json={"access_token": "a1", "refresh_token": "r-secret-1", "expires_in": 3600, "scope": google.SCOPE})
        assert request.url.host == "notebook.googleapis.com" and request.headers["authorization"] == "Bearer a1"
        if request.method == "GET":
            return httpx.Response(200, json={"notebooks": [{"name": BOOK, "displayName": "Acme"}]})
        body = json.loads(request.content)
        if request.url.path == "/v1/notebooks":
            return httpx.Response(200, json={"name": "notebooks/new", "displayName": body["display_name"]})
        if self.fail_after == 0:
            return httpx.Response(503)
        if self.fail_after:
            self.fail_after -= 1
        self.sources.append((request.url.path, body))
        return httpx.Response(200, json={"name": "s", "state": "PROCESSING"})


@pytest.fixture()
def world(tmp_path, monkeypatch):
    monkeypatch.setenv("BUBLEX_CONNECTIONS_DIR", str(tmp_path))
    monkeypatch.setenv("BUBLEX_SECRET_STORE", "file")
    fake = Fake()
    monkeypatch.setattr(http, "transport", httpx.MockTransport(fake))
    google.sign_out()
    _flag(True)
    db = SessionLocal()
    account = Account(name="Acme Retail (notebook)")
    db.add(account)
    db.flush()
    notes = [Note(account_id=account.id, position=i, **kw) for i, kw in enumerate([
        dict(title="Kick-off", meeting_type="customer", content="# Goals\n![plan](/api/note-images/1.png) [task](/activity?activity=3) [site](https://acme.example)"),
        dict(title="Pilot", content="The pilot works"),
        dict(title="Salary talk", content="TOP-SECRET", is_sensitive=True),
        dict(title="Old", content="OLD-TEXT", is_archived=True)])]
    db.add_all(notes)
    db.commit()
    fake.account, fake.notes = account.id, [n.id for n in notes]
    db.close()
    yield fake
    google.sign_out()
    db = SessionLocal()
    db.query(Note).filter(Note.account_id == fake.account).delete()
    db.query(Account).filter(Account.id == fake.account).delete()
    db.commit()
    db.close()
    _flag(False)


@pytest.fixture()
def signed_in(world):
    google.settings.update(lambda d: d.update(client_id=CLIENT))
    store.set_token(google.REFRESH, "r-secret-1")
    return world


def _preview(**what):
    r = client.post(f"{API}/preview", json=what)
    assert r.status_code == 200, r.text
    return r.json()


def _send(confirm, **what):
    return client.post(f"{API}/send", json={**what, "confirm": confirm})


def test_the_preview_is_what_is_sent_without_sensitive_or_archived_notes(signed_in):
    what = {"account_id": signed_in.account, "notebook": BOOK}
    p = _preview(**what)
    assert not signed_in.sources and [n["title"] for n in p["notes"]] == ["Kick-off", "Pilot"]
    assert (p["sensitive_left_out"], p["archived_left_out"]) == (1, 1)
    assert "TOP-SECRET" not in json.dumps(p) and "Salary" not in json.dumps(p) and "OLD-TEXT" not in json.dumps(p)
    [source] = p["sources"]
    assert "[Picture: plan]" in source["text"] and "/api/" not in source["text"] and "/activity" not in source["text"] and "https://acme.example" in source["text"]
    assert _send(p["confirm"], **what).json()["notes"] == 2
    [(path, body)] = signed_in.sources
    assert path == f"/v1/{BOOK}/sources" and body == {"display_name": source["title"], "mime_type": "text/markdown", "text_content": {"content": source["text"]}}


def test_only_new_and_changed_notes_are_sent_again(signed_in):
    what = {"account_id": signed_in.account, "notebook": BOOK}
    _send(_preview(**what)["confirm"], **what)
    p = _preview(**what)
    assert p["sources"] == [] and all(n["sent"] for n in p["notes"]) and _send(p["confirm"], **what).status_code == 400
    assert len(_preview(**what, again=True)["sources"]) == 1 and len(_preview(**{**what, "notebook": "notebooks/other"})["sources"]) == 1
    client.put(f"/api/notes/{signed_in.notes[1]}", json={"content": "The pilot is over"})
    [source] = _preview(**what)["sources"]
    assert "The pilot is over" in source["text"] and "Kick-off" not in source["text"]


def test_a_change_after_the_preview_stops_the_send(signed_in):
    what = {"account_id": signed_in.account, "notebook": BOOK}
    p = _preview(**what)
    client.put(f"/api/notes/{signed_in.notes[1]}", json={"content": "Changed"})
    assert _send(p["confirm"], **what).status_code == 409
    assert _send(_preview(**what)["confirm"], **{**what, "notebook": "notebooks/other"}).status_code == 409
    assert not signed_in.sources


def test_one_note_leaving_out_notes_and_a_sensitive_one(signed_in):
    assert [n["title"] for n in _preview(note_id=signed_in.notes[1])["notes"]] == ["Pilot"]
    assert "Kick-off" not in _preview(account_id=signed_in.account, exclude=[signed_in.notes[0]])["sources"][0]["text"]
    for note, text in ((signed_in.notes[2], "TOP-SECRET"), (signed_in.notes[3], "OLD-TEXT")):  # sensitive, archived
        for path in ("preview", "file", "send"):
            r = client.post(f"{API}/{path}", json={"note_id": note, "notebook": BOOK, "confirm": "x"})
            assert r.status_code == 400 and text not in r.text
    assert not signed_in.sources
    assert client.post(f"{API}/preview", json={}).status_code == 400


def test_big_accounts_become_several_sources_and_an_outage_keeps_the_rest(signed_in, monkeypatch):
    monkeypatch.setattr(svc, "MAX_SOURCE_BYTES", 400)
    client.put(f"/api/notes/{signed_in.notes[1]}", json={"content": "ä" * 600 + "\nEND"})
    what = {"account_id": signed_in.account, "notebook": BOOK}
    p = _preview(**what)
    assert len(p["sources"]) >= 4 and all(s["bytes"] <= 400 for s in p["sources"])
    assert sum(s["text"].count("ä") for s in p["sources"]) == 600 and "END" in p["sources"][-1]["text"]
    signed_in.fail_after = 1
    r = _send(p["confirm"], **what)
    assert r.status_code == 502 and "1 of" in r.json()["detail"]
    signed_in.fail_after = None
    rest = _preview(**what)
    assert [n["title"] for n in rest["notes"] if n["sent"]] == ["Kick-off"]


def test_a_file_needs_no_google(world):
    r = client.post(f"{API}/file", json={"account_id": world.account})
    assert r.status_code == 200 and "The pilot works" in r.text and "TOP-SECRET" not in r.text and r.headers["content-disposition"].endswith('.md"')
    assert client.get(f"{API}/notebooks").status_code == 400  # not signed in


def test_google_sign_in_on_the_own_computer(world):
    assert client.post(f"{API}/sign-in", json={"client_id": "x"}).status_code == 400
    without = client.post(f"{API}/sign-in", json={"client_id": CLIENT})
    assert without.status_code == 400 and "secret is missing" in without.json()["detail"]
    url = client.post(f"{API}/sign-in", json={"client_id": CLIENT, "client_secret": "s-secret-1"}).json()["url"]
    q = {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}
    assert url.startswith("https://accounts.google.com/") and q["scope"] == google.SCOPE and q["code_challenge_method"] == "S256" and "s-secret-1" not in url
    assert urlsplit(q["redirect_uri"]).hostname == "127.0.0.1" and client.get(API).json()["waiting"]
    with pytest.raises(urllib.error.HTTPError):  # an answer without the right state changes nothing
        urllib.request.urlopen(f"{q['redirect_uri']}/?code=evil&state=wrong", timeout=5)
    assert not world.token_forms and client.get(API).json()["waiting"]
    page = urllib.request.urlopen(f"{q['redirect_uri']}/?code=c1&state={q['state']}", timeout=5).read().decode()
    assert "signed in" in page
    [form] = world.token_forms
    assert form["code"] == "c1" and form["code_verifier"] and form["redirect_uri"] == q["redirect_uri"]
    state = client.get(API)
    assert state.json()["signed_in"] and not state.json()["waiting"] and "secret-1" not in state.text
    time.sleep(0.05)
    with pytest.raises(OSError):  # the listener is gone
        for _ in range(40):
            urllib.request.urlopen(f"{q['redirect_uri']}/", timeout=2)
            time.sleep(0.1)
    assert client.get(f"{API}/notebooks").json() == [{"id": BOOK, "name": "Acme"}]
    assert client.post(f"{API}/notebooks", json={"name": "New"}).json() == {"id": "notebooks/new", "name": "New"}
    assert client.delete(f"{API}/sign-in").status_code == 204 and not client.get(API).json()["signed_in"]


def test_mcp_needs_the_code_of_the_preview(signed_in):
    def ask(**args):
        return mcp_api._call_tool({"name": "bublex_create_notebook_sources", "arguments": {"account": "Acme Retail (notebook)", **args}})
    dry = ask(notebook="Acme")
    text = dry["content"][0]["text"]
    assert not dry.get("isError") and "Pilot" in text and "TOP-SECRET" not in text and "Salary" not in text and not signed_in.sources
    confirm = _preview(account_id=signed_in.account, notebook=BOOK)["confirm"]
    assert confirm in text
    assert ask(notebook="Acme", confirm="wrong")["isError"] and not signed_in.sources
    assert ask(notebook="Nobody has this")["isError"]
    assert not ask(notebook="Acme", confirm=confirm).get("isError") and len(signed_in.sources) == 1


def test_says_when_the_interface_is_not_switched_on_at_google(signed_in, monkeypatch):
    monkeypatch.setattr(google, "access_token", lambda: "a1")
    error = {"code": 403, "status": "PERMISSION_DENIED", "message": "project 123", "details": [{"reason": "SERVICE_DISABLED"}]}
    monkeypatch.setattr(http, "transport", httpx.MockTransport(lambda r: httpx.Response(403, json={"error": error})))
    detail = client.get(f"{API}/notebooks").json()["detail"]
    assert "not switched on in your Google project" in detail and "123" not in detail


def test_switched_off(signed_in):
    _flag(False)
    what = {"account_id": signed_in.account, "notebook": BOOK}
    assert client.get(API).status_code == 403 and client.get(f"{API}/notebooks").status_code == 403
    for path, body in (("preview", what), ("file", what), ("send", {**what, "confirm": "x"}), ("sign-in", {"client_id": CLIENT}), ("notebooks", {"name": "x"})):
        assert client.post(f"{API}/{path}", json=body).status_code == 403
    assert "bublex_create_notebook_sources" not in {t["name"] for t in mcp_api._listed_tools()}
    assert mcp_api._call_tool({"name": "bublex_create_notebook_sources", "arguments": {"account_id": signed_in.account}})["isError"]
    assert not signed_in.sources and not signed_in.token_forms
