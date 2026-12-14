"""Related-note suggestions: notes whose meaning is close to an open note.

Uses the embeddings that already exist (no new index, no database change): the vectors of the open
note's own chunks query the vector store, the best chunk per other note counts. Never returned:
the note itself, notes already linked to it (any direction, including its parent and stack),
archived notes, sensitive notes, notes of personal accounts (unless it is the same account).
A sensitive open note gets no suggestions at all (its text is never used as a query).
Returns titles and metadata only, never note content.
"""
import logging
from typing import Any, Dict, List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.config import score_thresholds
from app.models.account import Account
from app.models.note import Note
from app.models.note_link import NoteLink
from app.services.embedding_queue import configured_embedding_model
from app.services.milvus_service import MilvusService
from app.services.vector_state import vector_search_paused

logger = logging.getLogger(__name__)

DEFAULT_LIMIT = 5
MAX_LIMIT = 10
MAX_QUERY_CHUNKS = 3


def _empty(note_id: int, reason: Optional[str]) -> Dict[str, Any]:
    return {"note_id": note_id, "suggestions": [], "reason": reason}


def find_related_notes(db: Session, note_id: int, limit: int = DEFAULT_LIMIT, same_account_only: bool = False) -> Dict[str, Any]:
    """Suggestions for ``note_id``: {note_id, suggestions: [{note_id, title, account_id, account_name, meeting_type, score, created_at}], reason}.

    ``reason`` explains an empty list: ``sensitive_note``, ``index_unavailable`` (embeddings not
    ready), ``not_indexed`` (this note has no vectors yet) or ``None``. Raises LookupError for an unknown note.
    """
    limit = max(1, min(int(limit), MAX_LIMIT))
    note = db.query(Note).filter(Note.id == note_id).first()
    if note is None:
        raise LookupError(note_id)
    if note.is_sensitive:
        return _empty(note_id, "sensitive_note")
    if vector_search_paused(db):
        return _empty(note_id, "index_unavailable")

    try:
        store = MilvusService()
        chunks = [c for c in store.get_chunks_for_note(note_id, output_fields=["chunk_index", "embedding"]) if c.get("embedding") is not None]
        if not chunks:
            return _empty(note_id, "not_indexed")
        thresholds = score_thresholds(configured_embedding_model())
        best: Dict[int, float] = {}
        for chunk in chunks[:MAX_QUERY_CHUNKS]:
            hits = store.search(
                list(chunk["embedding"]),
                account_id=note.account_id if same_account_only else None,
                limit=limit * 6 + 10,
                output_fields=["note_id"],
                is_archived=False,
            )
            for hit in hits:
                nid, score = hit.get("note_id"), float(hit.get("score", 0.0))
                if nid is not None and score > best.get(nid, 0.0):
                    best[nid] = score
    except Exception as exc:  # noqa: BLE001 - any embedding/Milvus failure just means no suggestions
        logger.warning("Related notes: vector store unavailable (%s)", exc)
        return _empty(note_id, "index_unavailable")

    best.pop(note_id, None)
    best = {nid: s for nid, s in best.items() if s >= thresholds["min"]}
    if not best:
        return _empty(note_id, None)

    linked = {
        nid
        for row in db.query(NoteLink.source_note_id, NoteLink.target_note_id)
        .filter(or_(NoteLink.source_note_id == note_id, NoteLink.target_note_id == note_id))
        for nid in row
    }
    excluded = linked | {note_id}
    if note.parent_note_id:
        excluded.add(note.parent_note_id)
    rows = (
        db.query(Note, Account)
        .join(Account, Account.id == Note.account_id)
        .filter(Note.id.in_(list(best)), Note.is_archived.is_(False), Note.is_sensitive.is_(False))
        .all()
    )
    suggestions: List[Dict[str, Any]] = []
    for other, account in rows:
        if other.id in excluded or other.parent_note_id == note_id:
            continue
        if same_account_only and other.account_id != note.account_id:
            continue  # the vector filter already does this; checked again so no other customer can slip in
        if other.account_id != note.account_id and (account.is_personal or account.archived_at is not None):
            continue
        suggestions.append({
            "note_id": other.id,
            "title": other.title,
            "account_id": other.account_id,
            "account_name": account.name,
            "meeting_type": other.meeting_type,
            "score": round(best[other.id], 4),
            "created_at": other.created_at.isoformat() if other.created_at else None,
        })
    suggestions.sort(key=lambda s: s["score"], reverse=True)
    return {"note_id": note_id, "suggestions": suggestions[:limit], "reason": None}
