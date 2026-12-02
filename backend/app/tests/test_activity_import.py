"""Pasted activities (JSON) -> activity notes: parsing, checks, matching, no duplicates, next-step activity."""
import json
import os
import sys
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_activity_import.db')}"
if os.path.exists(os.environ["DATABASE_URL"][10:]):
    os.remove(os.environ["DATABASE_URL"][10:])
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.database import SessionLocal, init_db  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services.activity_import import parse, run_import  # noqa: E402

init_db()
ENTRIES = [
    {"date": "2026-10-14", "account": "Importco Group", "type": "workshop", "outcome": "next_step", "role": "lead",
     "title": "CDC workshop with the FIS team", "notes": "PoC scope agreed.", "next_step": "Send the source tables", "due": "2026-10-24"},
    {"date": "14.10.2026", "account": "Importco", "title": "Bad date"},
    {"date": "2026-10-15", "account": "Nobody GmbH", "title": "Unknown account"},
    {"date": "2026-10-16", "account": "Importco", "type": "coffee", "title": "Odd type still imported"},
]


def test_parse_accepts_lists_objects_and_fenced_blocks():
    assert parse('[{"a": 1}]')[0] == [{"a": 1}]
    assert parse('{"entries": [{"a": 1}]}')[0] == [{"a": 1}]
    assert parse('Here you go:\n```json\n[{"a": 1}]\n```')[0] == [{"a": 1}]
    assert parse('{"a": 1}')[0] == [{"a": 1}]
    entries, err = parse("[{oops}]")
    assert entries == [] and err.startswith("Not valid JSON")


def test_preview_then_import_then_no_duplicates():
    db = SessionLocal()
    try:
        db.add(Account(name="Importco"))
        db.commit()
        prev = run_import(db, json.dumps(ENTRIES), dry_run=True)
        assert prev["ok"] and prev["imported"] == 2 and prev["rejected"] == 2
        assert prev["rows"][0]["matched"] == "Importco" and prev["rows"][1]["problems"] == ["date must be YYYY-MM-DD"]
        assert "no Bublex account matches 'Nobody GmbH'" in prev["rows"][2]["problems"][0]
        assert prev["rows"][3]["warnings"] == ["unknown type 'coffee'"]
        assert db.query(Note).filter(Note.content.like("%Source: activity · %")).count() == 0      # preview wrote nothing

        done = run_import(db, json.dumps(ENTRIES), dry_run=False)
        assert done["created"] == {"notes": 2, "activities": 1}
        note = db.query(Note).filter(Note.title == "2026-10-14 · CDC workshop with the FIS team").one()
        assert "Next step: Send the source tables (due 2026-10-24)" in note.content and "my role: lead" in note.content
        act = db.query(ActionItem).filter(ActionItem.title == "Send the source tables").one()
        assert str(act.due_date) == "2026-10-24"

        again = run_import(db, json.dumps(ENTRIES), dry_run=False)
        assert again["created"] == {}                                                              # same entries: no copies
    finally:
        db.close()


SUMMARY = {
    "week": "2026-CW42",
    "period": {"start": "2026-10-12", "end": "2026-10-18"},
    "themes": ["Digital Twin"],
    "activities": [
        {"type": "customer_account", "title": "Summaryco Digital Twin checkpoint", "status": "checkpoint completed; follow-up defined"},
        {"type": "sales_play", "title": "Real-time data play kickoff", "status": "alignment kickoff attended"},
        {"type": "initiative", "title": "Context initiative", "status": "approved; kickoff planned"},
    ],
    "open_followups": ["Get the Summaryco priority use case"],
    "needs_result": ["Use case defined"],
}


def test_a_weekly_summary_is_read_with_its_assumptions(monkeypatch):
    from app.services import activity_import

    entries, ignored = activity_import.normalize(SUMMARY, today="2026-10-17")
    assert ignored == ["needs_result", "themes"]
    first = entries[0]
    assert first["date"] == "2026-10-17"  # the period ends tomorrow: never after today
    assert first["type"] == "discovery" and first["outcome"] == "next_step" and first["notes"].startswith("Status: ")
    assert any("from the end of the period" in a for a in first["_assumed"])
    assert entries[1]["type"] == "enablement" and entries[1]["outcome"] == "held"
    assert entries[3] == {"title": "Get the Summaryco priority use case", "_followup": True, "date": "2026-10-17",
                          "outcome": "open", "_assumed": ["date 2026-10-17 from the end of the period"]}

    db = SessionLocal()
    try:
        db.add(Account(name="Summaryco")); db.commit()
        monkeypatch.setattr(activity_import, "normalize", lambda data: (entries, ignored))
        res = run_import(db, json.dumps(SUMMARY), dry_run=False, config={})
        rows = {r["title"]: r for r in res["rows"]}
        assert res["rejected"] == 0 and res["ignored"] == ["needs_result", "themes"]
        assert rows["Summaryco Digital Twin checkpoint"]["matched"] == "Summaryco"
        assert any("from the title" in w for w in rows["Summaryco Digital Twin checkpoint"]["warnings"])
        assert rows["Context initiative"]["matched"] == "General Activities"  # names no account
        todo = db.query(ActionItem).filter(ActionItem.title == "Get the Summaryco priority use case").first()
        assert todo is not None and todo.account.name == "Summaryco"
    finally:
        db.close()



def test_title_names_an_account_by_a_source_name():
    from types import SimpleNamespace

    from app.services.activity_import import guess_account

    accounts = [SimpleNamespace(id=1, name="Megacorp Group"), SimpleNamespace(id=2, name="Initrode")]
    cfg = {"account_map": {"MC Group": 1, "acct-x": 2}}
    assert guess_account("MC Digital Twin checkpoint", accounts, cfg).name == "Megacorp Group"
    assert guess_account("Initrode evaluation", accounts, cfg).name == "Initrode"
    assert guess_account("Focus time", accounts, cfg) is None



REPLY = """Most important result: Megacorp agreed the PoC scope [see recap].

Megacorp Group
- 2026-10-14 · Megacorp (Plant IT) · CDC workshop · lead · next step: success criteria

Open follow-ups
- Send the benchmark [owner: me, due 2026-10-21]

JSON for dashboard
{"entries": [{"id": "a-1", "date": "2026-10-14", "account": "Megacorp", "type": "workshop", "outcome": "next_step",
  "role": "lead", "title": "CDC workshop with Plant IT"}],
 "updates": [{"id": "a-0", "date": "2026-10-15", "account": "Megacorp", "title": "PoC licence approved", "outcome": "accepted"}]}
"""


def test_a_whole_assistant_reply_is_read():
    from app.services.activity_import import activities_json, parse_document

    entries, error, ignored = parse_document(REPLY)
    assert error == "" and ignored == []
    assert [e["title"] for e in entries] == ["CDC workshop with Plant IT", "Update: PoC licence approved"]
    assert activities_json(REPLY) is not None and activities_json("Thanks, see you Monday [1]") is None
    empty = parse_document("No PreSales activity found this week\nJSON for dashboard\n[]")
    assert empty[0] == [] and empty[1] == ""
