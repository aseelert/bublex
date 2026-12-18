"""Year review of the goals: note pointers, merge / add / clean proposals with all sources, questions with three
answers, rewriting from an answer, status, Undo for everything, the scan that skips unchanged notes, REST and MCP."""
import json
import os
import re
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_goal_review.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
_AGENT_CONFIG = os.path.join(tempfile.gettempdir(), "bublex_goal_review_agent_providers.json")
if os.path.exists(_AGENT_CONFIG):
    os.remove(_AGENT_CONFIG)
os.environ["BUBLEX_AGENT_CONFIG"] = _AGENT_CONFIG
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import goal_matching, goal_review  # noqa: E402

init_db()
client = TestClient(app)
goal_matching.DELAY_SECONDS = 3600
goal_review.RUN_IN_BACKGROUND = False  # a started run is finished when the call returns


def _post(path, body):
    r = client.post(path, json=body)
    assert r.status_code in (200, 201), r.text
    return r.json()


def _account(name):
    return _post("/api/accounts", {"name": name})["id"]


def _note(account_id, title, content="text", date="2026-05-04", **extra):
    return _post(f"/api/accounts/{account_id}/notes", {"title": title, "content": content, "due_date": date, **extra})["id"]


def _goal(title, text="", year=2031):
    return _post("/api/goals", {"title": title, "goal_text": text, "year": year})["id"]


def _entry(goal_id, **body):
    return _post(f"/api/goals/{goal_id}/achievements", body)


class FakeAI:
    """Answers like the model: merges entries 1 and 2, asks one question about entry 1, rewrites with a marker."""

    def __init__(self):
        self.prompts = []

    def __call__(self, prompt, system):
        self.prompts.append(prompt)
        if prompt.startswith("You help a person prepare"):
            count = len(re.findall(r"^\[\d+\]", prompt, re.M))
            entries = [{"members": [1, 2], "title": "Lakehouse at Acme Retail: from the first workshop to the pilot",
                        "summary": "I ran the workshop with Priya Nair (Architect) and Dana Cole of Acme Retail and built the pilot (see note 12). Sources: Notes 3, 4.",
                        "people": ["Priya Nair", "Somebody Invented"], "customers": ["Dana Cole"]}]
            entries += [{"members": [n], "title": "", "summary": ""} for n in range(3, count + 1)]
            return json.dumps({"entries": entries})
        if prompt.startswith("You are the critical reviewer"):
            wants_questions = "Find at most 0 points" not in prompt
            questions = [{"entry": 1, "question": "The goal asks for two signed references. Is the pilot signed?", "why": "The entry reads like a win.",
                          "answers": [{"label": "Not signed yet", "description": "Say it is a pilot", "change": "State that the pilot is not signed yet.",
                                       "preview": "The pilot is not signed yet (see note 12)."},
                                      {"label": "Signed", "description": "Keep", "change": ""},
                                      {"label": "Remove it", "description": "Drop the claim", "change": "Remove the reference claim."}]},
                         {"entry": 1, "question": "Broken: only two answers", "answers": [{"label": "A"}, {"label": "B"}]}]
            return json.dumps({"questions": questions if wants_questions else [],
                               "status": {"value": "not_achieved" if wants_questions else "achieved", "reason": "One pilot, no signed reference.", "missing": "Two signed references."}})
        if prompt.startswith("Rewrite one entry"):
            instruction = re.search(r"Instruction: (.*)", prompt).group(1)
            return json.dumps({"title": "Lakehouse pilot at Acme Retail", "summary": f"REWRITTEN ({instruction})"})
        raise AssertionError(f"unexpected prompt: {prompt[:80]}")


def test_note_pointers_are_removed_from_texts():
    clean = goal_review.clean_note_refs
    assert clean("Acme Retail: duplicate closed (#118), value updated (#113, #138).") == "Acme Retail: duplicate closed, value updated."
    assert clean("I answered the question in detail (Note 81). Then the RfP followed.") == "I answered the question in detail. Then the RfP followed."
    assert clean("Lead role in five accounts. Quellen: Notes 149, 110, 111.") == "Lead role in five accounts."
    assert clean("Workshop held (note: Kick-off with the board)") == "Workshop held"
    assert clean("Done, siehe Notiz 12 und 13.") == "Done."
    assert clean("We are #1 in the market and wrote 3 notes.") == "We are #1 in the market and wrote 3 notes."  # no pointer
    assert goal_review.has_note_refs("see note 4") and not goal_review.has_note_refs("A note for the team")


