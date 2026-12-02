"""
AI activity suggestion
======================

Builds a *draft* activity (action item) from a note. Nothing is saved: the
frontend opens the draft in the activity editor so the user can review and edit
every field first.

Inference:
    - account:  the note's account
    - people:   persons and customer contacts already assigned to the note
    - title / description / due date: suggested by the chat model from the note
      content. When the model is unavailable or returns something unusable, a
      plain draft ("Follow up: <note title>") is returned instead, so the
      workflow still works without AI. Past or malformed due dates are dropped.
"""
import json
import logging
import re
from datetime import date, datetime
from typing import Any, Dict, Optional

from app.services import text_generation
from app.services.text_generation import complete

logger = logging.getLogger(__name__)

SUGGEST_ACTIVITY_PROMPT = """You turn a note into ONE concrete follow-up activity (a to-do) for the note's owner.
Write in the SAME LANGUAGE as the note. Today is {today}.

Reply with ONLY a JSON object, no markdown, with exactly these keys:
- "title": short imperative title, max 80 characters
- "description": 1-3 sentences with what to do and why, based only on the note. If RELATED NOTES are given and one of them explains the activity (for example this note is BLOCKED BY another note), say so in the description with the short reason from that note, e.g. "Blocked by <note title> because of A, B, C."
- "due_date": a due date as YYYY-MM-DD if the note names or clearly implies one, otherwise null. If a related note's open activity has a due date that this activity depends on, do not choose a date before it.

Note title: {title}
Note date: {note_date}
Note content:
{content}
{related}"""

MAX_CONTENT_CHARS = 3000
RELATED_NOTES_CHARS = 1800
MAX_TITLE_CHARS = 120


def _parse_json_object(text: str) -> Optional[Dict[str, Any]]:
    """Extract the first JSON object from a model reply (tolerates code fences / chatter)."""
    if not text:
        return None
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except (ValueError, TypeError):
        return None
    return data if isinstance(data, dict) else None


def _valid_future_date(value: Any, today: date) -> Optional[date]:
    if isinstance(value, date) and not isinstance(value, datetime):
        parsed: Optional[date] = value
    elif isinstance(value, str):
        try:
            parsed = datetime.strptime(value.strip()[:10], "%Y-%m-%d").date()
        except ValueError:
            return None
    else:
        return None
    return parsed if parsed and parsed >= today else None


def _fallback_draft(note) -> Dict[str, Optional[str]]:
    excerpt = (note.content or "").strip()
    return {
        "title": f"Follow up: {note.title}"[:MAX_TITLE_CHARS],
        "description": excerpt[:500] or None,
        "due_date": None,
    }


def _related_block(note) -> str:
    """Related-note context for the prompt; never lets a lookup problem break the suggestion."""
    try:
        from app.services.related_notes_context import format_related_notes_block

        block = format_related_notes_block(note)
        return f"\n{block[:RELATED_NOTES_CHARS]}\n" if block else ""
    except Exception as exc:
        logger.warning("Related-note context skipped: %s", exc)
        return ""


def suggest_activity_from_note(note, ollama, today: Optional[date] = None) -> Dict[str, Any]:
    """Return a draft activity for ``note``. ``ollama`` needs ``chat(prompt, context=None)`` and ``model``."""
    today = today or date.today()
    draft = _fallback_draft(note)
    ai_generated = False
    model_used = None

    try:
        prompt = SUGGEST_ACTIVITY_PROMPT.format(
            today=today.isoformat(),
            title=note.title,
            note_date=note.due_date.isoformat() if note.due_date else "unknown",
            content=(note.content or "")[:MAX_CONTENT_CHARS] or "(empty)",
            related=_related_block(note),
        )
        data = _parse_json_object(complete(prompt, feature="activity_draft"))
        title = str(data.get("title") or "").strip().strip('"') if data else ""
        if title:
            draft["title"] = title[:MAX_TITLE_CHARS]
            description = str(data.get("description") or "").strip()
            draft["description"] = description or draft["description"]
            suggested = _valid_future_date(data.get("due_date"), today)
            draft["due_date"] = suggested.isoformat() if suggested else None
            ai_generated = True
            model_used = text_generation.model_used("activity_draft", getattr(ollama, "model", None))
    except Exception as exc:  # model down / timeout / bad reply → plain draft
        logger.warning("Activity suggestion fell back to a plain draft: %s", exc)

    if draft["due_date"] is None:
        note_due = _valid_future_date(note.due_date, today)
        draft["due_date"] = note_due.isoformat() if note_due else None

    return {
        **draft,
        "account_id": note.account_id,
        "note_ids": [note.id],
        "assigned_person_ids": [a.person_id for a in note.assignments],
        "customer_ids": [c.id for c in note.assigned_customers],
        "ai_generated": ai_generated,
        "llm_model_used": model_used,
    }
