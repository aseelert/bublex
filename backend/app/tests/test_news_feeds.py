"""News feeds: parsing, safety checks and local matching. Made-up feeds, no network."""
import os
import sys
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_news_feeds.db')}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402

from app.services.news_feeds import NewsCache, fetch_feeds, match_for_account, parse_feed  # noqa: E402

RSS = b"""<?xml version="1.0"?><rss version="2.0"><channel><title>Vendor</title>
<item><title>Sentinel Data Security Center adds AI agent monitoring</title><link>https://example.com/a</link>
<pubDate>Tue, 07 Oct 2026 09:00:00 GMT</pubDate><description>&lt;p&gt;New DAM features&lt;/p&gt;</description></item>
<item><title>Quarterly results</title><link>javascript:alert(1)</link><pubDate>Mon, 06 Oct 2026 09:00:00 GMT</pubDate></item>
</channel></rss>"""
ATOM = b"""<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Customer</title>
<entry><title>Acme opens a new data platform for its plants</title><link href="https://acme.example/n1"/><updated>2026-10-05T10:00:00Z</updated>
<summary>Streaming and AI across factories.</summary></entry>
<entry><title>Acme launches a new car</title><link href="https://acme.example/n2"/><updated>2026-10-06T10:00:00Z</updated></entry></feed>"""


def test_parse_rss_and_atom():
    rss = parse_feed(RSS, "Vendor")
    assert rss[0] == {"source": "Vendor", "title": "Sentinel Data Security Center adds AI agent monitoring",
                      "link": "https://example.com/a", "date": "2026-10-07", "summary": "New DAM features"}
    assert rss[1]["link"] == ""                                   # only http(s) links are kept
    atom = parse_feed(ATOM, "Customer")
    assert atom[0]["link"] == "https://acme.example/n1" and atom[0]["date"] == "2026-10-05"