def _setup():
    acme = _account("Acme Retail Review Test")
    role = next(r["id"] for r in client.get("/api/roles").json() if r["name"] == "Architect")  # a built-in role
    person = _post("/api/persons", {"name": "Priya Nair", "role_id": role})["id"]
    customer = _post("/api/customers", {"name": "Dana Cole", "title": "Head of Data", "account_ids": [acme]})["id"]
    n1 = _note(acme, "Workshop lakehouse", "We held the workshop.", "2031-02-03", assigned_person_ids=[person], customer_ids=[customer])
    n2 = _note(acme, "Pilot built", "The pilot runs.", "2031-06-10", customer_ids=[customer])
    n3 = _note(acme, "Secret pricing", "hidden", "2031-07-01", is_sensitive=True)
    goal = _goal("Reference customers", "Two signed reference customers this year.")
    empty = _goal("Learning", "120 learning hours.")
    a1 = _entry(goal, note_id=n1, title="Workshop held at Acme Retail", description="I held the workshop.")
    a2 = _entry(goal, note_id=n2, title="Pilot built", description="I built the pilot (#77). Sources: Notes 3, 4.")
    a3 = _entry(goal, title="Talk at the user group", description="I gave a talk.", achieved_on="2031-09-01")
    a4 = _entry(goal, note_id=n3, title="Pricing agreed")
    db = SessionLocal()
    try:
        from app.models.goal import GoalAchievement

        row = db.get(GoalAchievement, a4["id"])
        row.state = "suggested"  # a suggestion that stands alone
        db.commit()
    finally:
        db.close()
    return {"goal": goal, "empty": empty, "a": [a1["id"], a2["id"], a3["id"], a4["id"]], "notes": [n1, n2, n3], "role": role}


