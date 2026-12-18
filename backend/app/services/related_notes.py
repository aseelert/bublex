"""Related-note suggestions: notes whose meaning is close to an open note.

Uses the embeddings that already exist (no new index, no database change): the vectors of the open
note's own chunks query the vector store, the best chunk per other note counts. Never returned:
the note itself, notes already linked to it (any direction, including its parent and stack),
archived notes, sensitive notes, notes of personal accounts (unless it is the same account).
A sensitive open note gets no suggestions at all (its text is never used as a query).
Returns titles and metadata only, never note content.

Search by meaning off (#114: AI off, the ``vector_store`` flag off, or Milvus Lite could not be opened at start): the
vector store is not asked. The suggestions then come from words instead (``mode: "words"``): notes sharing tags with
the open note, notes containing the words of its title and tags (the keyword index), and the same account as a small
boost. An empty list then names the reason (``ai_off``, ``vector_store_off`` or ``vector_store_unavailable``).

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


def _empty(note_id: int, reason: Optional[str], mode: str = "meaning") -> Dict[str, Any]:
    return {"note_id": note_id, "suggestions": [], "reason": reason, "mode": mode}


WORD_TAG_WEIGHT = 0.25  # per shared tag, at most two count
WORD_TEXT_WEIGHT = 0.35  # the best keyword hit; less further down the ranking
WORD_ACCOUNT_WEIGHT = 0.15  # the same account (only together with a shared tag or word)
WORD_CANDIDATES = 40


def _word_scores(db: Session, note: Note, same_account_only: bool) -> Dict[int, float]:
    """Related by words while search by meaning is off: shared tags, the words of the title and tags (keyword index,
    LIKE when it cannot answer) and the same account. Scores 0..1; a note needs a shared tag or word."""
    from sqlalchemy import func

    from app.services.fts_service import fts_search

    scores: Dict[int, float] = {}
    tags = sorted({t.tag_name.strip().lower() for t in note.tags if (t.tag_name or "").strip()})
    if tags:
        rows = (
            db.query(NoteTag.note_id, func.count(NoteTag.tag_name))
            .filter(func.lower(NoteTag.tag_name).in_(tags), NoteTag.note_id != note.id)
            .group_by(NoteTag.note_id)
            .all()
        )
        for nid, count in rows:
            scores[nid] = scores.get(nid, 0.0) + WORD_TAG_WEIGHT * min(int(count), 2)
    query = " ".join([note.title or ""] + tags).strip()
    candidates = None
    if same_account_only:
        candidates = [row[0] for row in db.query(Note.id).filter(Note.account_id == note.account_id, Note.id != note.id)]
    hits = fts_search(db, query, note_ids=candidates, limit=WORD_CANDIDATES) if query else []
    if hits is None:  # no keyword index: the title words in title or content
        words = [w for w in query.lower().split() if len(w) >= 4][:8]
        hits = []
        if words:
            q = db.query(Note.id).filter(Note.id != note.id)
            if same_account_only:
                q = q.filter(Note.account_id == note.account_id)
            q = q.filter(or_(*[Note.title.ilike(f"%{w}%") | Note.content.ilike(f"%{w}%") for w in words]))
            hits = [(row[0], 0.0) for row in q.order_by(Note.updated_at.desc()).limit(WORD_CANDIDATES)]
    ranked = [nid for nid, _ in hits if nid != note.id]
    for position, nid in enumerate(ranked):
        scores[nid] = scores.get(nid, 0.0) + WORD_TEXT_WEIGHT * (1.0 - position / max(len(ranked), 1))
    if scores:
        same = {row[0] for row in db.query(Note.id).filter(Note.id.in_(list(scores)), Note.account_id == note.account_id)}
        for nid in same:
            scores[nid] += WORD_ACCOUNT_WEIGHT
    return {nid: min(round(score, 4), 0.99) for nid, score in scores.items() if score > 0}


def find_related_notes(db: Session, note_id: int, limit: int = DEFAULT_LIMIT, same_account_only: bool = False) -> Dict[str, Any]:
    """Suggestions for ``note_id``: {note_id, suggestions: [{note_id, title, account_id, account_name, meeting_type, score, created_at}], reason}.

    ``reason`` explains an empty list: ``sensitive_note``, ``index_unavailable`` (embeddings not
    ready), ``ai_off`` / ``vector_store_off`` / ``vector_store_unavailable`` (search by meaning is off and no note shares
    tags or words), ``not_indexed`` (this note has no vectors yet) or ``None``. ``mode`` is ``meaning`` or ``words``
    (search by meaning off, #114). Raises LookupError for an unknown note.
    """
    limit = max(1, min(int(limit), MAX_LIMIT))
    note = db.query(Note).filter(Note.id == note_id).first()
    if note is None:
        raise LookupError(note_id)
    if note.is_sensitive:
        return _empty(note_id, "sensitive_note")
    from app.services import vector_store

    store_state = vector_store.state()
    if not store_state["enabled"]:  # AI or search by meaning off (#94, #114): related by tags, account and words
        best = _word_scores(db, note, same_account_only)
        best.pop(note_id, None)
        if not best:
            return _empty(note_id, store_state["reason"], "words")
        return _suggestions(db, note, best, limit, same_account_only, "words")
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
    return _suggestions(db, note, best, limit, same_account_only, "meaning")


def _suggestions(db: Session, note: Note, best: Dict[int, float], limit: int, same_account_only: bool,
                 mode: str) -> Dict[str, Any]:
    """The candidates in ``best`` (note id -> score) without linked, archived, sensitive and other customers' private
    notes, best first, each with what it shares with the open note."""
    note_id = note.id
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
    if not suggestions and mode == "words":
        from app.services import vector_store

        return _empty(note_id, vector_store.reason(), mode)
    return {"note_id": note_id, "suggestions": suggestions, "reason": None, "mode": mode}
