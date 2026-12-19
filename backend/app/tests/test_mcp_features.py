"""A switched-off feature offers no MCP tools: not in tools/list, not to the AI Bubbler, and a call is refused."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_mcp_features.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.api import mcp_features  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.features import FEATURES, set_enabled  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _listed():
    return {t["name"] for t in mcp_api._listed_tools()}


def _flag(key, on):
    db = SessionLocal()
    try:
        set_enabled(db, key, on)
    finally:
        db.close()


def test_every_switch_is_decided_and_every_mapped_tool_exists():
    names = {t["name"] for t in mcp_api.TOOLS}
    mapped = {f for flags in mcp_features.tool_features().values() for f in flags}
    keys = {f.key for f in FEATURES}
    assert set(mcp_features.tool_features()) <= names
    assert mapped <= keys
    undecided = keys - mapped - set(mcp_features.FLAGS_WITHOUT_TOOLS)
    assert not undecided, f"decide for these switches which MCP tools they hide (mcp_features.py): {sorted(undecided)}"


def test_switched_off_feature_hides_and_refuses_its_tools():
    _flag("goals", True)
    assert "bublex_list_goals" in _listed()
    _flag("goals", False)
    try:
        listed = _listed()
        assert "bublex_list_goals" not in listed and "bublex_scan_goals" not in listed
        assert "bublex_list_notes" in listed  # the core stays
        out = mcp_api._call_tool({"name": "bublex_list_goals", "arguments": {}})
        assert out["isError"] and "switched off" in out["content"][0]["text"]
        from app.services import agent_service
        assert "bublex_list_goals" not in agent_service.active_tool_names("external")
    finally:
        _flag("goals", True)
    # a sub-switch hides only its own tools
    _flag("goal_matching", False)
    try:
        listed = _listed()
        assert "bublex_list_goals" in listed and "bublex_scan_goals" not in listed
    finally:
        _flag("goal_matching", True)


def test_features_off_by_default_offer_no_tools():
    db = SessionLocal()
    try:
        off = mcp_features.disabled_flags(db)
    finally:
        db.close()
    listed = _listed()
    for name, flags in mcp_features.tool_features().items():
        if set(flags) & off:
            assert name not in listed, name


# ---------------------------------------------------------------- every tool is decided; the admin switch


def _call(name, arguments=None):
    return mcp_api._call_tool({"name": name, "arguments": arguments or {}})


def test_every_tool_is_mapped_to_a_switch_or_always_on():
    names = {t["name"] for t in mcp_api.TOOLS}
    mapped, always = set(mcp_features.tool_features()), mcp_features.always_on_names()
    undecided = names - mapped - always
    assert not undecided, (
        f"decide for these tools who gets them: map them to a switch in mcp_features._build(), or add them to "
        f"ALWAYS_ON_TOOLS when every assistant needs them: {sorted(undecided)}"
    )
    assert not (mapped & always), f"mapped to a switch and always on at the same time: {sorted(mapped & always)}"
    assert always <= names, f"ALWAYS_ON_TOOLS names tools that do not exist: {sorted(always - names)}"
    # a tool that deletes is never always on: it follows the switch mcp_admin_tools
    assert all(mcp_api._tool_kind(n) != "delete" for n in always)
    for name in names:
        if mcp_api._tool_kind(name) == "delete":
            assert mcp_features.ADMIN_SWITCH in mcp_features.tool_features()[name], name


def test_the_plan_and_the_status_tools_are_behind_no_switch():
    """CLAUDE.md section 9: the plan and the note limit stay visible; so do the read-only status tools."""
    everything_off = {f.key for f in FEATURES}
    for name in ("bublex_get_sponsorship", "bublex_create_note", "bublex_list_notes", "bublex_get_note", "bublex_search_notes",
                 "bublex_export_data", "bublex_archive", "bublex_list_backups", "bublex_get_doctor", "bublex_stop_ai_task"):
        assert mcp_features.blocked_by(name, everything_off) is None, name


def test_admin_switch_hides_and_refuses_delete_import_and_maintenance_tools():
    listed = _listed()
    assert {"bublex_delete_note", "bublex_run_auto_archive", "bublex_import_csv"} <= listed  # on by default
    _flag("mcp_admin_tools", False)
    try:
        listed = _listed()
        for name in ("bublex_delete_note", "bublex_delete_account", "bublex_delete_goal", "bublex_run_auto_archive",
                     "bublex_update_auto_archive_settings", "bublex_update_attachment_storage", "bublex_import_csv", "bublex_reindex_notes"):
            assert name not in listed, name
        for name in ("bublex_get_sponsorship", "bublex_get_index_health", "bublex_get_auto_archive_status", "bublex_stop_ai_task",
                     "bublex_list_backups", "bublex_archive", "bublex_create_note", "bublex_list_goals"):
            assert name in listed, name
        assert all(mcp_api._tool_kind(n) != "delete" for n in listed)
        out = _call("bublex_delete_note", {"note_id": 1})
        assert out["isError"] and "switched off" in out["content"][0]["text"] and "Assistants" in out["content"][0]["text"]
        assert not _call("bublex_get_sponsorship").get("isError")
        from app.services import agent_service
        assert "bublex_delete_note" not in agent_service.active_tool_names("external")
        assert "bublex_delete_note" not in client.get("/mcp").json()["tools"]  # the metadata follows the switches too
        admin_set = {t["name"] for t in mcp_api._listed_tools("admin")}
        assert "bublex_delete_note" not in admin_set and "bublex_get_sponsorship" in admin_set  # a toolset never brings a tool back
    finally:
        _flag("mcp_admin_tools", True)
    assert "bublex_delete_note" in client.get("/mcp").json()["tools"]


def test_a_feature_tool_that_deletes_needs_both_switches_and_the_refusal_names_the_one_that_is_off():
    assert mcp_features.tool_features()["bublex_delete_goal"] == ("goals", "mcp_admin_tools")
    assert mcp_features.blocked_by("bublex_delete_goal", {"mcp_admin_tools"}) == "mcp_admin_tools"
    assert mcp_features.blocked_by("bublex_delete_goal", {"goals", "mcp_admin_tools"}) == "goals"
    assert "Goals" in mcp_features.off_message("goals")


def test_stacked_note_link_follows_the_stacks_switch():
    account = _call("bublex_create_account", {"name": "Switch Test Acme Retail"})["structuredContent"]["account"]
    notes = [_call("bublex_create_note", {"account_id": account["id"], "title": f"Stack switch {i}"})["structuredContent"]["note"] for i in (1, 2, 3)]
    _flag("related_note_stacks", False)
    try:
        out = _call("bublex_create_note_link", {"source_note_id": notes[0]["id"], "target_note_id": notes[1]["id"], "link_type": "stacked"})
        assert out["isError"] and "switched off" in out["content"][0]["text"]
        ok = _call("bublex_create_note_link", {"source_note_id": notes[0]["id"], "target_note_id": notes[1]["id"], "link_type": "related"})
        assert not ok.get("isError")
    finally:
        _flag("related_note_stacks", True)
    assert not _call("bublex_create_note_link", {"source_note_id": notes[0]["id"], "target_note_id": notes[2]["id"], "link_type": "stacked"}).get("isError")


# ---------------------------------------------------------------- what the list costs, and what is used


def test_features_api_says_which_tools_and_tokens_a_switch_decides():
    rows = {f["key"]: f for f in client.get("/api/admin/features").json()}
    goals = rows["goals"]
    assert goals["mcp_tools"] >= 20 and goals["mcp_tokens"] > 1000 and goals["mcp_tools_offered"] == goals["mcp_tools"]
    admin = rows["mcp_admin_tools"]
    assert admin["enabled"] is True and admin["default"] is True and admin["requires_db"] is False
    assert admin["mcp_tools"] >= 30 and admin["mcp_tokens"] > 3000
    assert rows["page_tabs"]["mcp_tools"] == 0 and rows["page_tabs"]["mcp_tokens"] == 0  # a switch without tools
    # a tool of a feature that is off by default is counted, but not offered
    assert rows["webhooks"]["mcp_tools"] == 5 and rows["webhooks"]["mcp_tools_offered"] == 0
    changed = client.put("/api/admin/features/mcp_admin_tools", json={"enabled": False}).json()
    try:
        assert changed["enabled"] is False and changed["mcp_tools_offered"] == 0 and changed["mcp_tools"] == admin["mcp_tools"]
    finally:
        client.put("/api/admin/features/mcp_admin_tools", json={"enabled": True})


def test_status_endpoint_is_the_server_url():
    """The Connect tab builds the copied setup from ``endpoint``; it must stay the URL (it once held the last tool row)."""
    assert client.get("/api/mcp/status").json()["endpoint"] == "http://testserver/mcp"


def test_status_reports_tokens_toolsets_and_hidden_tools():
    body = client.get("/api/mcp/status").json()
    tools = {t["name"]: t for t in body["tools"]}
    assert body["tokens_offered"] == sum(t["tokens"] for t in body["tools"]) > 10000
    assert body["tokens_hidden"] == sum(t["tokens"] for t in body["hidden_tools"]) > 0
    assert tools["bublex_find"]["toolsets"] == ["read", "core"] and tools["bublex_create_note"]["toolsets"] == ["core"]
    assert tools["bublex_delete_note"]["toolsets"] == [] and tools["bublex_delete_note"]["tokens"] > 0
    hidden = {t["name"]: t for t in body["hidden_tools"]}
    assert hidden["bublex_list_webhooks"]["feature_key"] == "webhooks" and hidden["bublex_list_webhooks"]["tokens"] > 0
    core = sum(t["tokens"] for t in body["tools"] if "core" in t["toolsets"])
    assert core < 10500, f"?toolset=core costs about {core} tokens; keep the daily set near 10,000"


def test_tool_calls_are_counted_by_name_only_and_can_be_reset():
    import json as _json

    from app.services import mcp_usage

    mcp_usage.reset()
    _call("bublex_find", {"query": "zzz-secret-query"})
    _call("bublex_find", {"query": "another"})
    assert _call("bublex_get_note", {"note_id": 99999999})["isError"]
    _call("synaptik_find", {"query": "old name"})  # counted under the new name
    used = mcp_usage.snapshot()["tools"]
    assert used["bublex_find"]["calls"] == 3 and used["bublex_find"]["errors"] == 0 and used["bublex_find"]["last_used"]
    assert used["bublex_get_note"] == {"calls": 1, "errors": 1, "last_used": used["bublex_get_note"]["last_used"]}
    assert "synaptik_find" not in used
    mcp_usage.flush()
    text = mcp_usage.usage_path().read_text(encoding="utf-8")
    assert "zzz-secret-query" not in text and "99999999" not in text  # names and numbers only, never arguments
    assert set(_json.loads(text)) == {"since", "tools"}
    row = next(t for t in client.get("/api/mcp/status").json()["tools"] if t["name"] == "bublex_find")
    assert row["calls"] == 3 and row["last_used"]
    assert "usage_since" in client.post("/api/mcp/usage/reset").json()
    assert mcp_usage.snapshot()["tools"] == {}
    assert next(t for t in client.get("/api/mcp/status").json()["tools"] if t["name"] == "bublex_find")["calls"] == 0
    # an unknown tool is a protocol error and leaves no row
    try:
        _call("bublex_no_such_tool")
    except Exception:  # noqa: BLE001
        pass
    assert "bublex_no_such_tool" not in mcp_usage.snapshot()["tools"]


def test_status_groups_every_tool_by_topic():
    """Settings → MCP → Tools lists the tools in topics: the core topics, one per feature switch with its own tools,
    and a delete tool of the core next to its create/update/list sibling."""
    status = client.get("/api/mcp/status").json()
    tools = {t["name"]: t for t in status["tools"]}
    assert all(t["topic"] for t in tools.values())
    assert all(t["topic"] for t in status["hidden_tools"])
    topics = {t["topic"] for t in tools.values()}
    assert 6 <= len(topics) <= 18, topics  # small enough to scan, no group per tool
    assert tools["bublex_delete_note"]["topic"] == tools["bublex_create_note"]["topic"] == "Notes"
    assert tools["bublex_delete_account"]["topic"] == tools["bublex_create_account"]["topic"]
    assert tools["bublex_create_note"]["topic_feature"] is None
    labels = {f.key: f.label for f in FEATURES}
    for name in ("bublex_list_goals", "bublex_delete_goal", "bublex_check_note_goals"):
        if name in tools:
            assert tools[name]["topic"] == labels["goals"] and tools[name]["topic_feature"] == "goals"
    assert tools["bublex_import_csv"]["topic"] == mcp_features.MAINTENANCE_TOPIC
    for t in tools.values():  # a topic that stands for a switch names a real switch
        assert t["topic_feature"] is None or t["topic_feature"] in labels


# ---------------------------------------------------------------- tools turned off by hand (Settings → MCP → Tools)


def _pick_off(names):
    return client.put("/api/mcp-settings/tools", json={"off": list(names)})


def test_a_tool_turned_off_by_hand_is_not_listed_and_a_call_is_refused():
    start = client.get("/api/mcp-settings/tools").json()
    assert {k: start[k] for k in ("off", "required", "customized", "preset")} == {
        "off": [], "required": list(mcp_features.REQUIRED_TOOLS), "customized": False, "preset": "all"}
    assert "bublex_list_tags" in _listed()
    body = _pick_off(["bublex_list_tags", "bublex_get_week_review"]).json()
    try:
        assert body["off"] == ["bublex_get_week_review", "bublex_list_tags"] and body["customized"] is True
        assert body["preset"] == "custom"
        assert client.get("/api/mcp-settings/tools").json()["off"] == body["off"]  # stored, read back by a new session
        listed = _listed()
        assert "bublex_list_tags" not in listed and "bublex_get_week_review" not in listed
        assert "bublex_list_notes" in listed
        assert "bublex_list_tags" not in client.get("/mcp").json()["tools"]  # the metadata follows the choice too
        rpc = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).json()
        assert "bublex_list_tags" not in {t["name"] for t in rpc["result"]["tools"]}
        out = _call("bublex_list_tags")
        assert out["isError"] and "Settings → MCP → Tools" in out["content"][0]["text"]
        assert _call("synaptik_list_tags")["isError"]  # the old name is no way around it
        from app.services import agent_service
        for scope in ("local", "external"):
            assert "bublex_list_tags" not in agent_service.active_tool_names(scope)
        db = SessionLocal()
        try:
            assert agent_service.run_tool(db, "bublex_list_tags", {}, scope="external")[1] is False
        finally:
            db.close()
        status = client.get("/api/mcp/status").json()
        off_rows = {t["name"]: t for t in status["deselected_tools"]}
        assert set(off_rows) == {"bublex_list_tags", "bublex_get_week_review"}
        assert off_rows["bublex_list_tags"]["topic"] and off_rows["bublex_list_tags"]["description"]
        assert "bublex_list_tags" not in {t["name"] for t in status["tools"]}
        assert status["tokens_deselected"] == sum(t["tokens"] for t in status["deselected_tools"]) > 0
        assert status["tokens_offered"] == sum(t["tokens"] for t in status["tools"])
        # the switches page does not list these rows as switches
        assert not any(f["key"].startswith(mcp_features.TOOL_OFF_PREFIX) for f in client.get("/api/admin/features").json())
    finally:
        reset = _pick_off([]).json()
        assert (reset["off"], reset["customized"], reset["preset"]) == ([], False, "all")
    # Reset to default offers everything again
    assert "bublex_list_tags" in _listed() and not _call("bublex_list_tags").get("isError")
    assert client.get("/api/mcp/status").json()["deselected_tools"] == []


def test_the_choice_narrows_every_toolset():
    """A toolset (?toolset=read|core) is a further filter on top of the choice: a tool turned off is in none of them."""
    def listed(url="/mcp", headers=None):
        rpc = client.post(url, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, headers=headers or {}).json()
        return {t["name"] for t in rpc["result"]["tools"]}

    read_before = listed("/mcp?toolset=read")
    assert "bublex_list_notes" in read_before and "bublex_create_note" in listed(headers={"X-Bublex-Toolset": "core"})
    _pick_off(["bublex_list_notes", "bublex_create_note"])
    try:
        assert listed("/mcp?toolset=read") == read_before - {"bublex_list_notes"}
        core = listed(headers={"X-Bublex-Toolset": "core"})
        assert "bublex_create_note" not in core and "bublex_list_notes" not in core and "bublex_find" in core
        assert "bublex_list_notes" not in listed("/mcp?toolset=all")
        status = client.get("/api/mcp/status").json()
        assert not any("read" in t["toolsets"] and t["name"] == "bublex_list_notes" for t in status["tools"])
    finally:
        _pick_off([])


def test_required_and_unknown_tools_are_refused_and_old_names_are_accepted():
    for name in mcp_features.REQUIRED_TOOLS:
        response = _pick_off([name])
        assert response.status_code == 422 and "cannot be turned off" in response.json()["detail"]
    response = _pick_off(["bublex_no_such_tool"])
    assert response.status_code == 422 and "Unknown tool" in response.json()["detail"]
    assert client.get("/api/mcp-settings/tools").json()["off"] == []  # a refused change keeps the old choice
    try:
        assert _pick_off(["synaptik_list_tags", "bublex_list_tags"]).json()["off"] == ["bublex_list_tags"]
        status = client.get("/api/mcp/status").json()
        rows = {t["name"]: t for t in status["tools"]}
        assert rows["bublex_find"]["required"] is True and rows["bublex_list_notes"]["required"] is False
    finally:
        _pick_off([])
    # every required tool exists and is behind no switch, so it is always offered
    names = {t["name"] for t in mcp_api.TOOLS}
    for name in mcp_features.REQUIRED_TOOLS:
        assert name in names and name not in mcp_features.tool_features()


def test_a_switched_off_feature_wins_and_the_hand_made_choice_survives_it():
    _pick_off(["bublex_list_goals"])
    _flag("goals", False)
    try:
        status = client.get("/api/mcp/status").json()
        hidden = {t["name"]: t for t in status["hidden_tools"]}
        assert "bublex_list_goals" in hidden and hidden["bublex_list_goals"]["description"]
        assert hidden["bublex_list_goals"]["deselected"] is True and hidden["bublex_get_goal"]["deselected"] is False
        every = status["tools"] + status["deselected_tools"] + status["hidden_tools"]
        assert sorted(t["order"] for t in every) == list(range(len(mcp_api.TOOLS)))
        assert "bublex_list_goals" not in {t["name"] for t in status["deselected_tools"]}
        assert "switched off" in _call("bublex_list_goals")["content"][0]["text"]  # the switch is named first
    finally:
        _flag("goals", True)
    try:
        assert "bublex_list_goals" not in _listed()  # switched on again, the tool stays off by hand
        assert "bublex_list_goals" in {t["name"] for t in client.get("/api/mcp/status").json()["deselected_tools"]}
    finally:
        _pick_off([])
    assert "bublex_list_goals" in _listed()


# ---------------------------------------------------------------- presets (Settings → MCP → Tools)


def _rpc_names(url="/mcp"):
    rpc = client.post(url, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).json()
    return {t["name"] for t in rpc["result"]["tools"]}


def test_presets_come_from_the_toolsets_and_applying_one_gives_exactly_its_tools():
    every = {t["name"] for t in mcp_api.TOOLS}
    body = client.get("/api/mcp-settings/tools").json()
    presets = {p["key"]: p for p in body["presets"]}
    assert list(presets) == ["all", "core", "read"] and body["preset"] == "all"
    assert [p["label"] for p in body["presets"]] == ["Everything", "Daily work", "Read only"]
    # one source of truth: a preset is the toolset of ?toolset= plus the required tools
    for key in ("core", "read"):
        assert set(presets[key]["tools"]) == mcp_common_toolset(key) | set(mcp_features.REQUIRED_TOOLS)
    assert set(presets["all"]["tools"]) == every
    try:
        for key in ("read", "core", "all"):
            out = client.put("/api/mcp-settings/tools", json={"preset": key})
            assert out.status_code == 200, out.text
            out = out.json()
            assert out["preset"] == key and client.get("/api/mcp-settings/tools").json()["preset"] == key
            assert set(out["off"]) == every - set(presets[key]["tools"])
            # what MCP clients are offered is exactly the preset (every feature the default test DB needs is on)
            assert _rpc_names() == set(mcp_features.enabled_tool_names(presets[key]["tools"]))
        # Read only: nothing that changes data, and the toolset of a connection still narrows it
        client.put("/api/mcp-settings/tools", json={"preset": "read"})
        assert "bublex_create_note" not in _rpc_names() and "bublex_get_sponsorship" in _rpc_names()
        assert _call("bublex_create_note", {"title": "x", "content": "y", "account_id": 1})["isError"]
        assert _rpc_names("/mcp?toolset=core") == _rpc_names() - {"bublex_get_sponsorship"}
        # one tick more and the choice is custom; ticking it off again is the preset again (derived, not stored)
        off = client.get("/api/mcp-settings/tools").json()["off"]
        assert _pick_off([n for n in off if n != "bublex_list_tags"]).json()["preset"] == "custom"
        assert _pick_off(off).json()["preset"] == "read"
    finally:
        _pick_off([])
    assert client.get("/api/mcp-settings/tools").json()["preset"] == "all"


def test_bad_preset_requests_are_refused_and_keep_the_choice():
    for body in ({"preset": "custom"}, {"preset": "nope"}, {"preset": "read", "off": ["bublex_list_tags"]}):
        response = client.put("/api/mcp-settings/tools", json=body)
        assert response.status_code == 422, body
    assert client.get("/api/mcp-settings/tools").json()["off"] == []


def mcp_common_toolset(key):
    from app.api import mcp_common

    return set(mcp_common.toolset_names(key, mcp_api.TOOLS, mcp_api._tool_kind))