def test_review_merges_asks_and_everything_can_be_taken_back(monkeypatch):
    ids = _setup()
    ai = FakeAI()
    monkeypatch.setattr(goal_review, "default_writer", ai)
    run = _post("/api/goal-reviews", {"year": 2031})
    assert run["status"] == "ready" and run["stage"] == "done" and run["scan"] is False
    kinds = [p["kind"] for p in run["proposals"]]
    assert kinds == ["clean", "merge", "add"], kinds
    clean, merge, add = run["proposals"]
    assert clean["member_ids"] == [ids["a"][1]]  # only the entry that points at notes
    # the merged text never points at notes, invented people are dropped, known ones keep their spelling
    assert merge["member_ids"] == ids["a"][:2] and "note 12" not in merge["description"] and "Sources" not in merge["description"]
    assert merge["people"] == ["Priya Nair"] and merge["customers"] == ["Dana Cole"] and merge["accounts"] == ["Acme Retail Review Test"]
    assert add["member_ids"] == [ids["a"][3]]
    # the model saw the colleague with her role and the customer contact, but not the sensitive note's people
    assert "colleagues on it: Priya Nair (Architect)" in ai.prompts[0] and "customer contacts on it: Dana Cole (Head of Data)" in ai.prompts[0]
    # questions: the broken one (two answers) is dropped; the empty goal gets its own question without the AI
    assert [(q["goal_id"], len(q["options"])) for q in run["questions"]] == [(ids["goal"], 3), (ids["empty"], 3)]
    asked = run["questions"][0]
    assert asked["proposal_id"] == merge["id"] and asked["options"][0]["recommended"] is True and asked["options"][1]["recommended"] is False
    assert asked["options"][0]["preview"] == "The pilot is not signed yet." and asked["options"][1]["preview"] is None  # the draft, without note pointers
    statuses = {s["goal_id"]: s for s in run["statuses"]}
    assert statuses[ids["goal"]]["recommended"] == "not_achieved" and statuses[ids["goal"]]["options"][0] == "not_achieved"
    assert statuses[ids["empty"]]["recommended"] == "not_achieved"
    assert "| Goal | Entries | To merge | Questions | Suggested status |" in run["summary_md"] and "## Verdict per goal" in run["summary_md"]
    rid = run["id"]

    # an answer rewrites the proposal while it is still open
    run = _post(f"/api/goal-reviews/{rid}/questions/{asked['id']}/answer", {"option": 0, "text": "signature expected in January"})
    merge = run["proposals"][1]
    assert merge["description"].startswith("REWRITTEN (State that the pilot is not signed yet. The person adds: signature expected in January")
    assert run["questions"][0]["state"] == "answered" and run["questions"][0]["result"] == "The proposed entry was rewritten."
    run = _post(f"/api/goal-reviews/{rid}/questions/{asked['id']}/revert", {})
    assert run["proposals"][1]["description"].startswith("I ran the workshop") and run["questions"][0]["state"] == "open"

    # apply the merge with an edited text: one entry stays, the other is archived, both notes stay linked
    run = _post(f"/api/goal-reviews/{rid}/proposals/{merge['id']}/apply", {"description": "I ran the workshop and built the pilot."})
    merged = next(p for p in run["proposals"] if p["id"] == merge["id"])
    assert merged["state"] == "applied" and merged["achievement_id"] == ids["a"][1]  # the newest counting entry is kept
    goal = client.get(f"/api/goals/{ids['goal']}").json()
    kept = next(a for a in goal["achievements"] if a["id"] == ids["a"][1])
    assert kept["title"].startswith("Lakehouse at Acme Retail") and kept["description"] == "I ran the workshop and built the pilot."
    assert {s["id"] for s in kept["sources"]} == set(ids["notes"][:2]) and kept["people"] == ["Priya Nair"] and kept["customers"] == ["Dana Cole"]
    assert ids["a"][0] not in [a["id"] for a in goal["achievements"]]  # archived
    assert ids["a"][0] in [a["id"] for a in client.get(f"/api/goals/{ids['goal']}", params={"include_archived": True}).json()["achievements"]]

    # now the question changes the saved entry; Undo brings the text back
    run = _post(f"/api/goal-reviews/{rid}/questions/{asked['id']}/answer", {"text": "it is a pilot, not a reference"})
    kept = next(a for a in client.get(f"/api/goals/{ids['goal']}").json()["achievements"] if a["id"] == ids["a"][1])
    assert kept["description"] == "REWRITTEN (it is a pilot, not a reference)" and run["questions"][0]["answer"] == {"option": None, "text": "it is a pilot, not a reference"}
    assert client.post(f"/api/goal-reviews/{rid}/questions/{asked['id']}/answer", json={"option": 1}).status_code == 400  # answered already
    _post(f"/api/goal-reviews/{rid}/questions/{asked['id']}/revert", {})

    # Undo of the merge: both entries are back as they were, the extra link is gone
    run = _post(f"/api/goal-reviews/{rid}/proposals/{merge['id']}/revert", {})
    goal = client.get(f"/api/goals/{ids['goal']}").json()
    by_id = {a["id"]: a for a in goal["achievements"]}
    assert by_id[ids["a"][0]]["title"] == "Workshop held at Acme Retail" and by_id[ids["a"][1]]["title"] == "Pilot built"
    assert [s["id"] for s in by_id[ids["a"][1]]["sources"]] == [ids["notes"][1]]

    # clean: the pointers go, the rest of the text stays; add: the suggestion counts
    _post(f"/api/goal-reviews/{rid}/proposals/{clean['id']}/apply", {})
    assert next(a for a in client.get(f"/api/goals/{ids['goal']}").json()["achievements"] if a["id"] == ids["a"][1])["description"] == "I built the pilot."
    run = _post(f"/api/goal-reviews/{rid}/proposals/{add['id']}/apply", {})
    added = next(a for a in client.get(f"/api/goals/{ids['goal']}").json()["achievements"] if a["id"] == ids["a"][3])
    assert added["state"] == "confirmed" and added["sources"] == [] and added["note_title"] == "Sensitive note"  # sensitive: no source, no title
    run = _post(f"/api/goal-reviews/{rid}/proposals/{add['id']}/revert", {})
    assert _post(f"/api/goal-reviews/{rid}/proposals/{add['id']}/dismiss", {})["open_proposals"] == 1  # the merge is open again

    # the empty goal: the recommended answer sets the status; taking it back restores it
    empty_q = run["questions"][1]
    run = _post(f"/api/goal-reviews/{rid}/questions/{empty_q['id']}/answer", {"option": 0})
    assert client.get(f"/api/goals/{ids['empty']}").json()["status"] == "not_achieved"
    _post(f"/api/goal-reviews/{rid}/questions/{empty_q['id']}/revert", {})
    assert client.get(f"/api/goals/{ids['empty']}").json()["status"] == "active"
    assert _post(f"/api/goal-reviews/{rid}/questions/{empty_q['id']}/skip", {})["open_questions"] == 1

    # status: judge again after the answers, then decide
    run = _post(f"/api/goal-reviews/{rid}/rejudge", {"goal_id": ids["goal"]})
    again = next(s for s in run["statuses"] if s["goal_id"] == ids["goal"])
    assert again["recommended"] == "achieved" and again["options"] == ["achieved", "not_achieved", "overachieved"]
    run = _post(f"/api/goal-reviews/{rid}/statuses/{ids['goal']}", {"status": "achieved"})
    assert client.get(f"/api/goals/{ids['goal']}").json()["status"] == "achieved"
    assert next(s for s in run["statuses"] if s["goal_id"] == ids["goal"])["chosen"] == "achieved"
    assert client.post(f"/api/goal-reviews/{rid}/statuses/{ids['goal']}", json={"status": "bogus"}).status_code == 400
    run = _post(f"/api/goal-reviews/{rid}/statuses/{ids['goal']}/revert", {})
    assert client.get(f"/api/goals/{ids['goal']}").json()["status"] == "active" and run["open_statuses"] == 2
    _post(f"/api/goal-reviews/{rid}/statuses/{ids['goal']}", {"status": "achieved"})

    # the export never points at notes
    text = client.get("/api/goals/export", params={"year": 2031}).text
    assert "(note:" not in text and "Reference customers (achieved)" in text

    listed = client.get("/api/goal-reviews", params={"year": 2031}).json()
    assert listed["latest"]["id"] == rid and "proposals" not in listed["reviews"][0]
    assert client.get("/api/goal-reviews/999999").status_code == 404 and client.post("/api/goal-reviews", json={"year": 1999}).status_code == 400


