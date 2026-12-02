import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "prompt_assignments.db")
for _f in (_DB_PATH, _DB_PATH + "-journal"):
    if os.path.exists(_f):
        os.remove(_f)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.ai_settings import DEFAULT_SUMMARY_PROMPT, DEFAULT_TITLE_PROMPT_DE, DEFAULT_TITLE_PROMPT_EN  # noqa: E402
from app.services.ollama_service import OllamaService  # noqa: E402

init_db()
client = TestClient(app)

SUMMARY = "CUSTOM SUMMARY for {account_name}. {lang_instruction}\n{context}"
TITLE_DE = "DE-Titel {max_length}: {content}"
TITLE_EN = "EN title {max_length}: {content}"


def _prompt(application, name, body, language=None):
    r = client.post("/api/prompts", json={"application": application, "name": name, "body": body, "language": language})
    assert r.status_code == 201, r.text
    return r.json()


def _assign(application, prompt_id):
    return client.put(f"/api/prompts/assignments/{application}", json={"prompt_id": prompt_id})


def test_default_behaviour_is_unchanged_without_assignment():
    assert OllamaService.get_summary_prompt() == DEFAULT_SUMMARY_PROMPT
    assert OllamaService.get_prompt("title_prompt_de", DEFAULT_TITLE_PROMPT_DE) == DEFAULT_TITLE_PROMPT_DE
    rows = {a["application"]: a for a in client.get("/api/prompts/assignments").json()}
    assert rows["summary"]["source"] == "builtin" and rows["summary"]["prompt_id"] is None


def test_assigned_prompt_is_used_and_clearing_restores_the_default():
    p = _prompt("summary", "Mine", SUMMARY)
    result = _assign("summary", p["id"]).json()
    assert result["source"] == "custom" and result["prompt_name"] == "Mine"
    assert OllamaService.get_summary_prompt() == SUMMARY
    assert OllamaService.get_summary_prompt("de") == SUMMARY  # 'any' variant serves every language

    assert _assign("summary", None).json()["source"] == "builtin"
    assert OllamaService.get_summary_prompt() == DEFAULT_SUMMARY_PROMPT


def test_language_variants_of_the_assigned_prompt_are_picked_by_language():
    de = _prompt("title", "Kurz", TITLE_DE, "de")
    en = _prompt("title", "Kurz", TITLE_EN, "en")
    _assign("title", de["id"])  # either variant selects the whole logical prompt
    assert OllamaService.get_prompt("title_prompt_de", "x") == TITLE_DE
    assert OllamaService.get_prompt("title_prompt_en", "x") == TITLE_EN

    client.delete(f"/api/prompts/{de['id']}")  # assigned variant deleted -> assignment moves to the sibling
    assert {a["application"]: a for a in client.get("/api/prompts/assignments").json()}["title"]["prompt_id"] == en["id"]
    assert OllamaService.get_prompt("title_prompt_en", "x") == TITLE_EN
    assert OllamaService.get_prompt("title_prompt_de", "x") == TITLE_EN  # no DE variant left: assigned row is the fallback

    client.delete(f"/api/prompts/{en['id']}")  # last variant deleted -> back to the built-in default
    assert OllamaService.get_prompt("title_prompt_en", DEFAULT_TITLE_PROMPT_EN) == DEFAULT_TITLE_PROMPT_EN
    assert {a["application"]: a for a in client.get("/api/prompts/assignments").json()}["title"]["source"] == "builtin"


def test_assignment_rules():
    p = _prompt("summary", "Wrong app", SUMMARY)
    assert _assign("title", p["id"]).status_code == 422  # belongs to another application
    assert _assign("summary", 99999).status_code == 422
    assert _assign("nonsense", p["id"]).status_code == 422


def test_dangling_assignment_falls_back_safely():
    from app.database import SessionLocal
    from sqlalchemy import text

    p = _prompt("rag_chat", "Gone", "{lang_instruction} {structure} {context} {question}")
    _assign("rag_chat", p["id"])
    db = SessionLocal()
    db.execute(text("DELETE FROM prompts WHERE id = :i"), {"i": p["id"]})  # bypass the API: stale pointer
    db.commit()
    db.close()
    from app.models.ai_settings import DEFAULT_RAG_CHAT_PROMPT
    assert OllamaService.get_prompt("rag_chat_prompt", DEFAULT_RAG_CHAT_PROMPT) == DEFAULT_RAG_CHAT_PROMPT


def test_feature_flag_off_ignores_assignments_and_blocks_changes():
    p = _prompt("manager_report", "Brief", "Be brief.")
    _assign("manager_report", p["id"])
    assert OllamaService.get_prompt("manager_report_prompt", "d") == "Be brief."
    client.put("/api/admin/features/prompt_management", json={"enabled": False})
    try:
        assert OllamaService.get_prompt("manager_report_prompt", "d") != "Be brief."
        assert _assign("manager_report", None).status_code == 403
    finally:
        client.put("/api/admin/features/prompt_management", json={"enabled": True})
    assert OllamaService.get_prompt("manager_report_prompt", "d") == "Be brief."
