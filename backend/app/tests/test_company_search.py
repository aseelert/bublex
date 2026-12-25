"""Company search (#278): only plain words leave, one failing service does not hide the other, the switch."""
import json
import os
import sys
import tempfile

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_company_search.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import company_search as svc  # noqa: E402
from app.services.connections import http, microsoft, store  # noqa: E402

init_db()
client = TestClient(app)
API = "/api/company-search"
CLOUD = {"address": "https://acme.atlassian.net/wiki/spaces/X", "email": "alex@acme.example", "token": "secret-token-1"}


def _flag(on):
    db = SessionLocal()
    features.set_enabled(db, svc.FLAG, on)
    db.close()


class Fake:
    def __init__(self):
        self.calls, self.confluence_status = [], 200

    def __call__(self, request):
        self.calls.append(request)
        if request.url.host == "graph.microsoft.com":
            return httpx.Response(200, json={"value": [{"hitsContainers": [{"hits": [
                {"summary": "the <c0>pilot</c0> plan<ddd/>", "resource": {"name": "Pilot.docx", "webUrl": "https://acme.sharepoint.com/sites/Sales/Pilot.docx", "lastModifiedDateTime": "2026-12-01T10:00:00Z"}},
                {"summary": "x", "resource": {"name": "Bad", "webUrl": "javascript:alert(1)"}}]}]}]})
        return httpx.Response(self.confluence_status, json={"results": [
            {"title": "@@@hl@@@Pilot@@@endhl@@@ &amp; order", "excerpt": "<b>How</b> we run it", "url": "/spaces/X/pages/1", "lastModified": "2026-11-02T10:00:00.000Z", "resultGlobalContainer": {"title": "Sales"}},
            {"title": "Elsewhere", "url": "//evil.example/x"}]})


@pytest.fixture()
def fake(tmp_path, monkeypatch):
    monkeypatch.setenv("BUBLEX_CONNECTIONS_DIR", str(tmp_path))
    monkeypatch.setenv("BUBLEX_SECRET_STORE", "file")
    fake = Fake()
    monkeypatch.setattr(http, "transport", httpx.MockTransport(fake))
    store.delete_token(svc.TOKEN)
    _flag(True)
    yield fake
    store.delete_token(svc.TOKEN)
    _flag(False)


@pytest.fixture()
def signed_in(monkeypatch):
    monkeypatch.setattr(microsoft, "access_token", lambda feature, **k: "a1")
    monkeypatch.setattr(microsoft, "status", lambda feature: {"signed_in": True, "wide": False})


def _search(query="pilot"):
    return client.post(f"{API}/search", json={"query": query})


def test_confluence_and_sharepoint_in_one_list(fake, signed_in):
    r = client.put(f"{API}/confluence", json=CLOUD)
    assert r.json()["confluence"] == {"address": "https://acme.atlassian.net/wiki", "email": "alex@acme.example", "connected": True} and "secret-token-1" not in r.text
    out = _search().json()
    assert out["pages"] == [
        {"source": "Confluence", "title": "Pilot & order", "url": "https://acme.atlassian.net/wiki/spaces/X/pages/1", "excerpt": "How we run it", "changed": "2026-11-02", "place": "Sales"},
        {"source": "SharePoint", "title": "Pilot.docx", "url": "https://acme.sharepoint.com/sites/Sales/Pilot.docx", "excerpt": "the pilot plan…", "changed": "2026-12-01", "place": "Sales"},
    ]
    assert json.loads(fake.calls[-1].content or fake.calls[-2].content)["requests"][0]["entityTypes"] == ["driveItem"]


def test_only_plain_words_are_sent(fake):
    client.put(f"{API}/confluence", json=CLOUD)
    fake.calls.clear()
    _search('Pilot" OR space = "HR\\" NOT order')
    [request] = fake.calls
    assert request.method == "GET" and request.url.params["cql"] == 'type in ("page", "blogpost") AND ' + " AND ".join(f'text ~ "{w}"' for w in ("pilot", "or", "space", "hr", "not", "order"))
    assert request.headers["authorization"].startswith("Basic ")
    assert _search('" = ()').status_code == 400


def test_one_failing_service_does_not_hide_the_other(fake, signed_in):
    client.put(f"{API}/confluence", json=CLOUD)
    fake.confluence_status = 401
    out = _search().json()
    assert [p["source"] for p in out["pages"]] == ["SharePoint"]
    assert "did not accept" in out["sources"][0]["error"] and out["sources"][1]["error"] is None


def test_own_server_uses_the_token_as_bearer(fake):
    r = client.put(f"{API}/confluence", json={"address": "wiki.acme.example/confluence/", "token": "secret-token-1"})
    assert r.json()["confluence"]["address"] == "https://wiki.acme.example/confluence"
    assert fake.calls[0].url.path == "/confluence/rest/api/search" and fake.calls[0].headers["authorization"] == "Bearer secret-token-1"


def test_wrong_addresses_and_tokens_are_not_kept(fake):
    for address in ("http://acme.atlassian.net", "https://user@acme.example", "https://acme.example:8443", "https://localhost", "https://acme.atlassian.net@evil.example"):
        assert client.put(f"{API}/confluence", json={**CLOUD, "address": address}).status_code == 400
    assert client.put(f"{API}/confluence", json={**CLOUD, "email": ""}).status_code == 400
    assert not fake.calls
    fake.confluence_status = 401
    assert client.put(f"{API}/confluence", json=CLOUD).status_code == 400
    assert not store.has_token(svc.TOKEN) and _search().status_code == 400


def test_mcp_and_the_switch(fake):
    client.put(f"{API}/confluence", json=CLOUD)
    res = mcp_api._call_tool({"name": "bublex_search_company_pages", "arguments": {"query": "pilot"}})
    assert not res.get("isError") and "Pilot & order" in res["content"][0]["text"]
    _flag(False)
    fake.calls.clear()
    assert client.get(API).status_code == 403 and _search().status_code == 403
    assert client.put(f"{API}/confluence", json=CLOUD).status_code == 403
    assert "bublex_search_company_pages" not in {t["name"] for t in mcp_api._listed_tools()}
    assert mcp_api._call_tool({"name": "bublex_search_company_pages", "arguments": {"query": "pilot"}})["isError"]
    assert not fake.calls
    assert client.delete(f"{API}/confluence").status_code == 204 and not store.has_token(svc.TOKEN)


def test_search_words_stay_out_of_the_logs(caplog):
    import logging

    with caplog.at_level(logging.INFO, logger="httpx"):
        with httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200))) as c:
            c.get("https://acme.example/rest/api/search", params={"cql": 'text ~ "merger"'})
    assert "acme.example/rest/api/search" in caplog.text and "merger" not in caplog.text


def test_the_assistant_chat_cannot_search_company_pages(fake):
    from app.services import agent_service

    _flag(True)
    assert "bublex_search_company_pages" not in agent_service._all_tools()