def test_mcp_tools_read_answer_and_respect_the_switch(monkeypatch):
    monkeypatch.setattr(goal_review, "default_writer", FakeAI())
    h = mcp_api.TOOL_HANDLERS
    db = SessionLocal()
    try:
        started = h["bublex_start_goal_review"](db, {"year": 2031})["review"]
        assert started["status"] == "ready" and "proposals" not in started
        review = h["bublex_get_goal_review"](db, {"year": 2031})["review"]
        assert review["id"] == started["id"] and review["questions"]
        qid = review["questions"][0]["id"]
        assert h["bublex_goal_review_answer"](db, {"question_id": qid, "action": "skip", "year": 2031})["review"]["questions"][0]["state"] == "skipped"
        merge = next((p for p in review["proposals"] if p["kind"] == "merge"), None)
        if merge:
            assert h["bublex_goal_review_proposal"](db, {"proposal_id": merge["id"], "action": "dismiss", "review_id": review["id"]})["review"]["proposals"]
        assert h["bublex_delete_goal_review"](db, {"review_id": review["id"]})["deleted"] is True
        client.put("/api/admin/features/goal_review", json={"enabled": False})
        try:
            h["bublex_get_goal_review"](db, {"year": 2031})
            raise AssertionError("the switch is off")
        except ValueError as exc:
            assert "switched off" in str(exc)
        assert client.get("/api/goal-reviews", params={"year": 2031}).status_code == 403
    finally:
        client.put("/api/admin/features/goal_review", json={"enabled": True})
        db.close()
    assert mcp_api._tool_kind("bublex_get_goal_review") == "read" and mcp_api._tool_kind("bublex_goal_review_answer") == "write"
    assert mcp_api._tool_kind("bublex_delete_goal_review") == "delete"


