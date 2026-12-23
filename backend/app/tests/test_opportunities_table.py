"""Opportunities as a real table: stable ids, JSON -> table migration, join-row cleanup, account compat view."""
import json
import os
import sys
import tempfile

from sqlalchemy import event, text

_DB_PATH = os.path.join(tempfile.gettempdir(), "opportunities_table.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.migrations.scripts import m0011_opportunities_table  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.models.opportunity import Opportunity, OpportunityActionItem, OpportunityNote  # noqa: E402

init_db()
client = TestClient(app)


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _note(account_id, title="Note"):
    response = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": "x"})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _activity(account_id, title="Activity"):
    response = client.post("/api/action-items", json={"title": title, "account_id": account_id})
    assert response.status_code in (200, 201), response.text
    return response.json()["id"]


def _opp(account_id, title, link, **extra):
    response = client.post("/api/opportunities", json={"title": title, "link": link, "account_id": account_id, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def _rows(account_id):
    with SessionLocal() as db:
        return [
            (o.title, o.position, o.note_ids, o.action_item_ids)
            for o in db.query(Opportunity).filter(Opportunity.account_id == account_id).order_by(Opportunity.position)
        ]


def test_ids_are_stable_integers_and_survive_a_sibling_delete():
    account_id = _account("Stable")
    first, second, third = (_opp(account_id, t, f"https://box.example/{t}") for t in ("a", "b", "c"))
    assert all(isinstance(o["id"], int) for o in (first, second, third))

    assert client.delete(f"/api/opportunities/{first['id']}").status_code == 200
    assert client.get(f"/api/opportunities/{first['id']}").status_code == 404
    assert client.put(f"/api/opportunities/{first['id']}", json={"title": "wrong deal"}).status_code == 404
    # the later deals keep their ids (no shifting) and are untouched
    assert client.get(f"/api/opportunities/{third['id']}").json()["title"] == "c"
    assert client.put(f"/api/opportunities/{second['id']}", json={"title": "b2"}).json()["title"] == "b2"
    assert client.get(f"/api/opportunities/{third['id']}").json()["title"] == "c"

    # legacy '<account_id>:<index>' form still resolves for one release; garbage is a 400
    assert client.get(f"/api/opportunities/{account_id}:0").json()["id"] == second["id"]
    assert client.get(f"/api/opportunities/{account_id}:9").status_code == 404
    assert client.get("/api/opportunities/nope").status_code == 400


def test_ids_of_deleted_opportunities_are_never_reused():
    account_id = _account("No reuse")
    newest = _opp(account_id, "newest", "https://box.example/reuse-1")
    assert client.delete(f"/api/opportunities/{newest['id']}").status_code == 200
    fresh = _opp(account_id, "fresh", "https://box.example/reuse-2")
    assert fresh["id"] != newest["id"]
    assert client.get(f"/api/opportunities/{newest['id']}").status_code == 404


def test_moving_to_another_account_keeps_the_id_and_positions_it_last():
    a1, a2 = _account("Move from"), _account("Move to")
    _opp(a2, "existing", "https://box.example/existing")
    opp = _opp(a1, "moving", "https://box.example/moving")
    moved = client.put(f"/api/opportunities/{opp['id']}", json={"account_id": a2}).json()
    assert moved["id"] == opp["id"] and moved["account_id"] == a2
    assert [r[0] for r in _rows(a2)] == ["existing", "moving"] and _rows(a1) == []
    assert client.put(f"/api/opportunities/{opp['id']}", json={"account_id": 999999}).status_code == 404


def test_note_links_are_validated_and_removed_with_the_note_or_activity():
    account_id = _account("Links")
    keep, gone = _note(account_id, "keep"), _note(account_id, "gone")
    opp = _opp(account_id, "deal", "https://box.example/deal", note_ids=[keep, gone])
    assert opp["note_ids"] == sorted([keep, gone]) and opp["notes_count"] == 2
    assert client.post("/api/opportunities", json={"title": "x", "link": "https://x", "account_id": account_id, "note_ids": [999999]}).status_code == 422
    assert client.put(f"/api/opportunities/{opp['id']}", json={"note_ids": [999999]}).status_code == 422

    assert client.delete(f"/api/notes/{gone}").status_code == 204
    assert client.get(f"/api/opportunities/{opp['id']}").json()["note_ids"] == [keep]
    with SessionLocal() as db:
        assert db.query(OpportunityNote).filter(OpportunityNote.note_id == gone).count() == 0

    activity = _activity(account_id)
    with SessionLocal() as db:
        db.get(Opportunity, opp["id"]).set_action_item_ids([activity])
        db.commit()
    assert client.get(f"/api/opportunities/{opp['id']}").json()["action_item_ids"] == [activity]
    assert client.delete(f"/api/action-items/{activity}").status_code == 204
    with SessionLocal() as db:
        assert db.query(OpportunityActionItem).filter(OpportunityActionItem.action_item_id == activity).count() == 0
    assert client.get(f"/api/opportunities/{opp['id']}").json()["action_item_ids"] == []


def test_deleting_an_opportunity_or_account_removes_rows_and_links():
    account_id = _account("Cascade")
    note = _note(account_id)
    opp = _opp(account_id, "deal", "https://box.example/cascade", note_ids=[note])
    client.delete(f"/api/opportunities/{opp['id']}")
    with SessionLocal() as db:
        assert db.get(Opportunity, opp["id"]) is None
        assert db.query(OpportunityNote).filter(OpportunityNote.opportunity_id == opp["id"]).count() == 0

    other = _opp(account_id, "other", "https://box.example/other2")
    assert client.delete(f"/api/accounts/{account_id}").status_code == 204
    with SessionLocal() as db:
        assert db.get(Opportunity, other["id"]) is None


def test_account_compat_view_reads_and_syncs_rows_keeping_ids():
    account_id = _account("Compat")
    note = _note(account_id)
    kept = _opp(account_id, "kept", "https://box.example/kept", note_ids=[note], stage="qualify", amount=10)
    dropped = _opp(account_id, "dropped", "https://box.example/dropped")

    shown = client.get(f"/api/accounts/{account_id}").json()["salesforce_opportunities"]
    assert [o["id"] for o in shown] == [kept["id"], dropped["id"]]
    assert shown[0]["note_ids"] == [note] and shown[0]["stage"] == "qualify" and shown[0]["amount"] == 10

    # whole-list update as the note editor / links card send it: existing ids stay, a new link is added,
    # a missing entry is deleted, an unknown note id is dropped
    edited = [
        {**shown[0], "title": "kept (renamed)"},
        {"title": "fresh", "link": "https://box.example/fresh", "note_ids": [999999, note]},
    ]
    response = client.put(f"/api/accounts/{account_id}", json={"salesforce_opportunities": edited})
    assert response.status_code == 200, response.text
    after = response.json()["salesforce_opportunities"]
    assert [o["title"] for o in after] == ["kept (renamed)", "fresh"]
    assert after[0]["id"] == kept["id"] and after[0]["stage"] == "qualify"
    assert after[1]["note_ids"] == [note] and after[1]["id"] not in (kept["id"], dropped["id"])
    assert client.get(f"/api/opportunities/{dropped['id']}").status_code == 404

    # an entry matched by link (no id sent) is the same deal
    again = client.put(f"/api/accounts/{account_id}", json={"salesforce_opportunities": [{"title": "kept", "link": "https://box.example/kept"}]}).json()
    assert again["salesforce_opportunities"][0]["id"] == kept["id"]
    assert client.put(f"/api/accounts/{account_id}", json={"salesforce_opportunities": []}).json()["salesforce_opportunities"] == []
    assert _rows(account_id) == []


def test_account_can_be_created_with_opportunities():
    response = client.post("/api/accounts", json={"name": "With links", "salesforce_opportunities": [
        {"title": "Deal", "link": "https://box.example/new", "stage": "design"},
    ]})
    assert response.status_code in (200, 201), response.text
    created = response.json()["salesforce_opportunities"]
    assert len(created) == 1 and isinstance(created[0]["id"], int) and created[0]["stage"] == "design"
    assert client.get(f"/api/opportunities/{created[0]['id']}").json()["account_name"] == "With links"


def test_migration_copies_the_json_list_in_order_and_is_idempotent():
    account_id = _account("Migrated")
    empty_id = _account("No opportunities")
    note = _note(account_id)
    with SessionLocal() as db:
        note_ids = {row[0] for row in db.query(Note.id)}
    activity = _activity(account_id)
    while activity in note_ids:  # an id that is both is read as the note, so use one that is only an activity
        activity = _activity(account_id)
    legacy = [
        {"title": "Deal A", "link": "https://acme.lightning.force.com/lightning/r/Opportunity/006gR000006VfcvQAC/view",
         "note_ids": [note, activity, 999999], "archived": True, "stage": "closed", "outcome": "won",
         "amount": 1500.5, "currency": "eur", "last_checked": "2026-10-01"},
        "garbage",
        {"title": "no link"},
        {"title": "Box", "link": "https://app.box.com/folder/1", "note_id": note},
        {"title": "Plain", "link": "https://example.com", "outcome": "won", "stage": "bogus", "amount": -5},
    ]
    with SessionLocal() as db:
        db.get(Account, account_id)._salesforce_opportunities = json.dumps(legacy)
        db.get(Account, empty_id)._salesforce_opportunities = "not json"
        db.commit()
    assert _rows(account_id) == []

    for _ in range(2):  # the second run must not duplicate anything
        with engine.begin() as conn:
            m0011_opportunities_table.up(conn)
        rows = _rows(account_id)
        assert [r[0] for r in rows] == ["Deal A", "Box", "Plain"]
        assert [r[1] for r in rows] == [0, 1, 2]  # position = index among the valid entries
        assert rows[0][2] == [note] and rows[0][3] == [activity]  # stale 999999 dropped, activity kept separately
        assert rows[1][2] == [note] and rows[2][2] == []
    assert _rows(empty_id) == []

    listed = {o["title"]: o for o in client.get("/api/opportunities", params={"account_id": account_id, "archived": True}).json()}
    deal = listed["Deal A"]
    assert (deal["stage"], deal["outcome"], deal["amount"], deal["currency"], deal["last_checked"]) == ("closed", "won", 1500.5, "EUR", "2026-10-01")
    assert deal["sf_id"] == "006gR000006VfcvQAC" and deal["archived"] is True
    plain = client.get("/api/opportunities", params={"account_id": account_id}).json()
    assert {o["title"]: (o["stage"], o["outcome"], o["amount"]) for o in plain} == {"Box": (None, None, None), "Plain": (None, None, None)}

    # the legacy JSON column is left as it was (rollback copy)
    with SessionLocal() as db:
        assert json.loads(db.get(Account, account_id)._salesforce_opportunities) == legacy


def _join_counts(opportunity_id):
    with SessionLocal() as db:
        return (
            db.query(OpportunityNote).filter(OpportunityNote.opportunity_id == opportunity_id).count(),
            db.query(OpportunityActionItem).filter(OpportunityActionItem.opportunity_id == opportunity_id).count(),
        )


def _dangling_join_rows():
    with SessionLocal() as db:
        return (
            db.execute(text("SELECT COUNT(*) FROM opportunity_notes WHERE note_id NOT IN (SELECT id FROM notes)")).scalar(),
            db.execute(text("SELECT COUNT(*) FROM opportunity_action_items WHERE action_item_id NOT IN (SELECT id FROM action_items)")).scalar(),
        )


def _fk_on(dbapi_connection, _record):
    dbapi_connection.execute("PRAGMA foreign_keys=ON")


def _delete_account_with_other_deal(fk_on, use_mcp):
    """A deal on account B links a note and an activity of account A; deleting A must clear those rows."""
    account_a, account_b = _account("Doomed"), _account("Survivor")
    note_a, note_b = _note(account_a, "a note"), _note(account_b, "b note")
    activity_a, activity_b = _activity(account_a), _activity(account_b)
    deal_b = _opp(account_b, "cross", "https://box.example/cross", note_ids=[note_a, note_b])
    own_a = _opp(account_a, "own", "https://box.example/own", note_ids=[note_a])
    with SessionLocal() as db:
        db.get(Opportunity, deal_b["id"]).set_action_item_ids([activity_a, activity_b])
        db.commit()
    assert _join_counts(deal_b["id"]) == (2, 2)

    if fk_on:
        event.listen(engine, "connect", _fk_on)
        engine.dispose()  # new connections get the pragma
    try:
        if fk_on:
            with engine.connect() as conn:
                assert conn.execute(text("PRAGMA foreign_keys")).scalar() == 1
        if use_mcp:
            from app.api.mcp import _delete_account

            with SessionLocal() as db:
                assert _delete_account(db, {"account_id": account_a})["deleted"] is True
        else:
            assert client.delete(f"/api/accounts/{account_a}").status_code == 204
    finally:
        if fk_on:
            event.remove(engine, "connect", _fk_on)
            engine.dispose()

    assert _join_counts(deal_b["id"]) == (1, 1)
    detail = client.get(f"/api/opportunities/{deal_b['id']}").json()
    assert detail["note_ids"] == [note_b] and detail["action_item_ids"] == [activity_b]
    assert client.get(f"/api/opportunities/{own_a['id']}").status_code == 404
    assert _dangling_join_rows() == (0, 0)


def test_deleting_an_account_purges_links_from_deals_on_other_accounts_fk_off():
    _delete_account_with_other_deal(fk_on=False, use_mcp=False)


def test_deleting_an_account_purges_links_from_deals_on_other_accounts_fk_on():
    _delete_account_with_other_deal(fk_on=True, use_mcp=False)


def test_mcp_delete_account_purges_links_from_deals_on_other_accounts():
    _delete_account_with_other_deal(fk_on=False, use_mcp=True)
    _delete_account_with_other_deal(fk_on=True, use_mcp=True)


def test_cross_account_links_are_allowed_and_deleting_the_note_or_activity_clears_them():
    account_a, account_b = _account("Linked from"), _account("Linked to")
    note_a, activity_a = _note(account_a), _activity(account_a)
    deal = _opp(account_b, "cross", "https://box.example/cross-links", note_ids=[note_a])
    with SessionLocal() as db:
        db.get(Opportunity, deal["id"]).set_action_item_ids([activity_a])
        db.commit()
    assert client.delete(f"/api/notes/{note_a}").status_code == 204
    assert client.delete(f"/api/action-items/{activity_a}").status_code == 204
    assert _join_counts(deal["id"]) == (0, 0)


def test_transient_account_setter_drops_unverifiable_link_ids_and_never_raises():
    account = Account(name="Transient")
    account.salesforce_opportunities = [
        {"title": "Deal", "link": "https://box.example/transient", "note_ids": [1, 2, "x", True], "action_item_ids": [3], "stage": "qualify"},
        {"title": "", "link": "https://box.example/skipped"},
        "not a dict",
    ]
    assert len(account.opportunities) == 1
    deal = account.opportunities[0]
    assert deal.title == "Deal" and deal.stage == "qualify"
    assert deal.note_ids == [] and deal.action_item_ids == []
    account.salesforce_opportunities = None
    assert account.opportunities == []


def test_create_account_keeps_valid_cross_account_links_and_drops_unknown_ids():
    other = _account("Owner of the note")
    note, activity = _note(other), _activity(other)
    response = client.post("/api/accounts", json={"name": "New with links", "salesforce_opportunities": [
        {"title": "Deal", "link": "https://box.example/create-links", "note_ids": [note, 999999], "action_item_ids": [activity, 999999]},
    ]})
    assert response.status_code in (200, 201), response.text
    deal = client.get(f"/api/opportunities/{response.json()['salesforce_opportunities'][0]['id']}").json()
    assert deal["note_ids"] == [note] and deal["action_item_ids"] == [activity]
    assert _dangling_join_rows() == (0, 0)


def test_update_links_activities_and_rejects_unknown_ones():
    """The pipeline review links a new next step to the opportunity through PUT action_item_ids."""
    account_id = _account("Review links")
    opp = _opp(account_id, "Deal with next step", "https://example.lightning.force.com/006A")
    step = _activity(account_id, "Send the sizing")
    updated = client.put(f"/api/opportunities/{opp['id']}", json={"action_item_ids": [step, step]})
    assert updated.status_code == 200
    assert updated.json()["action_item_ids"] == [step]
    assert client.put(f"/api/opportunities/{opp['id']}", json={"action_item_ids": [999999]}).status_code == 404
    assert client.get(f"/api/opportunities/{opp['id']}").json()["action_item_ids"] == [step]
    cleared = client.put(f"/api/opportunities/{opp['id']}", json={"action_item_ids": []})
    assert cleared.json()["action_item_ids"] == []


def test_linking_one_note_keeps_the_notes_another_window_linked():
    from app.api import mcp_manage

    account_id = _account("Two windows")
    first, second, third = (_note(account_id, t) for t in ("first", "second", "third"))
    opp = _opp(account_id, "deal", "https://example.com/two-windows", note_ids=[first])
    url = f"/api/opportunities/{opp['id']}"
    # both windows loaded [first]; one links the second note, the other then takes the first one off
    assert client.put(url, json={"add_note_ids": [second]}).json()["note_ids"] == [first, second]
    assert client.put(url, json={"remove_note_ids": [first]}).json()["note_ids"] == [second]
    # again is no error and makes no second row
    assert client.put(url, json={"add_note_ids": [second], "remove_note_ids": [first]}).json()["note_ids"] == [second]
    assert client.put(url, json={"add_note_ids": [999999]}).status_code == 422
    with SessionLocal() as db:
        done = mcp_manage._update_opportunity(db, {"opportunity_id": opp["id"], "add_note_ids": [third], "remove_note_ids": [second]})
        assert done["opportunity"]["note_ids"] == [third]


def test_account_chat_cannot_link_a_note_of_another_account():
    from app.services.agent_service import scope_violation

    mine, other = _account("Chat account"), _account("Other account")
    own_note, foreign_note = _note(mine), _note(other)
    opp = _opp(mine, "deal", "https://example.com/chat-scope")
    with SessionLocal() as db:
        for key in ("note_ids", "add_note_ids", "remove_note_ids"):
            args = {"opportunity_id": opp["id"], key: [own_note]}
            assert scope_violation(db, "bublex_update_opportunity", args, mine) is None
            assert "another account" in scope_violation(db, "bublex_update_opportunity", {**args, key: [foreign_note]}, mine)
