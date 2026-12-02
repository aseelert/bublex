"""Default plays: a fresh install with no plays file still gets plays, matched to each account from its own notes
and contacts. Made-up data only."""
import json
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_default_plays.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.database import SessionLocal, init_db  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.customer import Customer  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services.account_brief import AccountContext, overview, play_fit, retrieve  # noqa: E402
from app.services.personal_sources import DEFAULT_PLAYS_FILE, PresalesLoop, Wiki, default_plays  # noqa: E402

init_db()


def test_shipped_plays_name_no_person_and_have_the_play_fields():
    plays = default_plays()
    assert len(plays) >= 5
    raw = DEFAULT_PLAYS_FILE.read_text(encoding="utf-8")
    assert '"people"' not in raw and '"account"' not in raw and '"groups"' not in raw  # generic: nobody is named
    for p in plays:
        assert p["default"] is True and p["keywords"] and p["trigger"] and p["roles"] and p["next_step"]


def test_defaults_only_without_a_plays_file(tmp_path):
    nowhere = tmp_path / "none"
    assert Wiki(nowhere).plays() == []                                     # off unless asked for
    assert [p["name"] for p in Wiki(nowhere, default_plays=True).plays()] == [p["name"] for p in default_plays()]
    own = tmp_path / "plays.json"
    own.write_text(json.dumps({"plays": [{"name": "Mine"}]}))
    assert [p["name"] for p in Wiki(nowhere, own, default_plays=True).plays()] == ["Mine"]   # the user's file wins
    assert Wiki(nowhere, tmp_path / "missing.json", default_plays=True).plays()[0]["default"] is True


class _N:
    def __init__(self, i, title, content):
        self.id, self.title, self.content, self.created_at = i, title, content, None


class _C:
    def __init__(self, i, name, title):
        self.id, self.name, self.title = i, name, title


def test_play_fit_uses_only_the_accounts_notes_and_job_titles():
    play = {"keywords": ["Kafka", "CDC"], "roles": [{"role": "Technical evaluator", "titles": ["architect"]},
                                                    {"role": "Economic buyer", "titles": ["cio"]}]}
    notes = [_N(1, "Call", "They run Kafka on prem."), _N(2, "Lunch", "cdc in lower case is not the acronym"), _N(3, "Other", "")]
    fit = play_fit(play, notes, [_C(7, "Ann Bo", "Enterprise Architect"), _C(8, "Max Mu", "Archive clerk")])
    assert fit["raised"] and fit["mentions"] == 1 and fit["evidence"][0]["note_id"] == 1
    assert fit["evidence"][0]["matched"] == ["Kafka"]
    assert fit["roles"][0]["people"] == [{"customer_id": 7, "name": "Ann Bo", "title": "Enterprise Architect"}]
    assert fit["roles"][1]["people"] == []                                  # nobody fits: shown as missing, never invented
    assert play_fit(play, [], [])["raised"] is False


def test_fresh_install_overview_shows_matched_default_plays_first(tmp_path):
    db = SessionLocal()
    acc = Account(name="Streamco")
    db.add(acc); db.flush()
    db.add(Note(account_id=acc.id, title="Arch call", content="Kafka cluster grows, Confluent was mentioned.", position=0))
    db.add(Note(account_id=acc.id, title="Secret", content="Sentinel audit", is_sensitive=True, position=1))
    c = Customer(name="Ann Bo", title="Integration Architect")
    c.accounts = [acc]
    db.add(c); db.commit()
    wiki = Wiki(tmp_path / "none", default_plays=True)
    data = overview(db, acc, {}, wiki, PresalesLoop(tmp_path / "none"))
    first = data["plays"][0]
    assert first["play"] == "Event streaming with Confluent" and first["raised"] and first["default"]
    assert any(p["name"] == "Ann Bo" for r in first["roles"] for p in r["people"])
    security = next(p for p in data["plays"] if "Sentinel" in p["play"])
    assert security["raised"] is False                                       # a sensitive note never counts
    assert all(p["groups"] == 0 for p in data["plays"])
    assert data["missing"] == ["wiki", "org_chart"]                          # contacts with job titles are there

    ctx = AccountContext(db, acc, {}, wiki, PresalesLoop(tmp_path / "none"))
    found = retrieve(ctx, "Which play fits this account?")                  # "play" asks about every play
    streaming = next(p for p in found["general_plays"] if p["play"] == "Event streaming with Confluent")
    assert streaming["mentions"] == 1 and streaming["next_step"]
    assert len(found["general_plays"]) == len(default_plays())
    db.close()


def test_both_switches_turn_the_shipped_content_off(tmp_path, monkeypatch):
    from app.api import personal_sources as api
    from app.features import set_enabled as set_override

    db = SessionLocal()
    try:
        cfg = {"wiki": {"path": str(tmp_path / "none")}}
        monkeypatch.setattr(api, "load_config", lambda: cfg)
        api._wiki_cache.clear()
        assert api._wiki(cfg).plays() and api.playbook_list()
        set_override(db, "personal_sources_default_plays", False)
        set_override(db, "personal_sources_builtin_playbooks", False)
        api._wiki_cache.clear()
        assert api._wiki(cfg).plays() == [] and api.playbook_list() == []
    finally:
        set_override(db, "personal_sources_default_plays", True)
        set_override(db, "personal_sources_builtin_playbooks", True)
        api._wiki_cache.clear()
        db.close()


def test_play_fit_lists_the_contacts_of_the_matching_notes():
    class _Linked(_N):
        def __init__(self, i, title, content, people):
            super().__init__(i, title, content)
            self.assigned_customers = people
    kim = _C(3, "Kim Lee", None)
    fit = play_fit({"keywords": ["Kafka"], "roles": []}, [_Linked(1, "Call", "Kafka", [kim, kim]), _Linked(2, "x", "no", [_C(4, "Other", None)])], [])
    assert fit["in_notes"] == [{"customer_id": 3, "name": "Kim Lee", "title": None}]