def test_unsafe_feeds_are_refused():
    with pytest.raises(ValueError):
        parse_feed(b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><rss><channel><item><title>&a;</title></item></channel></rss>', "x")
    with pytest.raises(ValueError):
        parse_feed(b"x" * (5 * 1024 * 1024 + 1), "x")
    items, errors = fetch_feeds([{"name": "plain", "url": "http://example.com/feed"}], get=lambda u: RSS)
    assert items == [] and errors[0]["error"] == "only https feeds are fetched"


def test_matching_per_play_and_customer(tmp_path):
    feeds = [{"name": "Vendor", "url": "https://v.example/rss", "accounts": ["*"]},
             {"name": "Acme news", "url": "https://acme.example/atom", "accounts": ["Acme"]},
             {"name": "Broken", "url": "https://broken.example/rss"}]

    def get(url):
        if "broken" in url:
            raise RuntimeError("timeout")
        return RSS if "v.example" in url else ATOM

    cache = NewsCache(tmp_path / "news.json")
    data = cache.refresh(feeds, get=get)
    assert len(data["items"]) == 4 and data["errors"][0]["feed"] == "Broken" and cache.fresh(6)
    plays = [{"name": "Security webinar", "keywords": ["Sentinel", "DAM"]}, {"name": "Other", "keywords": ["MQ"]}]
    m = match_for_account(cache.load()["items"], "Acme", plays, [("Streaming", ["streaming", "data platform"])])
    assert [i["title"] for i in m["plays"]["Security webinar"]] == ["Sentinel Data Security Center adds AI agent monitoring"]
    assert m["plays"]["Other"] == []
    # the customer's own feed: items that touch a topic first, then its other newest items (a customer headline rarely names a vendor product)
    assert [i["title"] for i in m["customer"]] == ["Acme opens a new data platform for its plants", "Acme launches a new car"]
    assert m["customer"][0]["matched"] == ["streaming", "data platform"] or m["customer"][0]["matched"]
    assert m["customer"][1]["matched"] == []
    assert match_for_account(cache.load()["items"], "Other Co", plays, [])["customer"] == []


def test_account_news_respects_the_flag_and_matches_plays(tmp_path, monkeypatch):
    import json as _json
    from types import SimpleNamespace

    from app.api import personal_sources as api
    from app.services.personal_sources import PresalesLoop, Wiki

    plays = tmp_path / "plays.json"
    plays.write_text(_json.dumps({"plays": [{"name": "Security webinar", "keywords": ["Sentinel"], "groups": []}]}))
    (tmp_path / "wiki" / "accounts").mkdir(parents=True)
    (tmp_path / "wiki" / "accounts" / "acct-acme.md").write_text("# Account: Acme\n")
    cfg = {"account_map": {"acct-acme": 1}, "wiki": {"plays_account": "acct-acme"}, "topics": [],
           "news": {"feeds": [{"name": "Vendor", "url": "https://v.example/rss", "accounts": ["*"]}], "max_age_hours": 6}}
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(api, "_wiki", lambda c: Wiki(tmp_path / "wiki", plays))
    monkeypatch.setattr(api, "_loop", lambda c: PresalesLoop(tmp_path / "noloop"))
    monkeypatch.setattr(api, "news_path", lambda: tmp_path / "news.json")
    flag = {"on": False}
    monkeypatch.setattr(api, "is_enabled", lambda db, key: flag["on"])
    account = SimpleNamespace(id=1, name="Acme", assigned_customers=[])

    class DB:  # AccountContext only reads the account's notes
        def query(self, *a):
            return self

        def filter(self, *a):
            return self

        def all(self):
            return []

    cfg["news"]["feeds"] += [{"name": "Acme newsroom", "url": "https://acme.example/rss", "accounts": ["Acme"]},
                             {"name": "Other", "url": "https://other.example/rss", "accounts": ["Bluefield Energy"]}]
    off = api.account_news(DB(), account, get=lambda u: RSS)
    assert off["enabled"] is False and off["account_feeds"] == 2      # its own and the one for all, not another account's
    cfg["news"]["feeds"] = cfg["news"]["feeds"][:1]
    assert not (tmp_path / "news.json").exists()                      # nothing downloaded while off
    flag["on"] = True
    res = api.account_news(DB(), account, get=lambda u: RSS)
    assert [i["title"] for i in res["plays"]["Security webinar"]] == ["Sentinel Data Security Center adds AI agent monitoring"]
    assert res["sources"] == ["Vendor"] and res["fetched_at"] and res["account_feeds"] == 1


def test_utf16_feeds_are_refused():
    from app.services.news_feeds import parse_feed

    data = '<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE x [<!ENTITY a "b">]><rss/>'.encode("utf-16")
    with pytest.raises(ValueError, match="8-bit"):
        parse_feed(data, "x")


@pytest.mark.parametrize("addresses, ok", [
    ({"93.184.216.34"}, True),
    ({"127.0.0.1"}, False), ({"10.1.2.3"}, False), ({"192.168.0.10"}, False), ({"169.254.169.254"}, False),
    ({"::1"}, False), ({"fe80::1%en0"}, False), ({"93.184.216.34", "10.0.0.1"}, False), (set(), False),
])
def test_only_public_hosts_are_fetched(addresses, ok):
    from app.services.news_feeds import public_host

    assert public_host("feed.example", resolve=lambda h: addresses) is ok


def test_redirects_to_private_hosts_are_refused(monkeypatch):
    import httpx

    from app.services import news_feeds

    def handler(request):
        if request.url.host == "feed.example":
            return httpx.Response(302, headers={"location": "https://internal.example/admin"})
        return httpx.Response(200, content=b"<rss><channel><item><title>x</title></item></channel></rss>")

    real = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    hosts = {"feed.example": {"93.184.216.34"}, "internal.example": {"10.0.0.5"}}
    with pytest.raises(ValueError, match="not a public"):
        news_feeds.download("https://feed.example/rss", resolve=lambda h: hosts[h])
    hosts["internal.example"] = {"93.184.216.35"}
    assert b"<rss>" in news_feeds.download("https://feed.example/rss", resolve=lambda h: hosts[h])


def test_large_feeds_stop_reading(monkeypatch):
    import httpx

    from app.services import news_feeds

    real = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: real(transport=httpx.MockTransport(
        lambda r: httpx.Response(200, content=b"x" * (news_feeds.MAX_BYTES + 10))), **kw))
    with pytest.raises(ValueError, match="too large"):
        news_feeds.download("https://feed.example/rss", resolve=lambda h: {"93.184.216.34"})


