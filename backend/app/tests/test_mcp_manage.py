import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_mcp_manage_regression.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note_version import NoteVersion  # noqa: E402


init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


def _call(name: str, arguments: dict | None = None):
    response = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}},
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


def _call_error(name: str, arguments: dict | None = None) -> str:
    """A failing tool returns a normal result with isError true (see app/api/mcp_common.py); this is its text."""
    response = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}},
    )
    payload = response.json()
    assert "error" not in payload, payload
    assert payload["result"]["isError"] is True, payload
    return payload["result"]["content"][0]["text"]


def test_person_and_customer_can_be_created_and_assigned_to_an_account():
    account = _call("bublex_create_account", {"name": "Delta Automotive GmbH"})["account"]
    role = _call("bublex_create_role", {"name": "Confluent Sales"})["role"]

    person = _call(
        "bublex_create_person",
        {"name": "Robin Hall", "role": "confluent sales", "add_account_ids": [account["id"]]},
    )["person"]
    assert person["role"] == "Confluent Sales" and person["role_id"] == role["id"]
    assert [a["id"] for a in person["accounts"]] == [account["id"]]

    customer = _call(
        "bublex_create_customer",
        {"name": "Jamie Chen", "title": "CIO", "email": "o.hagel@example.com", "account_ids": [account["id"]]},
    )["customer"]
    assert customer["title"] == "CIO" and customer["accounts"][0]["name"] == "Delta Automotive GmbH"

    overview = _call("bublex_get_account_overview", {"name": "delta automotive"})
    assert "Robin Hall" in str(overview) and "Jamie Chen" in str(overview)


def test_create_returns_existing_record_instead_of_duplicating():
    first = _call("bublex_create_person", {"name": "Bärbel Quenzel"})
    again = _call("bublex_create_person", {"name": "baerbel quenzel"})
    assert first["created"] is True
    assert again["created"] is False and again["existing"][0]["id"] == first["person"]["id"]
    forced = _call("bublex_create_person", {"name": "Bärbel Quenzel", "allow_duplicate": True})
    assert forced["created"] is True

    customer = _call("bublex_create_customer", {"name": "Jane Doe", "email": "Jane@Example.com"})
    by_email = _call("bublex_create_customer", {"name": "J. Doe", "email": "jane@example.com"})
    assert by_email["created"] is False and by_email["existing"][0]["id"] == customer["customer"]["id"]

    account = _call("bublex_create_account", {"name": "Dup Account"})
    assert _call("bublex_create_account", {"name": "dup account"})["created"] is False
    assert account["created"] is True


def test_update_person_and_customer_with_add_remove_membership():
    a1 = _call("bublex_create_account", {"name": "Membership A"})["account"]
    a2 = _call("bublex_create_account", {"name": "Membership B"})["account"]
    person = _call("bublex_create_person", {"name": "Member Person", "account_ids": [a1["id"]]})["person"]

    updated = _call("bublex_update_person", {"person_id": person["id"], "add_account_ids": [a2["id"]]})["person"]
    assert sorted(a["id"] for a in updated["accounts"]) == sorted([a1["id"], a2["id"]])

    updated = _call("bublex_update_person", {"person_id": person["id"], "remove_account_ids": [a1["id"]], "name": "Member Renamed"})["person"]
    assert [a["id"] for a in updated["accounts"]] == [a2["id"]] and updated["name"] == "Member Renamed"

    cleared = _call("bublex_update_person", {"person_id": person["id"], "role_id": None})["person"]
    assert cleared["role"] is None

    customer = _call("bublex_create_customer", {"name": "Member Customer"})["customer"]
    updated = _call("bublex_update_customer", {"customer_id": customer["id"], "phone": "+49 1", "account_ids": [a1["id"], a2["id"]]})["customer"]
    assert updated["phone"] == "+49 1" and len(updated["accounts"]) == 2

    assert "Unknown role" in _call_error("bublex_update_person", {"person_id": person["id"], "role": "Nonexistent"})
    assert "Unknown account ids" in _call_error("bublex_update_person", {"person_id": person["id"], "add_account_ids": [99999]})


