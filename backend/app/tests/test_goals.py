"""Yearly goals: CRUD, archive/restore, achievements, matching notes (fake similarity + AI), export, MCP."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_goals.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
# the AI model routes live in a JSON file: never the real one in the home folder
_AGENT_CONFIG = os.path.join(tempfile.gettempdir(), "bublex_goals_agent_providers.json")
if os.path.exists(_AGENT_CONFIG):
    os.remove(_AGENT_CONFIG)
os.environ["BUBLEX_AGENT_CONFIG"] = _AGENT_CONFIG
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import goal_matching  # noqa: E402
from app.services import goals as svc_goals  # noqa: E402

init_db()
client = TestClient(app)
goal_matching.DELAY_SECONDS = 3600  # the background worker never runs during these tests; checks are called directly


def _account(name, personal=False):
    r = client.post("/api/accounts", json={"name": name, "is_personal": personal})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _note(account_id, title, content="text", date="2026-05-04", **extra):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": content, "due_date": date, **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _goal(title, text="", year=2026):
    r = client.post("/api/goals", json={"title": title, "goal_text": text, "year": year})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_goal_crud_archive_restore_and_years():
    gid = _goal("Win two reference customers", "Two signed references", 2026)
    assert client.put(f"/api/goals/{gid}", json={"status": "achieved", "title": "Win 2 references"}).json()["status"] == "achieved"
    assert client.post(f"/api/goals/{gid}/archive").json()["is_archived"] is True
    listed = client.get("/api/goals", params={"year": 2026}).json()
    assert gid not in [g["id"] for g in listed["goals"]] and 2026 in listed["years"]
    assert gid in [g["id"] for g in client.get("/api/goals", params={"year": 2026, "include_archived": True}).json()["goals"]]
    assert client.post(f"/api/goals/{gid}/restore").json()["is_archived"] is False
    assert client.post("/api/goals", json={"title": "  "}).status_code == 400
    assert client.put(f"/api/goals/{gid}", json={"status": "bogus"}).status_code == 400
    assert client.get("/api/goals/999999").status_code == 404
    out = client.delete(f"/api/goals/{gid}").json()
    assert out["deleted"] is True and client.get(f"/api/goals/{gid}").status_code == 404


def test_achievements_by_hand_archive_restore_and_note_link():
    acc = _account("Harbor Insurance Goal Test")
    nid = _note(acc, "Reference call done", date="2026-03-02")
    gid = _goal("Reference customers")
    manual = client.post(f"/api/goals/{gid}/achievements", json={"title": "Talk at the user group", "achieved_on": "2026-02-10"}).json()
    from_note = client.post(f"/api/goals/{gid}/achievements", json={"note_id": nid}).json()
    assert from_note["title"] == "Reference call done" and from_note["achieved_on"] == "2026-03-02" and from_note["note_title"] == "Reference call done"
    again = client.post(f"/api/goals/{gid}/achievements", json={"note_id": nid}).json()
    assert again["id"] == from_note["id"]  # one row per goal and note
    goal = client.get(f"/api/goals/{gid}").json()
    assert [a["id"] for a in goal["achievements"]] == [from_note["id"], manual["id"]] and goal["achievement_count"] == 2
    client.post(f"/api/goal-achievements/{manual['id']}/archive")
    assert client.get(f"/api/goals/{gid}").json()["achievement_count"] == 1
    assert len(client.get(f"/api/goals/{gid}", params={"include_archived": True}).json()["achievements"]) == 2
    client.post(f"/api/goal-achievements/{manual['id']}/restore")
    edited = client.put(f"/api/goal-achievements/{manual['id']}", json={"title": "Keynote", "description": "50 people"}).json()
    assert edited["title"] == "Keynote" and edited["description"] == "50 people"
    # deleting the note keeps the achievement without the link
    assert client.delete(f"/api/notes/{nid}").status_code in (200, 204)
    rows = {a["id"]: a for a in client.get(f"/api/goals/{gid}").json()["achievements"]}
    assert rows[from_note["id"]]["note_id"] is None
    assert client.delete(f"/api/goal-achievements/{manual['id']}").json()["deleted"] is True


def _classifier(mapping):
    """Fake AI: {goal title: "clear" | "possible"}; goals not named are no match. Records the goals it was shown."""
    seen = []

    def classify(item_text, goals):
        seen.append([g["title"] for g in goals])
        return [{"index": i, "strength": mapping[g["title"]], "achievement": f"{g['title']}: done"}
                for i, g in enumerate(goals) if g["title"] in mapping]
    classify.seen = seen
    return classify


def _flag(key, on):
    from app.features import set_enabled
    db = SessionLocal()
    try:
        set_enabled(db, key, on)
    finally:
        db.close()


def test_matching_suggests_by_default_adds_clear_with_auto_add_and_never_duplicates():
    acc = _account("Bluefield Energy Goal Test")
    clear = _goal("Grow the data platform pipeline", "Two new pilots")
    unclear = _goal("Speak at conferences", "Three talks")
    other = _goal("Learn Rust", "Finish the book")
    _goal("Old goal", "anything", year=2025)  # another year: never shown to the AI
    nid = _note(acc, "Pilot signed with Bluefield", "The second pilot is signed.")
    ai = _classifier({"Grow the data platform pipeline": "clear", "Speak at conferences": "possible"})
    db = SessionLocal()
    try:
        # default: every match waits in To review
        added = goal_matching.check_note(db, nid, classifier=ai)
        assert {(a["goal_id"], a["state"]) for a in added} == {(clear, "suggested"), (unclear, "suggested")}
        assert "Old goal" not in ai.seen[0] and "Learn Rust" in ai.seen[0]  # all goals of the year, at once
        # editing the note checks again: nothing new, no duplicates
        assert goal_matching.check_note(db, nid, classifier=ai) == []
    finally:
        db.close()
    chips = client.get(f"/api/notes/{nid}/goals").json()["achievements"]
    assert {(c["goal_id"], c["state"]) for c in chips} == {(clear, "suggested"), (unclear, "suggested")}
    assert other not in {c["goal_id"] for c in chips}
    sugg = next(c for c in chips if c["goal_id"] == unclear)
    assert sugg["source"] == "auto" and sugg["title"] == "Speak at conferences: done"
    assert client.post(f"/api/goal-achievements/{sugg['id']}/accept").json()["state"] == "confirmed"
    first = next(c for c in chips if c["goal_id"] == clear)
    client.post(f"/api/goal-achievements/{first['id']}/dismiss")  # a dismissed match never comes back
    db = SessionLocal()
    try:
        assert goal_matching.check_note(db, nid, classifier=ai) == []
    finally:
        db.close()
    # with "add clear matches at once": clear -> confirmed, possible -> suggested
    nid2 = _note(acc, "Second pilot signed", "Pilot three is signed.")
    _flag("goal_auto_add", True)
    db = SessionLocal()
    try:
        added = goal_matching.check_note(db, nid2, classifier=ai)
        assert {(a["goal_id"], a["state"]) for a in added} == {(clear, "confirmed"), (unclear, "suggested")}
    finally:
        db.close()
        _flag("goal_auto_add", False)


def test_matching_skips_sensitive_notes_flag_off_and_falls_back_without_ai():
    acc = _account("Cedar Health Goal Test")
    gid = _goal("Cloud certification", "Pass the architect exam")
    secret = _note(acc, "Exam passed", "certification architect exam", is_sensitive=True)
    plain = _note(acc, "Exam passed too", "I passed the architect certification exam")
    db = SessionLocal()
    try:
        assert goal_matching.check_note(db, secret, classifier=_classifier({"Cloud certification": "clear"})) == []
        def broken(*a):
            raise RuntimeError("Ollama is not running")
        # without the AI: word overlap, suggestions only
        out = goal_matching.check_note(db, plain, classifier=broken)
        assert [(a["goal_id"], a["state"]) for a in out] == [(gid, "suggested")]
    finally:
        db.close()
    # the AI says no goal: nothing is added
    plain2 = _note(acc, "Travel expenses", "Submitted the travel expenses for October")
    db = SessionLocal()
    try:
        assert goal_matching.check_note(db, plain2, classifier=_classifier({})) == []
    finally:
        db.close()
    # matching switched off: nothing is checked; Goals switched off: the API says so
    from app.features import set_enabled
    plain3 = _note(acc, "Third exam", "architect certification exam passed again")
    db = SessionLocal()
    try:
        set_enabled(db, "goal_matching", False)
        assert goal_matching.check_note(db, plain3, classifier=_classifier({"Cloud certification": "clear"})) == []
        assert goal_matching.schedule_if_goals(db, plain3) is False
        set_enabled(db, "goal_matching", True)
        set_enabled(db, "goals", False)
        assert client.get("/api/goals").status_code == 403
        set_enabled(db, "goals", True)
    finally:
        db.close()
    suggestions = client.get("/api/goals/suggestions").json()["suggestions"]
    assert all(s["note_title"] != "Exam passed" for s in suggestions)


def test_parse_matches_is_forgiving():
    out = goal_matching.parse_matches('Sure: {"matches": [{"goal": 2, "strength": "CLEAR", "achievement": " Signed  pilot "}, {"goal": 9}, {"goal": 2}, {"goal": "x"}]}', 3)
    assert out == [{"index": 1, "strength": "clear", "achievement": "Signed pilot", "summary": None, "evidence": None}]
    assert goal_matching.parse_matches("no idea", 3) == []
    assert goal_matching.parse_matches('{"matches": [{"goal": 1, "strength": "maybe"}]}', 1)[0]["strength"] == "possible"
    assert "http" not in goal_matching.goal_line("Data care", "Keep ISC tidy. Dashboard: https://example.com/x?y=1 done")


def test_export_markdown_and_mcp_tools():
    gid = _goal("Write the playbook", "Publish v1", 2027)
    client.post(f"/api/goals/{gid}/achievements", json={"title": "Draft reviewed", "achieved_on": "2027-01-15", "description": "by the team"})
    text = client.get("/api/goals/export", params={"year": 2027}).text
    assert "# Goals 2027" in text and "## Write the playbook" in text and "- 15.01.2027 Draft reviewed" in text and "by the team" in text
    db = SessionLocal()
    try:
        h = mcp_api.TOOL_HANDLERS
        again = h["bublex_create_goal"](db, {"title": "Write the playbook", "year": 2027})
        assert again["created"] is False and again["goal"]["id"] == gid
        made = h["bublex_create_goal"](db, {"title": "Mentor two juniors", "year": 2027})["goal"]
        listed = h["bublex_list_goals"](db, {"year": 2027})
        assert {g["id"] for g in listed["items"]} >= {gid, made["id"]}
        ach = h["bublex_create_goal_achievement"](db, {"goal_id": made["id"], "title": "First 1:1 series"})["achievement"]
        assert ach["source"] == "mcp"
        assert h["bublex_update_goal_achievement"](db, {"achievement_id": ach["id"], "is_archived": True})["achievement"]["is_archived"] is True
        assert h["bublex_update_goal"](db, {"goal_id": made["id"], "is_archived": True})["goal"]["is_archived"] is True
        assert "Write the playbook" in h["bublex_export_goals"](db, {"year": 2027})["markdown"]
        assert h["bublex_delete_goal"](db, {"goal_id": made["id"]})["deleted"] is True
    finally:
        db.close()


def test_reading_goals_takes_no_write_lock_without_a_preferences_row():
    import sqlite3

    from sqlalchemy import text

    db = SessionLocal()
    try:
        db.execute(text("DELETE FROM user_preferences"))
        db.commit()
        assert svc_goals.tool_link(db) == {"tool_url": None, "tool_label": None}
        other = sqlite3.connect(db.get_bind().url.database, timeout=0, isolation_level=None)
        try:
            other.execute("BEGIN IMMEDIATE")  # "database is locked" if the read above had started to write
            other.execute("ROLLBACK")
        finally:
            other.close()
        assert db.execute(text("SELECT count(*) FROM user_preferences")).scalar() == 0  # a read creates nothing
    finally:
        db.close()
    assert client.get("/api/goals", params={"year": 2026}).status_code == 200


def test_goal_tool_link_is_optional_http_only_and_unescaped():
    assert client.get("/api/goals/settings").json() == {"tool_url": None, "tool_label": None, "model": {"provider_id": None, "model": None}}
    url = "https://goals.example.com/sf/goals?company=acme&amp;view=list#/goal-list?x=1&amp;y=2"
    out = client.put("/api/goals/settings", json={"tool_url": url, "tool_label": "Goal tool"}).json()
    assert {k: out[k] for k in ("tool_url", "tool_label")} == {"tool_url": "https://goals.example.com/sf/goals?company=acme&view=list#/goal-list?x=1&y=2", "tool_label": "Goal tool"}
    assert client.get("/api/goals", params={"year": 2026}).json()["tool_label"] == "Goal tool"
    assert client.put("/api/goals/settings", json={"tool_url": "javascript:alert(1)"}).status_code == 400
    db = SessionLocal()
    try:
        assert mcp_api.TOOL_HANDLERS["bublex_update_goal_settings"](db, {"tool_url": ""})["tool_url"] is None
    finally:
        db.close()


def test_groups_crud_per_year_new_statuses_and_grouped_export():
    groups = client.post("/api/goal-groups/defaults", json={"year": 2028}).json()["groups"]
    assert [g["name"] for g in groups] == ["Business Outcomes", "Skills", "Behaviors"]
    assert client.post("/api/goal-groups/defaults", json={"year": 2028}).json()["groups"] == groups  # kept, no doubles
    biz, skills, behav = (g["id"] for g in groups)
    team = client.post("/api/goal-groups", json={"year": 2028, "name": " Team  spirit "}).json()
    assert team["name"] == "Team spirit" and team["position"] == 3
    assert client.post("/api/goal-groups", json={"year": 2028, "name": "Skills"}).status_code == 400
    assert client.get("/api/goal-groups", params={"year": 2029}).json()["groups"] == []  # other year: own groups
    a = client.post("/api/goals", json={"title": "Pipeline deals", "year": 2028, "group_id": biz}).json()
    b = client.post("/api/goals", json={"title": "Learning hours", "year": 2028, "group": "Skills", "status": "overachieved"}).json()
    c = client.post("/api/goals", json={"title": "Unsorted goal", "year": 2028}).json()
    assert (a["group"], b["group_id"], c["group"]) == ("Business Outcomes", skills, None)
    assert client.put(f"/api/goals/{c['id']}", json={"group_id": team["id"], "status": "not_achieved"}).json()["group"] == "Team spirit"
    assert client.post("/api/goals", json={"title": "Wrong year", "year": 2029, "group_id": biz}).status_code == 400
    # rename and reorder
    assert client.put(f"/api/goal-groups/{team['id']}", json={"name": "Teamwork", "position": 0}).json()["position"] == 0
    names = [g["name"] for g in client.get("/api/goals", params={"year": 2028}).json()["groups"]]
    assert names == ["Teamwork", "Business Outcomes", "Skills", "Behaviors"]
    text = client.get("/api/goals/export", params={"year": 2028}).text
    assert text.index("## Teamwork") < text.index("## Business Outcomes") < text.index("## Skills")
    assert "### Learning hours (overachieved)" in text and "### Unsorted goal (not achieved)" in text
    # a goal moved to another year keeps its group by name (created there)
    moved = client.put(f"/api/goals/{b['id']}", json={"year": 2029}).json()
    assert moved["group"] == "Skills" and moved["group_id"] != skills
    # deleting a group keeps its goals, without a group
    out = client.delete(f"/api/goal-groups/{team['id']}").json()
    assert out["goals_without_group"] == 1 and client.get(f"/api/goals/{c['id']}").json()["group_id"] is None
    assert client.put(f"/api/goals/{a['id']}", json={"group_id": None}).json()["group"] is None
    db = SessionLocal()
    try:
        h = mcp_api.TOOL_HANDLERS
        g = h["bublex_create_goal"](db, {"title": "Via MCP", "year": 2028, "group": "Behaviors"})["goal"]
        assert g["group_id"] == behav
    finally:
        db.close()


def test_completed_activities_archived_notes_and_the_year_check():
    acc = _account("Harbor Insurance Goal Test")
    gid = _goal("Run partner workshops", "Four enablement workshops with partners")
    _goal("Other year workshop", "anything", year=2025)
    r = client.post("/api/action-items", json={"account_id": acc, "title": "Partner workshop held", "description": "Enablement workshop with two partners", "due_date": "2026-06-10"})
    assert r.status_code in (200, 201), r.text
    act = r.json()["id"]
    ai = _classifier({"Run partner workshops": "clear"})
    db = SessionLocal()
    try:
        # an open activity is not checked; once completed it counts
        assert goal_matching.check_activity(db, act, classifier=ai) == []
    finally:
        db.close()
    assert client.put(f"/api/action-items/{act}", json={"status": "completed"}).status_code == 200
    db = SessionLocal()
    try:
        out = goal_matching.check_activity(db, act, classifier=ai)
        assert [(a["goal_id"], a["state"], a["kind"]) for a in out] == [(gid, "suggested", "activity")]
        assert goal_matching.check_activity(db, act, classifier=ai) == []  # never twice
    finally:
        db.close()
    rows = client.get(f"/api/action-items/{act}/goals").json()["achievements"]
    assert rows[0]["activity_id"] == act and rows[0]["activity_title"] == "Partner workshop held" and rows[0]["account_id"] == acc
    # archived notes count too (achievements are often past events)
    nid = _note(acc, "Workshop recap", "partner workshop notes", date="2026-03-02")
    assert client.put(f"/api/notes/{nid}/archive").status_code in (200, 204)
    # the year check finds the archived note and skips what is already known
    db = SessionLocal()
    try:
        items = goal_matching.scan_items(db, 2026)
        assert ("note", nid) in items and ("activity", act) in items
    finally:
        db.close()
    status = goal_matching.start_scan(2026, classifier=ai, background=False)
    assert status["running"] is False and status["total"] >= 2 and status["error"] is None
    db = SessionLocal()
    try:
        from app.models.goal import GoalAchievement
        assert db.query(GoalAchievement).filter(GoalAchievement.note_id == nid, GoalAchievement.goal_id == gid).count() == 1
        assert db.query(GoalAchievement).filter(GoalAchievement.action_item_id == act).count() == 1
    finally:
        db.close()
    assert client.get("/api/goal-scan").json()["year"] == 2026


def test_assign_a_note_or_activity_to_a_goal_by_hand():
    acc = _account("Acme Retail Assign Test")
    gid = _goal("Share knowledge", "Talks and community work")
    r = client.post("/api/action-items", json={"account_id": acc, "title": "Talk at the user group", "due_date": "2026-09-14"})
    act = r.json()["id"]
    a = client.post(f"/api/goals/{gid}/achievements", json={"action_item_id": act})
    assert a.status_code == 201, a.text
    row = a.json()
    assert row["title"] == "Talk at the user group" and row["activity_id"] == act and row["achieved_on"] == "2026-09-14"
    again = client.post(f"/api/goals/{gid}/achievements", json={"action_item_id": act}).json()
    assert again["id"] == row["id"]  # one row per goal and activity
    assert [x["goal_id"] for x in client.get(f"/api/action-items/{act}/goals").json()["achievements"]] == [gid]
    nid = _note(acc, "User group recap", "slides shared")
    n = client.post(f"/api/goals/{gid}/achievements", json={"note_id": nid}).json()
    assert n["note_id"] == nid and n["title"] == "User group recap"
    assert client.post(f"/api/goals/{gid}/achievements", json={"action_item_id": 999999}).status_code == 404


def test_goal_lists_its_newest_sources_for_the_card():
    acc = _account("Northwind Sources Test")
    gid = _goal("Grow partner network", "Two new partners")
    notes = [_note(acc, f"Partner meeting {i}", "met", date=f"2026-0{i}-10") for i in range(1, 6)]
    for nid in notes:
        assert client.post(f"/api/goals/{gid}/achievements", json={"note_id": nid}).status_code == 201
    secret = _note(acc, "Secret partner deal", "x", date="2026-07-01", is_sensitive=True)
    client.post(f"/api/goals/{gid}/achievements", json={"note_id": secret})
    client.post(f"/api/goals/{gid}/achievements", json={"title": "By hand, no source"})
    goal = next(g for g in client.get("/api/goals", params={"year": 2026}).json()["goals"] if g["id"] == gid)
    assert goal["source_count"] == 6 and len(goal["sources"]) == 3
    assert goal["sources"][0]["title"] == "Sensitive note"  # newest first, never the title of a sensitive note
    assert [s["kind"] for s in goal["sources"]] == ["note"] * 3 and goal["sources"][1]["id"] == notes[4]



def test_ai_writes_title_and_summary_within_the_limit_and_the_review_sees_the_source():
    acc = _account("Harbor Insurance Review Test")
    person = client.post("/api/persons", json={"name": "Priya Nair"}).json()
    gid = _goal("Win reference customers", "Two customers agree to be a public reference")
    nid = _note(acc, "Reference call agreed", "Harbor agreed to be a **public reference** after the pilot. [link](https://example.com)",
                assigned_person_ids=[person["id"]])
    long_summary = "I led the pilot with Harbor Insurance. " * 40  # far over the limit
    ai = lambda text, goals: [{"index": 0, "strength": "possible", "achievement": "Harbor Insurance agreed to be a public reference", "summary": long_summary}]
    db = SessionLocal()
    try:
        goal_matching.check_note(db, nid, classifier=ai)
    finally:
        db.close()
    sugg = next(s for s in client.get("/api/goals/suggestions").json()["suggestions"] if s["note_id"] == nid)
    assert sugg["title"] == "Harbor Insurance agreed to be a public reference"
    assert len(sugg["title"]) + 1 + len(sugg["description"]) <= 1000 and sugg["description"].endswith(".")
    assert sugg["account_name"] == "Harbor Insurance Review Test" and sugg["source_date"] == "2026-05-04"
    assert sugg["people"] == ["Priya Nair"]
    assert sugg["source_excerpt"].startswith("Harbor agreed to be a public reference") and "https" not in sugg["source_excerpt"]
    # the review: edit, then add (a PUT with state confirmed)
    done = client.put(f"/api/goal-achievements/{sugg['id']}", json={"state": "confirmed", "title": "Reference: Harbor Insurance", "description": "I won Harbor as a reference."}).json()
    assert done["state"] == "confirmed" and done["description"] == "I won Harbor as a reference."


def test_draft_writes_without_saving_and_never_sends_sensitive_notes(monkeypatch):
    acc = _account("Acme Retail Draft Test")
    gid = _goal("Share knowledge", "Talks in enablement calls")
    nid = _note(acc, "Talk in the enablement call", "I presented lessons learned to 60 colleagues.")
    secret = _note(acc, "Secret talk", "x", is_sensitive=True)
    seen = []
    def fake(text, goal, source):
        seen.append((text, goal, source))
        return {"fits": "clear", "title": "Talk in the enablement call", "summary": "I presented lessons learned to 60 colleagues."}
    monkeypatch.setattr(goal_matching, "default_drafter", fake)
    out = client.post(f"/api/goals/{gid}/draft", json={"note_id": nid}).json()
    assert out["fits"] == "clear" and out["title"] == "Talk in the enablement call" and out["achieved_on"] == "2026-05-04"
    assert "Share knowledge" in seen[0][1] and seen[0][2] == "a note"
    assert client.get(f"/api/notes/{nid}/goals").json()["achievements"] == []  # nothing saved
    r = client.post(f"/api/goals/{gid}/draft", json={"note_id": secret})
    assert r.status_code == 422 and len(seen) == 1
    # an achievement from a note can be written again
    a = client.post(f"/api/goals/{gid}/achievements", json={"note_id": nid}).json()
    again = client.post(f"/api/goal-achievements/{a['id']}/draft", json={}).json()
    assert again["description"] == "I presented lessons learned to 60 colleagues."
    by_hand = client.post(f"/api/goals/{gid}/achievements", json={"title": "No source"}).json()
    assert client.post(f"/api/goal-achievements/{by_hand['id']}/draft", json={}).status_code == 422


def test_goal_model_setting_in_rest_and_mcp():
    out = client.put("/api/goals/settings", json={"model": {"provider_id": "ollama", "model": "gemma4:latest"}}).json()
    assert out["model"] == {"provider_id": "ollama", "model": "gemma4:latest"}
    fm = client.get("/api/ai-settings/feature-models").json()
    assert next(f for f in fm["features"] if f["id"] == "goal_match")["model"] == "gemma4:latest"
    assert client.put("/api/goals/settings", json={"model": {"provider_id": "nope"}}).status_code == 400
    db = SessionLocal()
    try:
        out = mcp_api.TOOL_HANDLERS["bublex_update_goal_settings"](db, {"provider_id": "", "model": ""})
    finally:
        db.close()
    assert client.get("/api/goals/settings").json()["model"] == {"provider_id": None, "model": None}


def test_fit_summary_cuts_at_a_sentence():
    assert goal_matching.fit_summary("T", "Short.") == "Short."
    cut = goal_matching.fit_summary("x" * 900, "First sentence here. " * 10)
    assert len("x" * 900) + 1 + len(cut) <= 1000 and cut.endswith(".")
    assert goal_matching.fit_summary("T", "") is None


def test_achieved_goals_still_collect_evidence_but_dropped_ones_do_not():
    acc = _account("Cedar Health Status Test")
    done = client.post("/api/goals", json={"title": "Status achieved goal", "goal_text": "x", "year": 2026, "status": "achieved"}).json()["id"]
    gone = client.post("/api/goals", json={"title": "Status dropped goal", "goal_text": "x", "year": 2026, "status": "dropped"}).json()["id"]
    nid = _note(acc, "Evidence for an achieved goal", "text")
    ai = _classifier({"Status achieved goal": "clear", "Status dropped goal": "clear"})
    db = SessionLocal()
    try:
        added = goal_matching.check_note(db, nid, classifier=ai)
    finally:
        db.close()
    assert done in {a["goal_id"] for a in added} and gone not in {a["goal_id"] for a in added}
    assert "Status dropped goal" not in ai.seen[0]



def test_a_match_needs_a_real_quote_and_known_achievements_are_examples():
    assert goal_matching.quote_in_text("Queries run 15 times faster", "Result: **queries run 15 times faster** on average")
    assert goal_matching.quote_in_text(None, "anything")
    assert not goal_matching.quote_in_text("The customer agreed to be a public reference", "Pilot finished. Next: offer.")
    acc = _account("Bluefield Quote Test")
    gid = _goal("Quote goal", "x")
    client.post(f"/api/goals/{gid}/achievements", json={"title": "Earlier talk at the user group"})
    nid = _note(acc, "Talk given", "I gave a talk at the meetup.")
    seen = []
    def ai(text, goals):
        seen.append(goals)
        return []
    db = SessionLocal()
    try:
        goal_matching.check_note(db, nid, classifier=ai)
    finally:
        db.close()
    mine = next(g for g in seen[0] if g["title"] == "Quote goal")
    assert mine["examples"] == ["Earlier talk at the user group"]


def test_copy_goals_from_another_year_keeps_groups_and_skips_known_ones():
    client.post("/api/goal-groups", json={"year": 2040, "name": "Skills"})
    keep = client.post("/api/goals", json={"title": "Learning hours", "goal_text": "120 hours", "year": 2040, "group": "Skills", "status": "achieved"}).json()
    same_title = client.post("/api/goals", json={"title": "Learning hours", "goal_text": "One badge", "year": 2040, "group": "Skills"}).json()
    dropped = client.post("/api/goals", json={"title": "Dropped one", "year": 2040, "status": "dropped"}).json()
    client.post(f"/api/goals/{keep['id']}/achievements", json={"title": "Did it"})
    out = client.post("/api/goals/copy", json={"from_year": 2040, "to_year": 2041})
    assert out.status_code == 201, out.text
    made = out.json()["created"]
    assert [(g["title"], g["goal_text"], g["group"], g["status"], g["achievement_count"]) for g in made] == [
        ("Learning hours", "120 hours", "Skills", "active", 0), ("Learning hours", "One badge", "Skills", "active", 0)]
    assert [g["name"] for g in client.get("/api/goal-groups", params={"year": 2041}).json()["groups"]] == ["Skills"]
    again = client.post("/api/goals/copy", json={"from_year": 2040, "to_year": 2041}).json()
    assert again["created"] == [] and again["skipped"] == 2  # copying twice adds nothing
    picked = client.post("/api/goals/copy", json={"from_year": 2040, "to_year": 2041, "goal_ids": [dropped["id"]]}).json()
    assert [g["title"] for g in picked["created"]] == ["Dropped one"]  # named on purpose: copied although dropped
    assert client.post("/api/goals/copy", json={"from_year": 2041, "to_year": 2041}).status_code == 400
    assert client.post("/api/goals/copy", json={"from_year": 1990, "to_year": 2041}).status_code == 404
    db = SessionLocal()
    try:
        tool = mcp_api.TOOL_HANDLERS["bublex_copy_goals"](db, {"from_year": 2040, "to_year": 2042, "goal_ids": [same_title["id"]]})
        assert [g["goal_text"] for g in tool["created"]] == ["One badge"] and mcp_api._tool_kind("bublex_copy_goals") == "write"
    finally:
        db.close()
