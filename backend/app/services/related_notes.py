"""Related-note suggestions: notes whose meaning is close to an open note.

Uses the embeddings that already exist (no new index, no database change): the vectors of the open
note's own chunks query the vector store, the best chunk per other note counts. Never returned:
the note itself, notes already linked to it (any direction, including its parent and stack),
archived notes, sensitive notes, notes of personal accounts (unless it is the same account).
A sensitive open note gets no suggestions at all (its text is never used as a query).
Returns titles and metadata only, never note content.

Each suggestion also says what it shares with the open note (``shared``): product names from
Settings → Products that both notes mention, people assigned to both, and common tags. These are
names, never text from the notes; sensitive notes are never suggested, so nothing of theirs is used.
"""
import logging
import re
from typing import Any, Dict, List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.config import score_thresholds
from app.models.account import Account
from app.models.note import Note, NoteAssignment, NoteTag
from app.models.person import Person
from app.models.product_highlight import ProductHighlight
from app.models.note_link import NoteLink
from app.services.embedding_queue import configured_embedding_model
from app.services.milvus_service import MilvusService
from app.services.vector_state import vector_search_paused

logger = logging.getLogger(__name__)

DEFAULT_LIMIT = 5
MAX_LIMIT = 10
MAX_QUERY_CHUNKS = 3


MAX_SHARED = 4


def _shared_facts(db: Session, note: Note, others: List[Note]) -> Dict[int, List[Dict[str, str]]]:
    """What each of ``others`` has in common with ``note``: products, people, tags (names only)."""
    ids = [note.id] + [o.id for o in others]
    patterns = [(p.product_name, re.compile(rf"\b{re.escape(p.product_name)}\b", re.IGNORECASE))
                for p in db.query(ProductHighlight).all() if (p.product_name or "").strip()]
    tags: Dict[int, set] = {}
    for t in db.query(NoteTag).filter(NoteTag.note_id.in_(ids)):
        if (t.tag_name or "").strip():
            tags.setdefault(t.note_id, set()).add(t.tag_name.strip())
    people: Dict[int, set] = {}
    for nid, name in db.query(NoteAssignment.note_id, Person.name).join(Person, Person.id == NoteAssignment.person_id).filter(NoteAssignment.note_id.in_(ids)):
        people.setdefault(nid, set()).add(name)

    def norm(v: str) -> str:  # "nimbus-data-platform" (a tag) is the product "Nimbus Data Platform"
        return re.sub(r"[\s_-]+", " ", v).strip().lower()

    def products(n: Note) -> List[str]:
        text = f"{n.title or ''}\n{n.content or ''}"
        tag_names = {norm(t) for t in tags.get(n.id, set())}
        return [name for name, rx in patterns if rx.search(text) or norm(name) in tag_names]

    mine_products = set(products(note))
    out: Dict[int, List[Dict[str, str]]] = {}
    for o in others:
        facts = [{"kind": "product", "label": p} for p in products(o) if p in mine_products]
        facts += [{"kind": "person", "label": p} for p in sorted(people.get(o.id, set()) & people.get(note.id, set()))]
        product_names = {norm(f["label"]) for f in facts}
        facts += [{"kind": "tag", "label": t} for t in sorted(tags.get(o.id, set()) & tags.get(note.id, set())) if norm(t) not in product_names]
        out[o.id] = facts[:MAX_SHARED]
    return out


def _empty(note_id: int, reason: Optional[str]) -> Dict[str, Any]:
    return {"note_id": note_id, "suggestions": [], "reason": reason}


def find_related_notes(db: Session, note_id: int, limit: int = DEFAULT_LIMIT, same_account_only: bool = False) -> Dict[str, Any]:
    """Suggestions for ``note_id``: {note_id, suggestions: [{note_id, title, account_id, account_name, meeting_type, score, created_at}], reason}.

    ``reason`` explains an empty list: ``sensitive_note``, ``index_unavailable`` (embeddings not
    ready), ``ai_off`` (AI is switched off), ``not_indexed`` (this note has no vectors yet) or ``None``. Raises LookupError for an unknown note.
    """
    limit = max(1, min(int(limit), MAX_LIMIT))
    note = db.query(Note).filter(Note.id == note_id).first()
    if note is None:
        raise LookupError(note_id)
    if note.is_sensitive:
        return _empty(note_id, "sensitive_note")
    if vector_search_paused(db):
        return _empty(note_id, "index_unavailable")
    from app.services.ai_switch import ai_enabled

    if not ai_enabled():  # AI switched off (#94): the index is paused, nothing is compared
        return _empty(note_id, "ai_off")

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
    suggestions = suggestions[:limit]
    by_id = {other.id: other for other, _ in rows}
    shared = _shared_facts(db, note, [by_id[s["note_id"]] for s in suggestions])
    for s in suggestions:
        s["shared"] = shared.get(s["note_id"], [])
    return {"note_id": note_id, "suggestions": suggestions, "reason": None}