def test_update_account_edits_fields_team_customers_and_clusters():
    account = _call("bublex_create_account", {"name": "Edit Me"})["account"]
    person = _call("bublex_create_person", {"name": "Edit Team Person"})["person"]
    customer = _call("bublex_create_customer", {"name": "Edit Team Customer"})["customer"]
    cluster = _call("bublex_create_cluster", {"name": "Edit Cluster", "account_ids": []})["cluster"]

    updated = _call(
        "bublex_update_account",
        {
            "account_id": account["id"],
            "name": "Edited",
            "regional_zuordnung": "Bayern",
            "location_city": "Munich",
            "color": "#00634B",
            "add_person_ids": [person["id"]],
            "add_customer_ids": [customer["id"]],
            "add_cluster_ids": [cluster["id"]],
        },
    )["account"]
    assert (updated["name"], updated["regional_zuordnung"], updated["location_city"], updated["color"]) == ("Edited", "Bayern", "Munich", "#00634B")
    assert [p["id"] for p in updated["assigned_persons"]] == [person["id"]]
    assert [c["id"] for c in updated["assigned_customers"]] == [customer["id"]]
    assert [c["id"] for c in updated["clusters"]] == [cluster["id"]]

    cleared = _call("bublex_update_account", {"account_id": account["id"], "person_ids": [], "location_city": None})["account"]
    assert cleared["assigned_persons"] == [] and cleared["location_city"] is None and cleared["name"] == "Edited"

    clusters = _call("bublex_list_clusters")["items"]
    assert [a["id"] for a in next(c for c in clusters if c["id"] == cluster["id"])["accounts"]] == [account["id"]]
    _call("bublex_update_cluster", {"cluster_id": cluster["id"], "name": "Edit Cluster 2", "account_ids": []})
    assert _call("bublex_delete_cluster", {"cluster_id": cluster["id"]})["deleted"] is True


def test_roles_crud_and_delete_guard():
    role = _call("bublex_create_role", {"name": "Role Guard", "color": "#112233"})["role"]
    assert _call("bublex_create_role", {"name": "role guard"})["created"] is False
    updated = _call("bublex_update_role", {"role_id": role["id"], "description": "d"})["role"]
    assert updated["description"] == "d"
    _call("bublex_create_person", {"name": "Role Holder", "role_id": role["id"]})
    assert "still hold it" in _call_error("bublex_delete_role", {"role_id": role["id"]})
    free = _call("bublex_create_role", {"name": "Role Free"})["role"]
    assert _call("bublex_delete_role", {"role_id": free["id"]})["deleted"] is True
    assert any(r["name"] == "Role Guard" and r["persons_count"] == 1 for r in _call("bublex_list_roles")["items"])


def test_opportunities_can_be_added_updated_moved_and_deleted():
    a1 = _call("bublex_create_account", {"name": "Opp Account 1"})["account"]
    a2 = _call("bublex_create_account", {"name": "Opp Account 2"})["account"]
    note = _call("bublex_create_note", {"account_id": a1["id"], "title": "Opp note"})["note"]

    opp = _call("bublex_create_opportunity", {"account_id": a1["id"], "title": "Renewal", "link": "https://sf.example/1", "note_ids": [note["id"]]})["opportunity"]
    assert isinstance(opp["id"], int) and opp["note_ids"] == [note["id"]]
    assert _call("bublex_create_opportunity", {"account_id": a1["id"], "title": "Again", "link": "https://sf.example/1"})["created"] is False

    archived = _call("bublex_update_opportunity", {"opportunity_id": opp["id"], "archived": True, "title": "Renewal 2"})["opportunity"]
    assert archived["archived"] is True and archived["title"] == "Renewal 2"
    assert _call("bublex_list_opportunities", {"account_id": a1["id"], "include_archived": False})["total"] == 0

    moved = _call("bublex_update_opportunity", {"opportunity_id": opp["id"], "account_id": a2["id"]})["opportunity"]
    assert moved["account_id"] == a2["id"] and moved["id"] == opp["id"]  # moving keeps the stable id
    assert _call("bublex_list_opportunities", {"account_id": a1["id"]})["total"] == 0

    assert _call("bublex_delete_opportunity", {"opportunity_id": moved["id"]})["deleted"] is True
    assert "not found" in _call_error("bublex_delete_opportunity", {"opportunity_id": moved["id"]})
    assert "opportunity_id must be the integer id" in _call_error("bublex_delete_opportunity", {"opportunity_id": "nope"})