def test_check_feed_says_whether_a_feed_can_be_read():
    from app.api.personal_sources import check_feed

    ok = check_feed("https://v.example/rss", get=lambda u: RSS)
    assert ok["ok"] is True and ok["items"] == 2 and ok["latest_title"].startswith("Sentinel") and ok["latest_date"]
    assert check_feed("http://v.example/rss", get=lambda u: RSS) == {"ok": False, "error": "Only https feeds are fetched."}
    html = check_feed("https://v.example/page", get=lambda u: b"<html><body>hello</body></html>")
    assert html["ok"] is False and "web page" in html["error"]
    assert "not valid XML" in check_feed("https://v.example/x", get=lambda u: b"<rss><unclosed>")["error"]
    unsafe = check_feed("https://v.example/x", get=lambda u: b'<!DOCTYPE x [<!ENTITY a "b">]><rss/>')
    assert unsafe["ok"] is False and "refused" in unsafe["error"]

    def boom(url):
        raise ConnectionError("secret internal detail")

    down = check_feed("https://v.example/rss", get=boom)
    assert down == {"ok": False, "error": "Could not be fetched (ConnectionError)."}  # no text from the exception


def test_check_feed_refuses_private_hosts_without_a_request(monkeypatch):
    from app.api.personal_sources import check_feed
    from app.services import news_feeds

    monkeypatch.setattr(news_feeds, "public_host", lambda host, resolve=None: False)
    res = check_feed("https://intranet.local/rss")
    assert res["ok"] is False and "not a public internet address" in res["error"]


def test_check_endpoint_needs_the_news_flag():
    from fastapi.testclient import TestClient

    from app.database import init_db
    from app.main import app

    init_db()
    client = TestClient(app)
    assert client.post("/api/personal-sources/news/check", json={"url": "https://v.example/rss"}).status_code == 403  # personal sources off
    assert client.put("/api/admin/features/personal_sources", json={"enabled": True}).status_code == 200
    assert client.post("/api/personal-sources/news/check", json={"url": "https://v.example/rss"}).status_code == 403  # news still off
    assert client.put("/api/admin/features/personal_sources_news", json={"enabled": True}).status_code == 200
    res = client.post("/api/personal-sources/news/check", json={"url": "http://v.example/rss"})
    assert res.status_code == 200 and res.json()["ok"] is False                                  # http: refused before any request
    client.put("/api/admin/features/personal_sources_news", json={"enabled": False})
    client.put("/api/admin/features/personal_sources", json={"enabled": False})


def test_customer_feed_without_any_topic_match_still_shows_its_newest_items():
    items = [{"source": "Harbor Insurance", "title": "Harbor Insurance expects growth from NATO rearmament", "link": "https://x.example/1", "date": "2026-11-10",
              "summary": "", "feed_accounts": ["HARBOR INSURANCE"]},
             {"source": "Harbor Insurance", "title": "Harbor Insurance wants to quadruple revenue by 2035", "link": "https://x.example/2", "date": "2026-11-09",
              "summary": "", "feed_accounts": ["HARBOR INSURANCE"]},
             {"source": "Fjord Marine", "title": "Fjord Marine wins an order", "link": "https://x.example/3", "date": "2026-11-10",
              "summary": "", "feed_accounts": ["FJORD MARINE"]}]
    m = match_for_account(items, "HARBOR INSURANCE", [], [])
    assert [i["title"] for i in m["customer"]] == ["Harbor Insurance expects growth from NATO rearmament", "Harbor Insurance wants to quadruple revenue by 2035"]
    assert match_for_account(items, "BLUEFIELD ENERGY", [], [])["customer"] == []        # another account's feed is never shown


def test_ask_gets_the_customer_news_for_a_news_question_and_the_cache_fills_itself(tmp_path, monkeypatch):
    import json as _json
    from types import SimpleNamespace

    from app.api import personal_sources as api
    from app.services import account_brief
    from app.services.personal_sources import PresalesLoop, Wiki

    cfg = {"news": {"feeds": [{"name": "Acme news", "url": "https://acme.example/atom", "accounts": ["Acme"]}], "max_age_hours": 6}}
    monkeypatch.setattr(api, "news_path", lambda: tmp_path / "news.json")
    calls = []

    def get(url):
        calls.append(url)
        return ATOM

    api.ensure_news_cache(cfg, get=get)                       # empty cache: downloaded now
    api.ensure_news_cache(cfg, get=get)                       # fresh: not downloaded again
    assert calls == ["https://acme.example/atom"] and (tmp_path / "news.json").exists()

    cfg["_news_cache"] = str(tmp_path / "news.json")
    ctx = SimpleNamespace(cfg=cfg, account=SimpleNamespace(name="Acme"), plays=[], db=None)
    monkeypatch.setattr(account_brief, "topic_terms", lambda db, c, plays: [])
    rows = account_brief.matched_news(ctx, limit=8)
    assert {r["title"] for r in rows} == {"Acme opens a new data platform for its plants", "Acme launches a new car"}
    for q, expected in [("What is new at Acme?", True), ("Latest headlines about the customer", True), ("Was gibt es Neues? Aktuelle Nachrichten", True),
                        ("Who can I invite to the next webinar?", False)]:
        words = set(account_brief.fold(q))
        asks = bool(words & account_brief.NEWS_WORDS) or "what is new" in q.lower()
        assert asks is expected, q


