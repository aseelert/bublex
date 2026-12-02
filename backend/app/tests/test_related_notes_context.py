import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_related_notes_context.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

import app.api.ai as ai_api  # noqa: E402
import app.api.notes as notes_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.ai_settings import DEFAULT_SUMMARY_PROMPT  # noqa: E402
from app.models.note import Note as NoteModel  # noqa: E402
from app.services.related_notes_context import format_related_notes_block  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)


class FakeOllama:
    model = "fake-model"

    def __init__(self):
        self.prompts = []

    def chat(self, prompt, context=None):
        self.prompts.append(prompt)
        return '{"title": "Follow up", "description": "d", "due_date": null}'


def _note(account_id, title, content, **extra):
    body = {"title": title, "content": content, "assigned_person_ids": [], "customer_ids": [], "tags": [], **extra}
    return client.post(f"/api/accounts/{account_id}/notes", json=body).json()


def _setup():
    account = client.post("/api/accounts", json={"name": "Acme"}).json()
    blocker = _note(account["id"], "Security review", "Blocked because: A) pen test pending, B) DPA unsigned, C) no budget owner.")
    mine = _note(account["id"], "Rollout plan", "We want to roll out in Q1.")
    return account, blocker, mine


def _link(source_id, target_id, link_type):
    r = client.post(f"/api/notes/{source_id}/links", json={"target_note_id": target_id, "link_type": link_type})
    assert r.status_code == 200, r.text


def _block(note_id):
    db = SessionLocal()
    try:
        return format_related_notes_block(db.query(NoteModel).get(note_id))
    finally:
        db.close()


def test_blocks_link_reads_correctly_from_both_sides():
    _, blocker, mine = _setup()
    _link(mine["id"], blocker["id"], "blocks")  # source is blocked by target

    mine_block = _block(mine["id"])
    assert 'this note is BLOCKED BY "Security review"' in mine_block
    assert "pen test pending" in mine_block  # excerpt gives the reasons

    blocker_block = _block(blocker["id"])
    assert 'this note BLOCKS "Rollout plan"' in blocker_block


def test_follows_and_references_direction():
    account, blocker, mine = _setup()
    other = _note(account["id"], "Kickoff", "kickoff done")
    _link(mine["id"], other["id"], "follows")  # source is followed by target
    _link(mine["id"], blocker["id"], "references")
    block = _block(mine["id"])
    assert 'is FOLLOWED BY "Kickoff"' in block
    assert 'references "Security review"' in block
    assert 'FOLLOWS (continues) "Rollout plan"' in _block(other["id"])


def test_sensitive_related_note_exposes_no_text():
    account, blocker, mine = _setup()
    secret = _note(account["id"], "Pricing talk", "discount of 40 percent", is_sensitive=True)
    _link(mine["id"], secret["id"], "related")
    block = _block(mine["id"])
    assert '"Pricing talk"' in block and "40 percent" not in block
    assert "sensitive note" in block


def test_open_activities_of_related_note_are_listed_and_closed_ones_are_not():
    account, blocker, mine = _setup()
    _link(mine["id"], blocker["id"], "blocks")
    for title, status in (("Sign DPA", "open"), ("Old thing", "completed")):
        client.post("/api/action-items", json={
            "account_id": account["id"], "title": title, "status": status,
            "due_date": "2030-05-01", "note_ids": [blocker["id"]],
        })
    block = _block(mine["id"])
    assert "Sign DPA" in block and "due 2030-05-01" in block
    assert "Old thing" not in block


def test_no_links_gives_empty_block_and_limit_is_applied():
    account, blocker, mine = _setup()
    assert _block(mine["id"]) == ""
    for i in range(8):
        n = _note(account["id"], f"Extra {i}", "x")
        _link(mine["id"], n["id"], "related")
    assert _block(mine["id"]).count("this note is related to") == 5


def test_summary_context_and_activity_prompt_include_related_notes(monkeypatch):
    account, blocker, mine = _setup()
    _link(mine["id"], blocker["id"], "blocks")

    fake = FakeOllama()
    monkeypatch.setattr(ai_api, "OllamaService", lambda: fake)
    monkeypatch.setattr("app.services.text_generation.OllamaService", lambda: fake)
    client.post("/api/ai/suggest-activity", json={"note_id": mine["id"]})
    assert 'BLOCKED BY "Security review"' in fake.prompts[0]
    assert "DPA unsigned" in fake.prompts[0]

    db = SessionLocal()
    try:
        context = ai_api._build_relationship_context(db.query(NoteModel).get(mine["id"]))
    finally:
        db.close()
    assert 'BLOCKED BY "Security review"' in context and "pen test pending" in context


def test_default_summary_prompt_asks_for_related_notes_section():
    assert "**Related Notes**" in DEFAULT_SUMMARY_PROMPT
    assert "never reverse it" in DEFAULT_SUMMARY_PROMPT
    DEFAULT_SUMMARY_PROMPT.format(lang_instruction="x", account_name="y", context="z")  # placeholders still valid


def test_migration_upgrades_only_the_unedited_default():
    from app.migrations.scripts import m0015_summary_prompt_related_notes as m

    client.get("/api/ai-settings")  # creates the settings row on first read
    db = SessionLocal()
    try:
        assert db.execute(text("SELECT COUNT(*) FROM ai_settings")).scalar() == 1
        db.execute(text("UPDATE ai_settings SET summary_prompt = :p"), {"p": m.OLD_DEFAULT})
        db.commit()
        with db.get_bind().begin() as conn:
            m.up(conn)
            m.up(conn)  # idempotent
        assert db.execute(text("SELECT summary_prompt FROM ai_settings")).scalar() == DEFAULT_SUMMARY_PROMPT

        db.execute(text("UPDATE ai_settings SET summary_prompt = 'my own prompt {context}'"))
        db.commit()
        with db.get_bind().begin() as conn:
            m.up(conn)
        assert db.execute(text("SELECT summary_prompt FROM ai_settings")).scalar() == "my own prompt {context}"
    finally:
        db.close()