def test_scan_checks_a_note_once_until_it_changes(monkeypatch):
    monkeypatch.setattr(goal_review, "default_writer", FakeAI())
    acc = _account("Bluefield Energy Review Test")
    _goal("Energy wins", "Win energy customers.", year=2032)
    nid = _note(acc, "Tender won", "We won the tender.", "2032-03-01")
    seen = []

    def classifier(text, goals):
        seen.append(text.splitlines()[0])
        return []

    db = SessionLocal()
    try:
        first = goal_review.start(db, 2032, scan=True, classifier=classifier)
        assert first.status == "ready" and seen == ["Title: Tender won"]
        goal_review.start(db, 2032, scan=True, classifier=classifier)
        assert len(seen) == 1  # unchanged since the last run: not sent to the AI again
        assert "1 notes and activities looked through" in goal_review.latest_run(db, 2032).summary_md
    finally:
        db.close()
    client.put(f"/api/notes/{nid}", json={"content": "We won the tender and signed."})
    db = SessionLocal()
    try:
        goal_review.start(db, 2032, scan=True, classifier=classifier)
        assert len(seen) == 2  # edited: checked again
    finally:
        db.close()


def test_notes_are_checked_on_save_only_with_the_switch():
    acc = _account("Harbor Insurance Review Test")
    nid = _note(acc, "Renewal call", "text", "2031-04-01")
    db = SessionLocal()
    try:
        assert goal_matching.schedule_if_goals(db, nid) is False  # default: the year review looks through everything
        client.put("/api/admin/features/goal_match_on_save", json={"enabled": True})
        db.expire_all()
        assert goal_matching.schedule_if_goals(db, nid) is True
    finally:
        client.put("/api/admin/features/goal_match_on_save", json={"enabled": False})
        db.close()


def test_a_run_interrupted_by_a_restart_is_marked_failed():
    from app.models.goal import GoalReviewRun

    db = SessionLocal()
    try:
        run = GoalReviewRun(year=2031, status="running", stage="merge")
        db.add(run)
        db.commit()
        out = client.get(f"/api/goal-reviews/{run.id}").json()
        assert out["status"] == "failed" and "interrupted" in out["error"]
        assert client.post(f"/api/goal-reviews/{run.id}/proposals/p1/apply", json={}).status_code == 400
    finally:
        db.close()


def test_author_is_left_out_long_texts_are_shortened_and_a_silent_ai_fails_the_run(monkeypatch):
    acc = _account("Acme Retail Author Test")
    me = _post("/api/persons", {"name": "Alex Morgan"})["id"]
    other = _post("/api/persons", {"name": "Sam Rivera"})["id"]
    notes = [_note(acc, f"Step {i}", "text", f"2033-0{i}-01", assigned_person_ids=[me] + ([other] if i == 1 else [])) for i in range(1, 5)]
    for i in range(5, 12):  # most notes carry the author
        _note(acc, f"More {i}", "text", "2033-08-01", assigned_person_ids=[me])
    gid = _goal("Platform rollout", "Roll out the platform at one customer.", year=2033)
    for i, nid in enumerate(notes, 1):
        _entry(gid, note_id=nid, title=f"Rollout step {i}", description="I did the step.")
    db = SessionLocal()
    try:
        assert goal_review.author_name(db) == "Alex Morgan"
    finally:
        db.close()
    prompts = []

    def ai(prompt, system):
        prompts.append(prompt)
        if prompt.startswith("You help a person prepare"):
            return json.dumps({"entries": [{"members": [1, 2, 3, 4], "title": "Platform rollout at Acme Retail", "summary": "I did it. " * 150,
                                            "people": ["Alex Morgan", "Sam Rivera"]}]})
        if prompt.startswith("This entry of a year-end"):
            return json.dumps({"summary": "I rolled the platform out in four steps with Sam Rivera. Result: live in production."})
        return json.dumps({"questions": [], "status": {"value": "", "reason": "unclear"}})

    monkeypatch.setattr(goal_review, "default_writer", ai)
    run = _post("/api/goal-reviews", {"year": 2033})
    merge = run["proposals"][0]
    assert 'The author is Alex Morgan: write "I"' in prompts[0] and "colleagues on it: Sam Rivera" in prompts[0] and "Alex Morgan (" not in prompts[0]
    assert merge["people"] == ["Sam Rivera"]  # the author is not one of the people of an entry
    assert merge["description"].endswith("Result: live in production.")  # shortened by the AI, not cut off
    status = run["statuses"][0]
    assert status["recommended"] is None and status["options"] == ["achieved", "not_achieved", "overachieved"]  # no made-up recommendation
    assert "| open |" in run["summary_md"]

    def silent(prompt, system):
        raise RuntimeError("The model is not installed")

    gid2 = _goal("Second goal", "Something else.", year=2033)
    _entry(gid2, title="One", description="a")
    _entry(gid2, title="Two", description="b")
    monkeypatch.setattr(goal_review, "default_writer", silent)
    failed = _post("/api/goal-reviews", {"year": 2033})
    assert failed["status"] == "failed" and "The AI did not answer" in failed["error"] and "not installed" in failed["error"]