def test_news_cache_failure_does_not_stop_a_question(tmp_path, monkeypatch):
    from app.api import personal_sources as api

    monkeypatch.setattr(api, "news_path", lambda: tmp_path / "news.json")
    cfg = {"news": {"feeds": [{"name": "X", "url": "https://x.example/rss", "accounts": ["*"]}]}}

    def boom(url):
        raise RuntimeError("offline")

    api.ensure_news_cache(cfg, get=boom)                      # fetch_feeds records the error per feed; nothing is raised
    api.ensure_news_cache({"news": {"feeds": []}}, get=boom)  # no feeds: nothing happens


# ── reliability: links, failed feeds, new feeds, one page for all accounts ──
FEEDS = [{"name": "Vendor", "url": "https://v.example/rss", "accounts": ["*"]},
         {"name": "Acme news", "url": "https://acme.example/atom", "accounts": ["Acme"]}]


def _get(url):
    return RSS if "v.example" in url else ATOM


def test_the_feeds_own_title_and_article_link_win_over_extensions():
    atom = b"""<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><entry>
<title>Acme opens a plant</title><link rel="alternate" href="https://acme.example/plant"/><link rel="self" href="https://acme.example/api/1"/>
<summary>The text</summary><media:title>photo-1.jpg</media:title><media:summary>caption</media:summary></entry></feed>"""
    item = parse_feed(atom, "x")[0]
    assert (item["title"], item["link"], item["summary"]) == ("Acme opens a plant", "https://acme.example/plant", "The text")
    rss = b"""<rss xmlns:atom="http://www.w3.org/2005/Atom"><channel><item><title>A</title><link>https://a.example/1</link>
<atom:link rel="self" href="https://a.example/self"/></item></channel></rss>"""
    assert parse_feed(rss, "x")[0]["link"] == "https://a.example/1"


def test_a_feed_that_fails_keeps_its_last_headlines(tmp_path):
    cache = NewsCache(tmp_path / "news.json")
    cache.refresh(FEEDS, get=_get)

    def acme_down(url):
        if "acme" in url:
            raise RuntimeError("timeout")
        return RSS

    cache.update(FEEDS, 6, force=True, get=acme_down)
    cache.update(FEEDS, 6, force=True, get=acme_down)              # twice: nothing is lost and nothing doubles
    view = cache.view(FEEDS)
    assert sorted(i["source"] for i in view["items"]) == ["Acme news"] * 2 + ["Vendor"] * 2
    assert [e["feed"] for e in view["errors"]] == ["Acme news"]


def test_a_new_feed_is_fetched_at_once_and_settings_changes_apply_to_the_cache(tmp_path):
    cache = NewsCache(tmp_path / "news.json")
    calls = []

    def get(url):
        calls.append(url)
        return _get(url)

    cache.update(FEEDS[:1], 6, get=get)
    assert cache.outdated(FEEDS, 6) is True
    cache.update(FEEDS, 6, get=get)
    cache.update(FEEDS, 6, get=get)
    assert calls == ["https://v.example/rss", "https://acme.example/atom"] and cache.outdated(FEEDS, 6) is False
    moved = [dict(FEEDS[1], name="Renamed", accounts=["Other"])]   # the first feed removed, the second one changed
    assert {(i["source"], tuple(i["feed_accounts"])) for i in cache.view(moved)["items"]} == {("Renamed", ("Other",))}


