"""Personal sources and news work without a PreSales Loop: no folder set, or the flag off.

Nothing in the wiki, the overview, the questions, the news or the sync may depend on the loop. Made-up data.
"""
import json
import os
import sys
import tempfile
from types import SimpleNamespace

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_without_loop.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.api import personal_sources as api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.services.account_brief import overview  # noqa: E402
from app.services.personal_sources import PresalesLoop, Wiki  # noqa: E402

RSS = b"""<?xml version="1.0"?><rss version="2.0"><channel><title>Vendor</title>
<item><title>Sentinel adds AI agent monitoring</title><link>https://example.com/a</link>
<pubDate>Tue, 07 Oct 2026 09:00:00 GMT</pubDate><description>New features</description></item></channel></rss>"""


def _wiki(tmp_path):
    w = tmp_path / "wiki"
    (w / "accounts").mkdir(parents=True)
    (w / "accounts" / "acct-acme.md").write_text("# Account: Acme\n\nKey contact.\n")
    plays = tmp_path / "plays.json"
    plays.write_text(json.dumps({"plays": [{"name": "Security webinar", "keywords": ["Sentinel"], "groups": []}]}))
    return Wiki(w, plays)


def test_overview_and_news_work_with_no_presales_loop_folder(tmp_path, monkeypatch):
    init_db()
    wiki = _wiki(tmp_path)
    no_loop = PresalesLoop(tmp_path / "does-not-exist")
    assert no_loop.ok is False
    with SessionLocal() as db:
        acme = Account(name="Acme")
        db.add(acme)
        db.commit()
        cfg = {"account_map": {"acct-acme": acme.id}, "wiki": {"plays_account": "acct-acme"}, "topics": [],
               "news": {"feeds": [{"name": "Vendor", "url": "https://v.example/rss", "accounts": ["*"]}], "max_age_hours": 6}}
        data = overview(db, acme, cfg, wiki, no_loop)
        assert data["recent"] == [] and data["entries_90_days"] == 0 and data["wiki_slug"] == "acct-acme"

        monkeypatch.setattr(api, "load_config", lambda: cfg)
        monkeypatch.setattr(api, "_wiki", lambda c: wiki)
        monkeypatch.setattr(api, "news_path", lambda: tmp_path / "news.json")
        monkeypatch.setattr(api, "is_enabled", lambda db, key: key != "personal_sources_presales_loop")
        news = api.account_news(db, SimpleNamespace(id=acme.id, name="Acme", assigned_customers=[]), get=lambda u: RSS)
        assert news["enabled"] is True
        assert [i["title"] for i in news["plays"]["Security webinar"]] == ["Sentinel adds AI agent monitoring"]


def test_sync_of_all_sources_skips_the_loop_when_its_flag_is_off(tmp_path, monkeypatch):
    from app.services import personal_sources_sync as sync_mod

    init_db()
    ledger = tmp_path / "loop" / "data"
    ledger.mkdir(parents=True)
    (ledger / "ledger.json").write_text(json.dumps({"seed": [{"id": "x1", "date": "2026-02-13", "account": "Acme", "type": "workshop",
                                                              "outcome": "next_step", "role": "lead", "title": "Workshop", "notes": "n"}],
                                                    "todo": [], "planned": []}))
    wiki_dir = tmp_path / "wiki"
    (wiki_dir / "accounts").mkdir(parents=True)
    (wiki_dir / "accounts" / "acct-acme.md").write_text("# Account: Acme\n\nText.\n")
    monkeypatch.setenv("BUBLEX_SOURCE_ROOTS", str(tmp_path))
    monkeypatch.setattr(sync_mod, "SYNC_LOCK", sync_mod.SYNC_LOCK)
    from app.features import is_enabled as real

    flags = {"personal_sources_presales_loop": False}
    monkeypatch.setattr("app.features.is_enabled", lambda db, key: flags.get(key, real(db, key)))
    with SessionLocal() as db:
        db.add(Account(name="Acme"))
        db.commit()
        cfg = {"wiki": {"enabled": True, "path": str(wiki_dir)}, "presales_loop": {"enabled": True, "path": str(tmp_path / "loop")}}
        report = sync_mod.run_sync(db, cfg, sources=["wiki", "presales_loop"], dry_run=True)
    assert not report["errors"]
    # the loop entry (a workshop note on Acme) was not created; the wiki source ran without it
    assert "presales-loop" not in json.dumps(report)