def test_the_review_uses_the_goals_model_until_it_has_its_own():
    from app.services import agent_providers

    assert goal_review.ai_feature() == "goal_review"
    agent_providers.set_feature_models({"goal_match": {"provider_id": "ollama", "model": "model-a"}})
    try:
        assert goal_review.ai_feature() == "goal_match"
        agent_providers.set_feature_models({"goal_match": {"provider_id": "ollama", "model": "model-a"}, "goal_review": {"provider_id": "ollama", "model": "model-b"}})
        assert goal_review.ai_feature() == "goal_review"
    finally:
        agent_providers.set_feature_models({})


def test_scan_can_be_limited_to_some_accounts(monkeypatch):
    monkeypatch.setattr(goal_review, "default_writer", FakeAI())
    energy, retail = _account("Bluefield Energy Scope Test"), _account("Acme Retail Scope Test")
    _goal("Scope goal", "Anything.", year=2034)
    _note(energy, "Energy note", "text", "2034-03-01")
    _note(retail, "Retail note", "text", "2034-03-02")
    _note(retail, "Retail note of another year", "text", "2035-03-02")
    seen = []

    def classifier(text, goals):
        seen.append(text.splitlines()[0])
        return []

    db = SessionLocal()
    try:
        run = goal_review.start(db, 2034, scan=True, account_ids=[energy], classifier=classifier)
        out = goal_review.run_dict(db, run)
        assert seen == ["Title: Energy note"] and out["account_ids"] == [energy]
        assert "1 notes and activities of 1 account looked through" in out["summary_md"]
        goal_review.start(db, 2034, scan=True, classifier=classifier)  # all accounts: the year's other note, not the energy one again
        assert seen == ["Title: Energy note", "Title: Retail note"]
        goal_review.start(db, 2034, scan=True, account_ids=[retail], classifier=classifier)
        assert len(seen) == 2  # nothing changed since
    finally:
        db.close()
    assert client.post("/api/goal-reviews", json={"year": 2034, "scan": True, "account_ids": [999999]}).status_code == 400
    assert _post("/api/goal-reviews", {"year": 2034, "scan": False, "account_ids": [energy]})["account_ids"] == []  # only matters with scan


def test_private_accounts_count_without_their_name_and_sensitive_notes_are_only_counted(monkeypatch):
    ai = FakeAI()
    monkeypatch.setattr(goal_review, "default_writer", ai)
    private = _post("/api/accounts", {"name": "My evenings", "is_personal": True})["id"]
    work = _account("Harbor Insurance Private Test")
    gid = _goal("Keep learning", "A course per year.", year=2036)
    course = _note(private, "Finished the architecture course", "Passed the exam.", "2036-05-01")
    _note(private, "Health check", "secret", "2036-06-01", is_sensitive=True)
    _note(work, "Customer call", "text", "2036-06-02")
    seen = []

    def classifier(text, goals):
        seen.append(text)
        return []

    db = SessionLocal()
    try:
        run = goal_review.run_dict(db, goal_review.start(db, 2036, scan=True, classifier=classifier))
        assert len(seen) == 2 and not any("secret" in t for t in seen)  # the sensitive note is never read
        mine = next(t for t in seen if "architecture course" in t)
        assert "Account: private" in mine and "My evenings" not in mine  # a private account is no customer and is not named
        assert run["include_private"] is True and run["sensitive_skipped"] == 1 and "1 sensitive note not read" in run["summary_md"]
        seen.clear()
        client.put(f"/api/notes/{course}", json={"content": "Passed the exam with 92 percent."})
        db.expire_all()
        out = goal_review.run_dict(db, goal_review.start(db, 2036, scan=True, include_private=False, classifier=classifier))
        assert seen == [] and out["include_private"] is False and out["sensitive_skipped"] == 0
        assert "private accounts left out" in out["summary_md"]
    finally:
        db.close()
    # an entry from a private note: the proposal is marked private, the prompt says so and keeps the account's name out
    _entry(gid, note_id=course, title="Architecture course finished", description="I passed the exam.")
    _entry(gid, title="Read two books", description="On streaming.")
    ai.prompts.clear()
    run = _post("/api/goal-reviews", {"year": 2036})
    assert "private (the person's own time, not a customer)" in ai.prompts[0] and "My evenings" not in ai.prompts[0]
    merge = next(p for p in run["proposals"] if p["kind"] == "merge")
    assert merge["private"] is True and merge["accounts"] == []


