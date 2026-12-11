"""Yearly goals: CRUD, archive/restore, achievements, matching notes (fake similarity + AI), export, MCP."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_goals.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import goal_matching  # noqa: E402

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


def _scorer(mapping):
    def score(note_text, goal_texts):
        return [mapping.get(t.split(".")[0], 0.0) for t in goal_texts], True
    return score


def test_matching_adds_clear_suggests_unclear_and_never_duplicates():
    acc = _account("Bluefield Energy Goal Test")
    clear = _goal("Grow the data platform pipeline", "Two new pilots")
    unclear = _goal("Speak at conferences", "Three talks")
    other = _goal("Learn Rust", "Finish the book")
    _goal("Old goal", "anything", year=2025)  # another year: never checked
    nid = _note(acc, "Pilot signed with Bluefield", "The second pilot is signed.")
    judge = lambda note, title, text: {"verdict": {"Grow the data platform pipeline": "yes", "Speak at conferences": "maybe"}.get(title, "no"), "achievement": f"{title}: done"}
    db = SessionLocal()
    try:
        added = goal_matching.check_note(db, nid, scorer=_scorer({"Grow the data platform pipeline": 0.8, "Speak at conferences": 0.5, "Learn Rust": 0.2}), judge=judge)
        assert {(a["goal_id"], a["state"]) for a in added} == {(clear, "confirmed"), (unclear, "suggested")}
        # editing the note checks again: nothing new, no duplicates
        assert goal_matching.check_note(db, nid, scorer=_scorer({"Grow the data platform pipeline": 0.9, "Speak at conferences": 0.9}), judge=judge) == []
    finally:
        db.close()
    chips = client.get(f"/api/notes/{nid}/goals").json()["achievements"]
    assert {(c["goal_id"], c["state"]) for c in chips} == {(clear, "confirmed"), (unclear, "suggested")}
    assert other not in {c["goal_id"] for c in chips}
    auto = next(c for c in chips if c["goal_id"] == clear)
    assert auto["source"] == "auto" and auto["title"].startswith("Grow the data platform pipeline")
    # Undo of an auto match = dismiss; a dismissed match never comes back
    client.post(f"/api/goal-achievements/{auto['id']}/dismiss")
    sugg = next(c for c in chips if c["goal_id"] == unclear)
    assert client.post(f"/api/goal-achievements/{sugg['id']}/accept").json()["state"] == "confirmed"
    states = {c["goal_id"]: c["state"] for c in client.get(f"/api/notes/{nid}/goals").json()["achievements"]}
    assert states == {unclear: "confirmed"}
    db = SessionLocal()
    try:
        assert goal_matching.check_note(db, nid, scorer=_scorer({"Grow the data platform pipeline": 0.95}), judge=judge) == []
    finally:
        db.close()


def test_matching_skips_sensitive_notes_flag_off_and_falls_back_without_ai():
    acc = _account("Cedar Health Goal Test")
    gid = _goal("Cloud certification", "Pass the architect exam")
    secret = _note(acc, "Exam passed", "certification architect exam", is_sensitive=True)
    plain = _note(acc, "Exam passed too", "I passed the architect certification exam")
    db = SessionLocal()
    try:
        assert goal_matching.check_note(db, secret, scorer=_scorer({"Cloud certification": 0.99}), judge=lambda *a: {"verdict": "yes", "achievement": "x"}) == []
        def broken(*a):
            raise RuntimeError("Ollama is not running")
        out = goal_matching.check_note(db, plain, scorer=_scorer({"Cloud certification": 0.7}), judge=broken)
        assert [(a["goal_id"], a["state"]) for a in out] == [(gid, "suggested")]
    finally:
        db.close()
    # without embeddings: word overlap, suggestions only
    plain2 = _note(acc, "Second exam", "architect certification exam passed")
    db = SessionLocal()
    try:
        out = goal_matching.check_note(db, plain2, scorer=lambda n, g: ([goal_matching.word_overlap(n, t) for t in g], False))
        assert [(a["goal_id"], a["state"]) for a in out] == [(gid, "suggested")]
    finally:
        db.close()
    # matching switched off: nothing is checked; Goals switched off: the API says so
    from app.features import set_enabled
    plain3 = _note(acc, "Third exam", "architect certification exam passed again")
    db = SessionLocal()
    try:
        set_enabled(db, "goal_matching", False)
        assert goal_matching.check_note(db, plain3, scorer=lambda n, g: ([0.99] * len(g), True), judge=lambda *a: {"verdict": "yes", "achievement": "x"}) == []
        assert goal_matching.schedule_if_goals(db, plain3) is False
        set_enabled(db, "goal_matching", True)
        set_enabled(db, "goals", False)
        assert client.get("/api/goals").status_code == 403
        set_enabled(db, "goals", True)
    finally:
        db.close()
    suggestions = client.get("/api/goals/suggestions").json()["suggestions"]
    assert all(s["note_title"] != "Exam passed" for s in suggestions)


def test_parse_verdict_is_forgiving():
    assert goal_matching.parse_verdict('Sure: {"verdict": "YES", "achievement": " Signed  pilot "}') == {"verdict": "yes", "achievement": "Signed pilot"}
    assert goal_matching.parse_verdict("no idea")["verdict"] == "no"
    assert goal_matching.parse_verdict("hmm")["verdict"] == "maybe"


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


def test_goal_tool_link_is_optional_http_only_and_unescaped():
    assert client.get("/api/goals/settings").json() == {"tool_url": None, "tool_label": None}
    url = "https://goals.example.com/sf/goals?company=acme&amp;view=list#/goal-list?x=1&amp;y=2"
    out = client.put("/api/goals/settings", json={"tool_url": url, "tool_label": "Goal tool"}).json()
    assert out == {"tool_url": "https://goals.example.com/sf/goals?company=acme&view=list#/goal-list?x=1&y=2", "tool_label": "Goal tool"}
    assert client.get("/api/goals", params={"year": 2026}).json()["tool_label"] == "Goal tool"
    assert client.put("/api/goals/settings", json={"tool_url": "javascript:alert(1)"}).status_code == 400
    db = SessionLocal()
    try:
        assert mcp_api.TOOL_HANDLERS["bublex_update_goal_settings"](db, {"tool_url": ""}) == {"tool_url": None, "tool_label": None}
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
    yes = lambda *a: {"verdict": "yes", "achievement": "Workshop with two partners held"}
    score = _scorer({"Run partner workshops": 0.8})
    db = SessionLocal()
    try:
        # an open activity is not checked; once completed it counts
        assert goal_matching.check_activity(db, act, scorer=score, judge=yes) == []
    finally:
        db.close()
    assert client.put(f"/api/action-items/{act}", json={"status": "completed"}).status_code == 200
    db = SessionLocal()
    try:
        out = goal_matching.check_activity(db, act, scorer=score, judge=yes)
        assert [(a["goal_id"], a["state"], a["kind"]) for a in out] == [(gid, "confirmed", "activity")]
        assert goal_matching.check_activity(db, act, scorer=score, judge=yes) == []  # never twice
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
    status = goal_matching.start_scan(2026, scorer=score, judge=yes, background=False)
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
