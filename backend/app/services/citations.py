"""Source citations for AI chat answers (BL-021).

The chat answer used to end with a plain list of note titles. This turns the retrieved search
results into structured citations (note id, title, account, date) so the UI can open the source
note. Rules:

- one citation per note, in relevance order (first retrieved first), at most ``MAX_CITATIONS``;
- titles and accounts come from the database, not from the vector index, so a renamed note shows
  its current title and a note deleted since indexing is dropped instead of linking to nothing;
- sensitive notes are cited by title only: ``is_sensitive`` is set and no ``snippet`` is sent.
"""
from __future__ import annotations

from typing import Any, Dict, Iterable, List

from sqlalchemy.orm import Session, joinedload

from app.models.note import Note as NoteModel
from app.services.note_redaction import visible_text

MAX_CITATIONS = 8
SNIPPET_LENGTH = 180


def _snippet(text: Any) -> str:
    collapsed = " ".join(str(text or "").split())
    return collapsed if len(collapsed) <= SNIPPET_LENGTH else collapsed[: SNIPPET_LENGTH - 1].rstrip() + "…"


def build_citations(db: Session, results: Iterable[Dict[str, Any]], limit: int = MAX_CITATIONS) -> List[Dict[str, Any]]:
    """Structured citations for retrieved search ``results`` (dicts with ``note_id`` and ``chunk_text``)."""
    order: List[int] = []
    chunks: Dict[int, Any] = {}
    for result in results:
        try:
            note_id = int(result.get("note_id"))
        except (TypeError, ValueError):
            continue
        if note_id not in chunks:
            order.append(note_id)
            chunks[note_id] = result.get("chunk_text")
    if not order:
        return []
    notes = {
        n.id: n
        for n in db.query(NoteModel).options(joinedload(NoteModel.account)).filter(NoteModel.id.in_(order)).all()
    }
    citations: List[Dict[str, Any]] = []
    for note_id in order:
        note = notes.get(note_id)
        if note is None:
            continue
        sensitive = bool(note.is_sensitive)
        citations.append(
            {
                "note_id": note.id,
                "title": note.title or "Untitled",
                "account_id": note.account_id,
                "account_name": note.account.name if note.account else None,
                "date": note.created_at.date().isoformat() if note.created_at else None,
                "is_sensitive": sensitive,
                "snippet": visible_text(note, _snippet(chunks[note_id]) or None),
            }
        )
        if len(citations) >= limit:
            break
    return citations
