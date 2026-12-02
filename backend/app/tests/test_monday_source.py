"""monday.com source: query-only client, parsing, mapping to accounts, notes and own activities. Fake API."""
import os
import sys
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_monday.db')}"
if os.path.exists(os.environ["DATABASE_URL"][10:]):
    os.remove(os.environ["DATABASE_URL"][10:])
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services.monday_source import MondayCache, fetch_board, make_client, summarize_for_account  # noqa: E402
from app.services.personal_sources_sync import run_sync  # noqa: E402

init_db()


def cv(title, text, typ="text"):
    return {"type": typ, "text": text, "column": {"title": title}}


def item(i, name, group, owner, status, due, account=None):
    cols = [cv("Owner", owner, "people"), cv("Status", status, "status"), cv("Due date", due, "date"), cv("Subitems", "x", "subtasks")]
    if account:
        cols.append(cv("Account", account, "tags"))
    return {"id": str(i), "name": name, "updated_at": "2026-10-10T10:00:00Z", "group": {"title": group}, "column_values": cols,
            "subitems": [{"name": "Sizing", "column_values": [cv("Status", "Working on it", "status")]}],
            "updates": [{"text_body": "Customer wants a PoC in Q1.", "created_at": "2026-10-09T08:00:00Z", "creator": {"name": "Sam Colleague"}}]}


def fake_api(boards):
    calls = []

    def run(query, variables):
        calls.append(query)
        assert query.lstrip().startswith("query")
        if "next_items_page" in query:
            return {"next_items_page": {"cursor": None, "items": boards["page2"]}}
        bid = variables["board"][0]
        b = boards[bid]
        return {"boards": [{"name": b["name"], "items_page": {"cursor": "c1" if bid == "1" else None, "items": b["items"]}}]}
    return run, calls


def test_client_refuses_mutations():
    run = make_client("t")
    with pytest.raises(ValueError):
        run("mutation { delete_item(item_id: 1) { id } }", {})


def test_fetch_board_pages_and_normalizes():
    run, _ = fake_api({"1": {"name": "Data Platform", "items": [item(11, "Contract amendment", "New Q4", "Pat Owner", "Working on it", "2026-11-30")]},
                       "page2": [item(12, "Old topic", "DI", "Someone Else", "Done", "2026-01-01")]})
    b = fetch_board(run, "1")
    assert [i["name"] for i in b["items"]] == ["Contract amendment", "Old topic"]
    first = b["items"][0]
    assert first["group"] == "New Q4" and first["columns"]["Owner"] == "Pat Owner" and "Subitems" not in first["columns"]
    assert first["subitems"][0]["name"] == "Sizing" and first["updates"][0]["by"] == "Sam Colleague"


def test_sync_maps_boards_and_columns_and_only_my_open_items_become_activities(tmp_path):
    db = SessionLocal()
    try:
        for n in ("Mondayco", "Otherco"):
            db.add(Account(name=n))
        db.commit()
        run, calls = fake_api({
            "1": {"name": "Board A", "items": [item(11, "Contract amendment", "New Q4", "Pat Owner", "Working on it", "2026-11-30"),
                                                item(13, "Someone else's", "DI", "Sam Colleague", "Working on it", "2026-11-01")]},
            "page2": [item(12, "Closed topic", "DI", "Pat Owner", "Done", "2026-01-01")],
            "2": {"name": "Tracker", "items": [item(21, "PoC at other", "Tracker", "Pat Owner", "Stuck", "", account="Otherco"),
                                                item(22, "Unknown customer", "Tracker", "X", "Stuck", "", account="Nobody GmbH")]},
        })
        cfg = {"_monday_enabled": True, "_monday_run": run, "_monday_cache": str(tmp_path / "m.json"),
               "monday": {"token_file": str(tmp_path / "tok"), "me": "Pat Owner",
                          "boards": [{"id": "1", "account": "Mondayco"}, {"id": "2", "account_column": "Account"}]}}
        (tmp_path / "tok").write_text("secret-token")
        (tmp_path / "tok").chmod(0o600)
        off = run_sync(db, dict(cfg, _monday_enabled=False), ["monday"], dry_run=False)
        assert off["created"] == {} and calls == []                          # flag off: nothing is fetched
        rep = run_sync(db, cfg, ["monday"], dry_run=False)
        assert rep["created"]["notes"] == 4 and rep["created"]["activities"] == 2   # 11 open + 12 done (completed); not Sam's
        assert "Nobody GmbH" in rep["skipped"]
        titles = {n.title for n in db.query(Note).filter(Note.content.like("%Source: monday · %")).all()}
        assert "monday · New Q4 · Contract amendment" in titles and "monday · Tracker · PoC at other" in titles
        assert "monday · DI · Closed topic (closed)" in titles  # a done item says so in its title
        esso = db.query(Note).filter(Note.title == "monday · New Q4 · Contract amendment").first()
        assert "**Team owner:** Pat Owner" in esso.content and "(Team team board)" in esso.content
        acts = {a.title: a for a in db.query(ActionItem).filter(ActionItem.description.like("%Source: monday · task%")).all()}
        assert set(acts) == {"monday: Contract amendment", "monday: Closed topic"} and str(acts["monday: Contract amendment"].due_date) == "2026-11-30"
        again = run_sync(db, cfg, ["monday"], dry_run=False)
        assert again["created"] == {}                                          # delta only
        cache = MondayCache(tmp_path / "m.json").load()
        groups = summarize_for_account(cache, "Mondayco", {"1": "Mondayco"})
        assert {g["group"]: (g["items"], g["open"]) for g in groups} == {"New Q4": (1, 1), "DI": (2, 1)}
        assert "secret-token" not in (tmp_path / "m.json").read_text()
    finally:
        db.close()


def test_column_roles_can_be_configured():
    from app.services.monday_source import Columns, is_open, item_due, item_markdown, owners

    item = {"board": "B", "group": "", "subitems": [], "updates": [],
            "columns": {"State": "Finished", "Deadline": "2026-12-01", "Lead": "Pat Owner", "Contact": "Kim Buyer"}}
    cols = Columns({"status": ["State"], "due": ["Deadline"], "owner": ["Lead"], "done": ["finished"],
                    "labels": {"Lead": "Our lead", "Contact": "Customer contact"}})
    assert not is_open(item, cols) and item_due(item, cols) == "2026-12-01" and owners(item, cols) == ["Pat Owner"]
    md = item_markdown(item, cols)
    assert "**Our lead:** Pat Owner" in md and "**Customer contact:** Kim Buyer" in md
    assert is_open(item) and owners(item) == []                              # the defaults know none of these columns