def test_reviewer_alone_again_and_again_with_three_levels_and_a_comparison(monkeypatch):
    prompts = []

    def ai(prompt, system):
        prompts.append(prompt)
        assert not prompt.startswith("You help a person prepare"), "the reviewer alone never merges"
        hard = "hardest reviewer" in prompt
        question = {"entry": 1, "question": "Is it signed?", "answers": [{"label": "No", "change": ""}, {"label": "Yes", "change": ""}, {"label": "Later", "change": ""}]}
        return json.dumps({"questions": [question] * 6, "status": {"value": "not_achieved" if hard else "achieved", "reason": "Because."}})

    monkeypatch.setattr(goal_review, "default_writer", ai)
    gid = _goal("Sign the customer", "One signed contract.", year=2037)
    _entry(gid, title="Offer sent", description="I sent the offer.")
    _entry(gid, title="Offer discussed", description="I discussed the offer.")
    first = _post("/api/goal-reviews", {"year": 2037, "mode": "review", "strictness": "low"})
    assert first["mode"] == "review" and first["strictness"] == "low" and first["proposals"] == [] and first["stage"] == "done"
    assert "supportive reviewer" in prompts[0] and "Find at most 2 points" in prompts[0] and len(first["questions"]) == 2
    assert "reviewer: gentle" in first["summary_md"] and "review only" in first["summary_md"] and "Last review" not in first["summary_md"]
    _post(f"/api/goal-reviews/{first['id']}/questions/{first['questions'][0]['id']}/answer", {"option": 0, "text": "signature planned for March"})
    second = _post("/api/goal-reviews", {"year": 2037, "mode": "review", "strictness": "high"})
    assert "hardest reviewer" in prompts[-1] and "Find at most 5 points" in prompts[-1] and len(second["questions"]) == 5
    assert "Is it signed? -> No: signature planned for March" in prompts[-1] and "do not ask it again" in prompts[-1]  # the answer stays valid
    assert "| not achieved | achieved (gentle) → changed |" in second["summary_md"] and "## Verdict per goal" in second["summary_md"]
    assert client.post("/api/goal-reviews", json={"year": 2037, "strictness": "brutal"}).status_code == 400
    assert client.post("/api/goal-reviews", json={"year": 2037, "mode": "other"}).status_code == 400


