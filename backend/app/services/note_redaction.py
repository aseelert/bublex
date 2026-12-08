"""The one place that decides what a sensitive note may show.

Rule: a sensitive note (``note.is_sensitive``) shows its title and metadata only. Its text (content,
previews, snippets, matched words) and its location address are withheld on every read surface that is not
the owner's own note editor: search, MCP tools, reports, exports, briefs, notification texts.

Use these helpers instead of writing ``if note.is_sensitive`` by hand, so a new surface cannot forget the
rule. ``app/tests/test_sensitive_leaks.py`` calls every read endpoint and MCP tool with a marker in a
sensitive note and fails when the marker comes back.

Not in scope here: embeddings and AI context (they have their own rule in the query service).
"""
from typing import Any, Dict, Iterable, Optional

# Dict keys that carry note text or a text excerpt.
TEXT_KEYS = ("content", "content_preview", "content_full", "preview", "snippet", "excerpt")
# Dict keys that carry the place of a meeting.
LOCATION_KEYS = ("location_address",)


def is_sensitive(note: Any) -> bool:
    """True for a sensitive note (ORM row, dict or a bare flag)."""
    if isinstance(note, dict):
        return bool(note.get("is_sensitive"))
    if isinstance(note, bool):
        return note
    return bool(getattr(note, "is_sensitive", False))


def visible_content(note: Any) -> Optional[str]:
    """The note text, or ``None`` for a sensitive note."""
    return None if is_sensitive(note) else getattr(note, "content", None)


def visible_text(note: Any, text: Optional[str]) -> Optional[str]:
    """``text`` (a preview, snippet or chunk taken from the note) unless the note is sensitive."""
    return None if is_sensitive(note) else text


def visible_location_address(note: Any) -> Optional[str]:
    return None if is_sensitive(note) else getattr(note, "location_address", None)


def redact_note_fields(row: Dict[str, Any], note: Any = None, *, empty: Any = None, extra: Iterable[str] = ()) -> Dict[str, Any]:
    """Withhold text and location in an output dict when the note is sensitive; returns the same dict.

    ``note`` is the ORM row (or flag); without it the dict's own ``is_sensitive`` decides. Keys that are not
    in the dict are not added. ``empty`` is the replacement (``None``, or ``""`` where the client expects text).
    """
    if not is_sensitive(row if note is None else note):
        return row
    for key in (*TEXT_KEYS, *LOCATION_KEYS, *extra):
        if key in row:
            row[key] = empty
    if "matched_terms" in row:
        row["matched_terms"] = []
    return row
