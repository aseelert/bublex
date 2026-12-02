"""
Related-note context for AI prompts
===================================

Turns a note's links (and parent note) into a short, labelled block for the LLM:
for each related note the relationship from *this* note's point of view, the date,
a few lines of what it is about and its still-open activities with status and due
date. With that, the summary and the activity suggestion can say things like
"blocked by <note> because of A, B, C; therefore the activity is due on <date>".

Direction of a link (see ``NoteLink``): the source note *is blocked by* / *is followed
by* / *references* the target note. The wording below is always from the viewpoint of
the note being summarised, so the model never has to guess a direction.

Sensitive related notes contribute title and relationship only, never their text.
"""
import re
from typing import Any, Dict, List, Optional

MAX_RELATED_NOTES = 5
EXCERPT_CHARS = 350

_IMAGE_RE = re.compile(r"data:image/[^;]+;base64,[A-Za-z0-9+/=]{100,}")
_MD_NOISE_RE = re.compile(r"(!?\[[^\]]*\]\([^)]*\))|[#>*_`|]+")

# link_type -> (phrase when this note is the link SOURCE, phrase when it is the TARGET)
_PHRASES = {
    "blocks": ("is BLOCKED BY", "BLOCKS"),
    "follows": ("is FOLLOWED BY", "FOLLOWS (continues)"),
    "references": ("references", "is referenced by"),
    "duplicate": ("is a duplicate of", "is a duplicate of"),
    "related": ("is related to", "is related to"),
}


def _clean_excerpt(content: Optional[str], limit: int = EXCERPT_CHARS) -> str:
    text = _IMAGE_RE.sub(" ", content or "")
    text = _MD_NOISE_RE.sub(" ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0] + " ..."


def _linked_activities(other) -> List[str]:
    items = []
    for assignment in (getattr(other, "action_item_assignments", None) or []):
        activity = getattr(assignment, "action_item", None)
        if activity is None or getattr(activity, "is_archived", False):
            continue
        status = getattr(activity.status, "value", activity.status)
        if status in ("completed", "cancelled"):
            continue
        due = f", due {activity.due_date}" if getattr(activity, "due_date", None) else ""
        items.append(f'"{activity.title}" ({status}{due})')
    return items[:3]


def _entry(note, other, phrase: str) -> Dict[str, Any]:
    sensitive = bool(getattr(other, "is_sensitive", False))
    return {
        "id": other.id,
        "title": other.title,
        "date": getattr(other, "due_date", None),
        "relation": f'this note {phrase} "{other.title}"',
        "excerpt": "" if sensitive else _clean_excerpt(other.content),
        "sensitive": sensitive,
        "activities": [] if sensitive else _linked_activities(other),
    }


def collect_related_notes(note, limit: int = MAX_RELATED_NOTES) -> List[Dict[str, Any]]:
    """Related notes of ``note`` (links in both directions, then the parent), newest first."""
    entries: List[Dict[str, Any]] = []
    seen = set()

    def add(other, phrase):
        if other is None or getattr(other, "title", None) is None or other.id in seen or other.id == note.id:
            return
        seen.add(other.id)
        entries.append(_entry(note, other, phrase))

    for link in (getattr(note, "outgoing_links", None) or []):
        source_phrase, _ = _PHRASES.get(link.link_type, _PHRASES["related"])
        add(getattr(link, "target_note", None), source_phrase)
    for link in (getattr(note, "incoming_links", None) or []):
        _, target_phrase = _PHRASES.get(link.link_type, _PHRASES["related"])
        add(getattr(link, "source_note", None), target_phrase)
    add(getattr(note, "parent_note", None), "was created from (parent note)")

    entries.sort(key=lambda e: str(e["date"] or ""), reverse=True)
    return entries[:limit]


def format_related_notes_block(note, limit: int = MAX_RELATED_NOTES) -> str:
    """Prompt block describing the related notes; empty string if there are none."""
    entries = collect_related_notes(note, limit)
    if not entries:
        return ""
    lines = [
        "RELATED NOTES (relationship is from THIS note's point of view; use it exactly, never reverse it). "
        "Each entry has a short excerpt of the related note and its open activities:"
    ]
    for e in entries:
        date = f" [{e['date']}]" if e["date"] else ""
        lines.append(f"- {e['relation']}{date}")
        if e["sensitive"]:
            lines.append("    (sensitive note: content not available)")
            continue
        if e["excerpt"]:
            lines.append(f"    About: {e['excerpt']}")
        if e["activities"]:
            lines.append(f"    Open activities there: {'; '.join(e['activities'])}")
    return "\n".join(lines)