def test_opportunity_ids_are_stable_when_a_sibling_is_deleted():
    account = _call("bublex_create_account", {"name": "Stable ids"})["account"]
    first = _call("bublex_create_opportunity", {"account_id": account["id"], "title": "First", "link": "https://box.example/a"})["opportunity"]
    second = _call("bublex_create_opportunity", {"account_id": account["id"], "title": "Second", "link": "https://box.example/b"})["opportunity"]
    assert first["id"] != second["id"]

    _call("bublex_delete_opportunity", {"opportunity_id": first["id"]})
    # a stale id of the deleted deal must not hit the one that used to be behind it
    assert "not found" in _call_error("bublex_update_opportunity", {"opportunity_id": first["id"], "title": "Wrong deal"})
    assert _call("bublex_update_opportunity", {"opportunity_id": second["id"], "title": "Second 2"})["opportunity"]["title"] == "Second 2"
    # the legacy '<account_id>:<index>' form still resolves for now (index 0 is the surviving deal)
    legacy = _call("bublex_update_opportunity", {"opportunity_id": f"{account['id']}:0", "title": "Second 3"})["opportunity"]
    assert legacy["id"] == second["id"]


def test_deleting_a_note_or_activity_removes_its_opportunity_links():
    account = _call("bublex_create_account", {"name": "Cascade"})["account"]
    keep = _call("bublex_create_note", {"account_id": account["id"], "title": "Keep"})["note"]
    gone = _call("bublex_create_note", {"account_id": account["id"], "title": "Gone"})["note"]
    opp = _call("bublex_create_opportunity", {"account_id": account["id"], "title": "Deal", "link": "https://box.example/c", "note_ids": [keep["id"], gone["id"]]})["opportunity"]
    result = _call("bublex_delete_note", {"note_id": gone["id"]})
    assert result["opportunity_refs_removed"] == 1
    listed = _call("bublex_list_opportunities", {"account_id": account["id"]})["items"]
    assert [o["id"] for o in listed] == [opp["id"]] and listed[0]["note_ids"] == [keep["id"]]