def test_too_long_entries_are_split_and_mcp_refuses_more_than_1000_characters(monkeypatch):
    acc = _account("Acme Retail Split Test")
    nid = _note(acc, "Long project", "text", "2038-02-01")
    gid = _goal("Deliver the project", "Deliver it.", year=2038)
    long_text = "I did a lot. " * 120
    db = SessionLocal()
    try:
        h = mcp_api.TOOL_HANDLERS
        try:
            h["bublex_create_goal_achievement"](db, {"goal_id": gid, "title": "Too long", "description": long_text})
            raise AssertionError("more than 1000 characters must be refused")
        except ValueError as exc:
            assert "at most 1000 characters" in str(exc) and "split it" in str(exc)
        ok = h["bublex_create_goal_achievement"](db, {"goal_id": gid, "title": "Fits", "description": "x" * 990})["achievement"]
        try:
            h["bublex_update_goal_achievement"](db, {"achievement_id": ok["id"], "title": "This title makes it too long"})
            raise AssertionError("an edit beyond the limit must be refused")
        except ValueError:
            pass
        assert h["bublex_update_goal_achievement"](db, {"achievement_id": ok["id"], "is_archived": True})["achievement"]["is_archived"] is True
    finally:
        db.close()
    long = _entry(gid, note_id=nid, title="The whole project", description=long_text)  # the REST API of the page still stores it

    def ai(prompt, system):
        if prompt.startswith("This entry of a year-end self-assessment is too long"):
            assert "Split it into 2 entries" in prompt
            return json.dumps({"parts": [{"title": "Project: design phase", "summary": "I designed it."}, {"title": "Project: rollout", "summary": "I rolled it out."}]})
        return json.dumps({"questions": [], "status": {"value": "achieved", "reason": "Done."}})

    monkeypatch.setattr(goal_review, "default_writer", ai)
    run = _post("/api/goal-reviews", {"year": 2038})
    split = next(p for p in run["proposals"] if p["kind"] == "split")
    assert split["member_ids"] == [long["id"]] and [x["title"] for x in split["parts"]] == ["Project: design phase", "Project: rollout"]
    run = _post(f"/api/goal-reviews/{run['id']}/proposals/{split['id']}/apply", {})
    rows = client.get(f"/api/goals/{gid}").json()["achievements"]
    assert sorted(a["title"] for a in rows) == ["Project: design phase", "Project: rollout"]
    assert all([s["id"] for s in a["sources"]] == [nid] for a in rows)  # both parts rest on the same note
    _post(f"/api/goal-reviews/{run['id']}/proposals/{split['id']}/revert", {})
    rows = client.get(f"/api/goals/{gid}").json()["achievements"]
    assert [a["title"] for a in rows] == ["The whole project"] and rows[0]["description"].startswith("I did a lot.")


def test_a_running_analysis_and_the_year_check_can_be_stopped(monkeypatch):
    gid = _goal("Stop goal one", "Anything.", year=2039)
    _entry(gid, title="A", description="a")
    _entry(gid, title="B", description="b")
    gid2 = _goal("Stop goal two", "Anything.", year=2039)
    _entry(gid2, title="C", description="c")
    _entry(gid2, title="D", description="d")
    calls = []

    def ai(prompt, system):
        calls.append(prompt[:20])
        other = SessionLocal()
        try:
            activity = client.get("/api/index/activity").json()
            assert "Goals: year review" in activity["stoppable"]  # notes of other tests may wait for the index too
            assert {"id": "job:goal_review", "title": "Goals: year review", "kind": "job"} in activity["tasks"]
            stopped = client.post("/api/index/activity/stop").json()  # the X on the AI indicator
            assert "Goals: year review" in stopped["stopped"]
        finally:
            other.close()
        return json.dumps({"entries": []})

    monkeypatch.setattr(goal_review, "default_writer", ai)
    run = _post("/api/goal-reviews", {"year": 2039})
    assert run["status"] == "stopped" and len(calls) == 1 and "You stopped the analysis" in run["error"]  # the second goal was never sent
    assert client.post(f"/api/goal-reviews/{run['id']}/proposals/p1/apply", json={}).status_code == 400
    assert client.post(f"/api/goal-reviews/{run['id']}/stop").json()["status"] == "stopped"  # nothing runs: nothing to stop
    assert client.get("/api/goal-reviews", params={"year": 2039}).json()["ready"] is None  # no finished run before it
    assert client.get("/api/index/activity").json()["stoppable"] == [] and client.post("/api/index/activity/stop").json() == {"stopped": []}

    acc = _account("Acme Retail Stop Test")
    for i in range(3):
        _note(acc, f"Stop note {i}", "text", f"2039-0{i + 1}-01")
    seen = []

    def classifier(text, goals):
        seen.append(text)
        assert client.post("/api/goal-scan/stop").json()["running"] is True
        return []

    out = goal_matching.start_scan(2039, classifier=classifier, background=False)
    assert len(seen) == 1 and out["stopped"] is True and out["done"] == 1 and out["total"] >= 3
