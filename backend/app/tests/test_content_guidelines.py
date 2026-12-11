"""Formatting guidelines for notes and activities written through MCP (services/content_guidelines.py)."""
import json
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_content_guidelines.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.content_guidelines import ACTIVITY, NOTE, check_title, guide_text, normalize_markdown  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


def _call(name, arguments=None):
    # All test modules share one SQLite file; on slow CI runners a background worker left over from an earlier module
    # (embeddings, goal checks) can hold the write lock past the 5 s busy timeout. Such a "database is locked" is
    # retried here (the tool then answers "failed on the server"); any other error fails the test as before.
    for attempt in range(3):
        response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
        assert response.status_code == 200, response.text
        payload = response.json()
        assert "error" not in payload, payload
        result = payload["result"]
        locked = result.get("isError") and "failed on the server" in json.dumps(result.get("content", ""))
        if not locked or attempt == 2:
            break
    assert "structuredContent" in result, result
    return result["structuredContent"]


def _account():
    return _call("bublex_create_account", {"name": "Guideline Test AG"})["account"]["id"]


def test_duplicate_title_heading_removed_and_h1_demoted():
    result = normalize_markdown("# Workshop\n\n# Goal\nText\n\n## Decisions\n- a", NOTE, "Workshop")
    assert result.text.startswith("## Goal")
    assert "\n### Decisions" in result.text
    assert "# Workshop" not in result.text


def test_bullets_tasks_numbers_and_spacing():
    result = normalize_markdown("##Goal\n* one\n• two\n1) three\n- []  todo\n\n\n\nEnd   ", NOTE)
    assert result.text == "## Goal\n\n- one\n- two\n1. three\n- [ ] todo\n\nEnd"


def test_table_gets_blank_lines_and_missing_header_is_a_warning():
    ok = normalize_markdown("Intro\n| a | b |\n|---|---|\n| 1 | 2 |\nAfter", NOTE)
    assert ok.text == "Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nAfter"
    assert not any("table" in w for w in ok.warnings)
    bad = normalize_markdown("| a | b |\n| 1 | 2 |", NOTE)
    assert any("header separator" in w for w in bad.warnings)


def test_html_converted_and_unknown_html_reported():
    result = normalize_markdown("<b>Key</b> point<br>next <a href=\"https://x.io\">site</a> <div>x</div>", NOTE)
    assert "**Key** point\nnext [site](https://x.io)" in result.text
    assert any("HTML" in w for w in result.warnings)


def test_dates_are_never_rewritten_only_advised():
    text = "Met on 03.11.2026, call `2026-01-02`, see 01/02/2026 at 3pm"
    result = normalize_markdown(text, NOTE)
    assert "03.11.2026" in result.text and "2026-11-03" not in result.text
    warnings = " ".join(result.warnings)
    assert "ambiguous" in warnings and "24-hour" in warnings
    mixed = normalize_markdown("Start 27.11.2026, end 2026-12-01", NOTE)
    assert mixed.text == "Start 27.11.2026, end 2026-12-01"
    assert any("mixed" in w for w in mixed.warnings)
    assert not any("mixed" in w for w in normalize_markdown("Start 27.11.2026, end 01.12.2026", NOTE).warnings)


def test_code_fences_are_left_alone():
    text = "```\n# not a heading\n* raw   \n```"
    assert normalize_markdown(text, NOTE).text == text


def test_title_checks():
    assert check_title("**Sizing call.**", NOTE).text == "Sizing call"
    assert any("starts with a date" in w for w in check_title("2026-11-01 Sizing", NOTE).warnings)
    assert any("characters" in w for w in check_title("x" * 120, NOTE).warnings)


def test_activity_advice():
    result = normalize_markdown("## Heading\n" + "word " * 200, ACTIVITY)
    assert any("headings" in w for w in result.warnings)
    assert any("short" in w for w in result.warnings)


def test_guide_text_kinds():
    assert "NOTES" in guide_text("note") and "ACTIVITIES" not in guide_text("note")
    assert "ACTIVITIES" in guide_text("activity")
    assert "NOTES" in guide_text() and "ACTIVITIES" in guide_text() and "WRITING PLAYBOOK" in guide_text()
    playbook = guide_text("writing")
    assert "Table:" in playbook and "## Summary" in playbook and "## Update DD.MM.YYYY" in playbook and "Next steps" in playbook


def test_briefing_layout_is_in_the_playbook_and_the_tool_hint():
    from app.services.content_guidelines import HINT_NOTE
    playbook = guide_text("writing")
    assert "briefing" in playbook and "'> ' quote" in playbook and "two or three columns" in playbook
    assert "status quote" in guide_text("note") and "bublex_get_formatting_guide" in HINT_NOTE


def test_assistant_prompt_always_has_writing_rules(monkeypatch):
    from app.services import agent_providers, agent_service

    monkeypatch.setattr(agent_providers, "get_system_prompt", lambda: "My own short prompt.")
    prompt = agent_service.system_prompt()
    assert prompt.startswith("My own short prompt.") and "WRITING PLAYBOOK" in prompt
    monkeypatch.setattr(agent_providers, "get_system_prompt", lambda: None)
    assert "WRITING PLAYBOOK" in agent_service.system_prompt()