def test_note_links_recurring_highlights_and_templates():
    account = _call("bublex_create_account", {"name": "Misc Account"})["account"]
    n1 = _call("bublex_create_note", {"account_id": account["id"], "title": "Source"})["note"]
    n2 = _call("bublex_create_note", {"account_id": account["id"], "title": "Target"})["note"]

    link = _call("bublex_create_note_link", {"source_note_id": n1["id"], "target_note_id": n2["id"], "link_type": "follows"})["link"]
    assert _call("bublex_create_note_link", {"source_note_id": n1["id"], "target_note_id": n2["id"], "link_type": "follows"})["created"] is False
    assert [l["id"] for l in _call("bublex_list_note_links", {"note_id": n2["id"]})["items"]] == [link["id"]]
    assert "itself" in _call_error("bublex_create_note_link", {"source_note_id": n1["id"], "target_note_id": n1["id"]})
    assert _call("bublex_delete_note_link", {"link_id": link["id"]})["deleted"] is True

    recurring = _call(
        "bublex_create_recurring_action_item",
        {"account_id": account["id"], "title": "Weekly sync", "recurrence_pattern": "weekly", "recurrence_day": 1},
    )["recurring_action_item"]
    assert recurring["recurrence_pattern"] == "weekly" and recurring["is_active"] is True
    paused = _call("bublex_update_recurring_action_item", {"recurring_action_item_id": recurring["id"], "is_active": False, "next_generation_date": "2030-01-01"})["recurring_action_item"]
    assert paused["is_active"] is False and paused["next_generation_date"] == "2030-01-01"
    assert _call("bublex_list_recurring_action_items", {"account_id": account["id"], "is_active": True})["items"] == []
    assert "recurrence_pattern" in _call_error("bublex_create_recurring_action_item", {"account_id": account["id"], "title": "x", "recurrence_pattern": "hourly"})
    assert _call("bublex_delete_recurring_action_item", {"recurring_action_item_id": recurring["id"]})["deleted"] is True

    highlight = _call("bublex_create_product_highlight", {"product_name": "nimbus", "is_competitor": False})["product_highlight"]
    assert _call("bublex_create_product_highlight", {"product_name": "Nimbus"})["created"] is False
    flipped = _call("bublex_update_product_highlight", {"highlight_id": highlight["id"], "is_competitor": True})["product_highlight"]
    assert flipped["is_competitor"] is True
    assert _call("bublex_delete_product_highlight", {"highlight_id": highlight["id"]})["deleted"] is True

    template = _call("bublex_create_note_template", {"name": "MCP Template", "content_template": "# {{title}}", "default_tags": ["a", "a", " b "]})["note_template"]
    assert template["default_tags"] == ["a", "b"] and template["is_system"] is False
    edited = _call("bublex_update_note_template", {"template_id": template["id"], "meeting_type": "customer"})["note_template"]
    assert edited["meeting_type"] == "customer"
    assert _call("bublex_delete_note_template", {"template_id": template["id"]})["deleted"] is True
    system = [t for t in _call("bublex_list_note_templates")["items"] if t["is_system"]]
    if system:
        assert "system template" in _call_error("bublex_delete_note_template", {"template_id": system[0]["id"]})


def test_update_note_moves_account_sets_location_parent_and_keeps_versions():
    a1 = _call("bublex_create_account", {"name": "Move From"})["account"]
    a2 = _call("bublex_create_account", {"name": "Move To"})["account"]
    parent = _call("bublex_create_note", {"account_id": a1["id"], "title": "Parent"})["note"]
    note = _call("bublex_create_note", {"account_id": a1["id"], "title": "Child", "content": "v1 text", "location_city": "Köln"})["note"]
    assert note["location_city"] == "Köln"

    updated = _call(
        "bublex_update_note",
        {"note_id": note["id"], "account_id": a2["id"], "parent_note_id": parent["id"], "location_address": "Hauptstr. 1", "content": "v2 text"},
    )["note"]
    assert updated["account_id"] == a2["id"] and updated["parent_note_id"] == parent["id"]
    assert updated["location_address"] == "Hauptstr. 1" and updated["content"] == "v2 text"

    db = SessionLocal()
    try:
        versions = db.query(NoteVersion).filter(NoteVersion.note_id == note["id"]).all()
        assert [(v.version_number, v.content) for v in versions] == [(1, "v1 text")]
    finally:
        db.close()

    # A second edit within the throttle window does not add another version.
    _call("bublex_update_note", {"note_id": note["id"], "content": "v3 text"})
    db = SessionLocal()
    try:
        assert db.query(NoteVersion).filter(NoteVersion.note_id == note["id"]).count() == 1
    finally:
        db.close()

    cleared = _call("bublex_update_note", {"note_id": note["id"], "parent_note_id": None})["note"]
    assert cleared["parent_note_id"] is None
    assert "own parent" in _call_error("bublex_update_note", {"note_id": note["id"], "parent_note_id": note["id"]})
    assert "not found" in _call_error("bublex_update_note", {"note_id": note["id"], "account_id": 99999})


def test_update_action_item_can_move_between_accounts():
    a1 = _call("bublex_create_account", {"name": "Item From"})["account"]
    a2 = _call("bublex_create_account", {"name": "Item To"})["account"]
    item = _call("bublex_create_action_item", {"account_id": a1["id"], "title": "Move me"})["action_item"]
    moved = _call("bublex_update_action_item", {"action_item_id": item["id"], "account_id": a2["id"], "position": 3})["action_item"]
    assert moved["account_id"] == a2["id"] and moved["position"] == 3