def test_a_cache_of_an_older_version_is_still_read(tmp_path):
    import json

    cache = NewsCache(tmp_path / "news.json")
    cache.path.write_text(json.dumps({"fetched_at": "2026-10-18T08:00:00+00:00", "errors": [{"feed": "Vendor", "error": "x"}], "items": [
        {"source": "Vendor", "title": "Old", "link": "", "date": None, "summary": "", "feed_accounts": ["*"]}]}))
    assert [i["title"] for i in cache.view(FEEDS)["items"]] == ["Old"] and len(cache.view(FEEDS)["errors"]) == 1

    def boom(url):
        raise RuntimeError("offline")

    cache.update(FEEDS, 6, get=boom)
    assert [i["title"] for i in cache.view(FEEDS)["items"]] == ["Old"]


def test_check_feed_finds_the_feed_of_a_web_page():
    from app.api.personal_sources import check_feed

    page = b"""<!DOCTYPE html><html><head><link rel="alternate" type="application/rss+xml" href="/broken.xml">
<link rel="alternate" type="application/atom+xml" href="/atom.xml"></head><body></body></html>"""
    pages = {"https://acme.example/news": page, "https://acme.example/broken.xml": b"<rss/>", "https://acme.example/atom.xml": ATOM}
    found = check_feed("https://acme.example/news", get=lambda u: pages[u])
    assert found["ok"] is True and found["feed_url"] == "https://acme.example/atom.xml" and found["items"] == 2
    assert "feed_url" not in check_feed("https://acme.example/atom.xml", get=lambda u: pages[u])
    # an address that is not https is never tried
    plain = page.replace(b"/broken.xml", b"http://10.0.0.1/a").replace(b"/atom.xml", b"file:///etc/passwd")
    assert "does not name" in check_feed("https://acme.example/news", get=lambda u: {"https://acme.example/news": plain}[u])["error"]


def test_all_news_names_the_accounts_hides_private_ones_and_mcp_never_downloads(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app.api import personal_sources as api
    from app.database import init_db
    from app.main import app
    from app.services import news_feeds

    init_db()
    client = TestClient(app)
    acme = client.post("/api/accounts", json={"name": "Acme"}).json()
    client.post("/api/accounts", json={"name": "Secret Hobby", "is_personal": True})
    feeds = FEEDS + [{"name": "Hobby feed", "url": "https://hobby.example/rss", "accounts": ["Secret Hobby"]}]
    general = RSS.replace(b"Quarterly results", b"Vendor and Acme sign a contract")
    downloads = []

    def fake(url, timeout=15.0, resolve=None):
        downloads.append(url)
        if "hobby" in url:
            return b"<rss><channel><item><title>Model trains</title></item></channel></rss>"
        return general if "v.example" in url else ATOM

    monkeypatch.setattr(news_feeds, "download", fake)
    monkeypatch.setattr(api, "load_config", lambda: {"news": {"feeds": feeds, "max_age_hours": 6}})
    monkeypatch.setattr(api, "news_path", lambda: tmp_path / "news.json")

    def mcp(args):
        r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_get_account_news", "arguments": args}})
        return r.json()["result"]["structuredContent"]

    try:
        for flag in ("personal_sources", "personal_sources_news"):
            client.put(f"/api/admin/features/{flag}", json={"enabled": True})
        first = client.get("/api/personal-sources/news").json()
        assert first["items"] == [] and first["outdated"] is True
        mcp({}), mcp({"account_id": acme["id"]})
        assert downloads == []                                       # neither the page nor an assistant downloads

        news = client.get("/api/personal-sources/news", params={"refresh": True}).json()
        titles = {i["title"]: [a["name"] for a in i["accounts"]] for i in news["items"]}
        assert titles["Acme launches a new car"] == ["Acme"] and titles["Vendor and Acme sign a contract"] == ["Acme"]
        assert titles["Sentinel Data Security Center adds AI agent monitoring"] == []
        assert "Model trains" not in titles and "Hobby feed" not in news["sources"] and news["outdated"] is False
        assert [i["date"] for i in news["items"]] == sorted((i["date"] for i in news["items"]), reverse=True)
        private = client.get("/api/personal-sources/news", params={"include_private": True, "q": "trains"}).json()
        assert [i["title"] for i in private["items"]] == ["Model trains"]
        assert [i["title"] for i in mcp({"query": "contract"})["items"]] == ["Vendor and Acme sign a contract"]
    finally:
        for flag in ("personal_sources_news", "personal_sources"):
            client.put(f"/api/admin/features/{flag}", json={"enabled": False})
    assert client.get("/api/personal-sources/news").status_code == 403