def test_mcp_create_note_applies_guideline_and_returns_notes():
    account_id = _account()
    created = _call("bublex_create_note", {
        "account_id": account_id, "title": "Kickoff.", "content": "# Kickoff\n\n# Goal\n* Align on 03.11.2026\n<br>Done",
    })
    assert created["note"]["title"] == "Kickoff"
    content = created["note"]["content"]
    assert content.startswith("## Goal") and "- Align on 03.11.2026" in content and "<br>" not in content
    assert created["formatting_notes"]
    assert all(isinstance(n, str) for n in created["formatting_notes"])


def test_mcp_clean_note_has_no_formatting_notes():
    created = _call("bublex_create_note", {"account_id": _account(), "title": "Clean", "content": "## Goal\n\n- one\n- two"})
    assert "formatting_notes" not in created


def test_mcp_update_note_and_activity():
    account_id = _account()
    note = _call("bublex_create_note", {"account_id": account_id, "title": "Plain note", "content": "x"})["note"]
    updated = _call("bublex_update_note", {"note_id": note["id"], "content": "# Plain note\n* point"})
    assert updated["note"]["content"] == "- point"
    assert any("title" in n for n in updated["formatting_notes"])
    item = _call("bublex_create_action_item", {"account_id": account_id, "title": "Send proposal.", "description": "* Collect numbers\n* Draft"})
    assert item["action_item"]["title"] == "Send proposal"
    assert item["action_item"]["description"] == "- Collect numbers\n- Draft"
    again = _call("bublex_update_action_item", {"action_item_id": item["action_item"]["id"], "description": "## Steps\ntext"})
    assert any("headings" in n for n in again["formatting_notes"])


def test_sensitive_note_content_still_hidden_in_reads():
    account_id = _account()
    note = _call("bublex_create_note", {"account_id": account_id, "title": "Secret plan", "content": "TOP SECRET TEXT", "is_sensitive": True})["note"]
    listed = _call("bublex_list_notes", {"account_id": account_id})
    assert "TOP SECRET TEXT" not in str(listed)
    assert "TOP SECRET TEXT" not in str(_call("bublex_search_notes", {"query": "TOP SECRET TEXT"})["items"])
    created = _call("bublex_create_note", {"account_id": account_id, "title": "Secret 2", "content": "# Secret 2\n* HIDDEN WORDS", "is_sensitive": True})
    assert "HIDDEN WORDS" not in str(created.get("formatting_notes", []))


def test_formatting_guide_tool():
    assert "NOTES" in _call("bublex_get_formatting_guide")["guide"]
    assert "ACTIVITIES" in _call("bublex_get_formatting_guide", {"kind": "activity"})["guide"]
    assert "WRITING PLAYBOOK" in _call("bublex_get_formatting_guide", {"kind": "writing"})["guide"]
    names = {t["name"]: t for t in mcp_api.TOOLS}
    assert "bublex_get_formatting_guide" in names
    assert "formatting_notes" in names["bublex_create_note"]["description"]
    assert "bublex_get_formatting_guide" in names["bublex_create_action_item"]["description"]


def test_insert_update_puts_the_newest_update_on_top():
    from datetime import date
    from app.services.content_guidelines import insert_update
    first = insert_update("## Summary\n\nPilot agreed.", "Customer confirmed SSO.", date(2026, 12, 1), "Call with Priya")
    assert first.startswith("## Update 01.12.2026\n*Call with Priya*\n\nCustomer confirmed SSO.\n\n## Summary")
    second = insert_update(first, "Pricing sent.", date(2026, 12, 3))
    assert second.index("## Update 03.12.2026") < second.index("## Update 01.12.2026") < second.index("## Summary")
    assert insert_update("x", "## Update 05.12.2026\nkept heading", date(2026, 12, 9)).startswith("## Update 05.12.2026\nkept heading")
    assert insert_update("x", "   ") == "x"


def test_mcp_update_note_add_update_goes_on_top():
    note = _call("bublex_create_note", {"account_id": _account(), "title": "Status", "content": "## Summary\n\n- Pilot agreed"})["note"]
    updated = _call("bublex_update_note", {"note_id": note["id"], "add_update": "Customer confirmed SSO", "update_source": "Call with Priya", "update_date": "2026-12-01"})
    content = updated["note"]["content"]
    assert content.startswith("## Update 01.12.2026")
    assert content.index("Customer confirmed SSO") < content.index("## Summary")
    again = _call("bublex_update_note", {"note_id": note["id"], "add_update": "Pricing sent", "update_date": "2026-12-03"})["note"]["content"]
    assert again.index("## Update 03.12.2026") < again.index("## Update 01.12.2026")


def test_history_tables_are_asked_newest_first():
    from app.services.content_guidelines import HINT_NOTE
    assert "newest first" in guide_text("note") and "timeline" in guide_text("note")
    guide = guide_text("writing")
    assert "sorted newest first" in guide and "oldest at the bottom" in guide


def test_note_references_become_links():
    text = "Siehe Note 130 und Notiz #37.\n\nSchon verlinkt: [Note 5](/notes/5), `Note 9`, https://x.de/Note 7"
    out = normalize_markdown(text, NOTE, "T")
    assert "[Note 130](/notes/130)" in out.text and "[Notiz 37](/notes/37)" in out.text
    assert "[Note 5](/notes/5)" in out.text and "[[Note 5]" not in out.text
    assert "`Note 9`" in out.text and "[Note 9]" not in out.text
    assert "note references turned into links" in out.fixed