def test_new_tools_are_listed_with_correct_kinds():
    status = client.get("/api/mcp/status").json()
    kinds = {tool["name"]: tool["kind"] for tool in status["tools"]}
    assert kinds["bublex_create_person"] == "write"
    assert kinds["bublex_update_account"] == "write"
    assert kinds["bublex_list_roles"] == "read"
    assert kinds["bublex_delete_cluster"] == "delete"
    assert len(kinds) == len(status["tools"])


def test_opportunity_pipeline_fields_via_mcp():
    account = _call("bublex_create_account", {"name": "Pipeline MCP"})["account"]
    opp = _call(
        "bublex_create_opportunity",
        {"account_id": account["id"], "title": "Deal", "link": "https://x.lightning.force.com/lightning/r/Opportunity/006gR000006VfcvQAC/view", "stage": "qualify", "amount": 5000, "currency": "eur"},
    )["opportunity"]
    assert (opp["stage"], opp["amount"], opp["currency"], opp["sf_id"]) == ("qualify", 5000, "EUR", "006gR000006VfcvQAC")

    won = _call("bublex_update_opportunity", {"opportunity_id": opp["id"], "stage": "closed", "outcome": "won", "last_checked": "2026-10-01"})["opportunity"]
    assert (won["stage"], won["outcome"], won["last_checked"]) == ("closed", "won", "2026-10-01")

    assert "outcome is only allowed" in _call_error("bublex_update_opportunity", {"opportunity_id": opp["id"], "stage": "engage"})
    cleared = _call("bublex_update_opportunity", {"opportunity_id": opp["id"], "stage": None, "outcome": None, "amount": None})["opportunity"]
    assert cleared["stage"] is None and cleared["amount"] is None


def test_opportunity_defaults_filters_and_summary_via_mcp():
    account = _call("bublex_create_account", {"name": "Defaults MCP"})["account"]
    sf = "https://x.lightning.force.com/lightning/r/Opportunity/006gR000006VfcvQAC/view"
    default = _call("bublex_create_opportunity", {"account_id": account["id"], "title": "Default", "link": sf})["opportunity"]
    assert (default["stage"], default["amount"], default["currency"]) == ("engage", 5000, "EUR")

    other = "https://x.lightning.force.com/lightning/r/Opportunity/006gR000006VfcvQAD/view"
    custom = _call("bublex_create_opportunity", {"account_id": account["id"], "title": "Custom", "link": other, "stage": "propose", "amount": None})["opportunity"]
    assert (custom["stage"], custom["amount"], custom["currency"]) == ("propose", None, "EUR")

    plain = _call("bublex_create_opportunity", {"account_id": account["id"], "title": "Box", "link": "https://app.box.com/folder/1"})["opportunity"]
    assert plain["stage"] is None and plain["amount"] is None

    assert _call("bublex_list_opportunities", {"account_id": account["id"], "stage": "propose"})["total"] == 1
    assert _call("bublex_list_opportunities", {"account_id": account["id"], "stale_days": 14})["total"] == 2  # never checked; plain link has no stage

    summary = _call("bublex_get_opportunity_summary", {"account_id": account["id"]})
    assert summary["open"] == {"count": 2, "amount": {"EUR": 5000}}
    assert summary["by_stage"]["engage"]["count"] == 1
    assert summary["untracked"] == 1 and summary["stale"] == 2
    assert "not found" in _call_error("bublex_get_opportunity_summary", {"account_id": 999999}).lower()


def test_person_contact_details_over_mcp():
    person = _call("bublex_create_person", {"name": "Contact Person", "title": "SE", "email": "c@example.com"})["person"]
    assert person["title"] == "SE" and person["email"] == "c@example.com" and person["phone"] is None
    updated = _call("bublex_update_person", {"person_id": person["id"], "phone": "+49 2", "address": "Main St 1", "email": None})["person"]
    assert updated["phone"] == "+49 2" and updated["address"] == "Main St 1" and updated["email"] is None and updated["title"] == "SE"
