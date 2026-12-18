"""Duplicate detection for notes, people, customer contacts and opportunities (BL-019).

Only *looks*: nothing is merged, blocked or deleted. The UI shows a warning with an
"open existing" option before something is created; MCP clients call
``bublex_check_duplicates`` (the create tools already return an existing record).

- people / customers: normalised name (case, accents, German umlaut spelling, punctuation and
  word order are ignored: "Stone, Bob" == "bob stone"); customers also by e-mail address.
- opportunities: same normalised link (scheme, ``www``, query string, fragment and trailing
  slash are ignored), same Salesforce id, or the same title on the same account.
- notes: exact same title or same text on the account, plus nearest neighbours through the
  existing embeddings (Milvus). The vector part needs Ollama; when it is unavailable the
  result says ``semantic: false`` and still contains the exact matches. While search by meaning is off (#114) nothing is
  embedded: the result has ``semantic: false`` and ``semantic_off`` names the reason (``ai_off``, ``vector_store_off``
  or ``vector_store_unavailable``).
"""
from __future__ import annotations

import logging
import re
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urlsplit

from sqlalchemy.orm import Session

from app.models.account import extract_sf_id
from app.models.customer import Customer as CustomerModel
from app.models.note import Note as NoteModel
from app.models.opportunity import Opportunity as OpportunityModel
from app.models.person import Person as PersonModel
from app.services.metadata_suggestions import fold

logger = logging.getLogger(__name__)

KINDS = ("note", "person", "customer", "opportunity")
# Cosine similarity of the note text with an indexed chunk. Tuned for "this is the same note
# written twice"; callers may pass another value.
NOTE_SIMILARITY_THRESHOLD = 0.92
MAX_MATCHES = 5
EMBED_TEXT_LIMIT = 2000

# (text) -> list of (note_id, score); injected in tests, defaults to Ollama + Milvus.
SimilarNotes = Callable[[str, int, int], List[Dict[str, Any]]]


def normalize_name(name: Optional[str]) -> str:
    """Order- and punctuation-insensitive name key."""
    words = re.findall(r"[a-z0-9]+", fold(name or ""))
    return " ".join(sorted(words))


def normalize_link(link: Optional[str]) -> str:
    """Host + path of a URL without scheme, ``www``, query, fragment and trailing slash."""
    raw = (link or "").strip()
    if not raw:
        return ""
    parts = urlsplit(raw if "://" in raw else f"//{raw}")
    host = (parts.netloc or "").lower().removeprefix("www.")
    return f"{host}{parts.path.rstrip('/')}".lower()


def _text_key(text: Optional[str]) -> str:
    return " ".join(fold(text or "").split())


def find_duplicate_people(db: Session, name: str, exclude_id: Optional[int] = None) -> List[Dict[str, Any]]:
    key = normalize_name(name)
    if not key:
        return []
    return [
        {"id": p.id, "name": p.name, "reason": "same name"}
        for p in db.query(PersonModel).order_by(PersonModel.name).all()
        if p.id != exclude_id and normalize_name(p.name) == key
    ]


def find_duplicate_customers(
    db: Session, name: Optional[str], email: Optional[str] = None, exclude_id: Optional[int] = None
) -> List[Dict[str, Any]]:
    key = normalize_name(name)
    wanted_email = (email or "").strip().lower()
    found: List[Dict[str, Any]] = []
    for c in db.query(CustomerModel).order_by(CustomerModel.name).all():
        if c.id == exclude_id:
            continue
        same_email = bool(wanted_email) and (c.email or "").strip().lower() == wanted_email
        same_name = bool(key) and normalize_name(c.name) == key
        if same_email or same_name:
            found.append({"id": c.id, "name": c.name, "email": c.email, "reason": "same email" if same_email else "same name"})
    return found


def find_duplicate_opportunities(
    db: Session,
    *,
    link: Optional[str] = None,
    title: Optional[str] = None,
    account_id: Optional[int] = None,
    exclude_id: Optional[int] = None,
) -> List[Dict[str, Any]]:
    wanted_link = normalize_link(link)
    wanted_sf = extract_sf_id(link)
    wanted_title = _text_key(title)
    found: List[Dict[str, Any]] = []
    for o in db.query(OpportunityModel).order_by(OpportunityModel.id).all():
        if o.id == exclude_id:
            continue
        reason = None
        if wanted_sf and o.sf_id == wanted_sf:
            reason = "same Salesforce opportunity"
        elif wanted_link and normalize_link(o.link) == wanted_link:
            reason = "same link"
        elif wanted_title and account_id is not None and o.account_id == account_id and _text_key(o.title) == wanted_title:
            reason = "same title on this account"
        if reason:
            found.append(
                {
                    "id": o.id,
                    "title": o.title,
                    "link": o.link,
                    "account_id": o.account_id,
                    "account_name": o.account.name if o.account else None,
                    "reason": reason,
                }
            )
    return found


def _default_similar_notes(text: str, account_id: int, limit: int) -> List[Dict[str, Any]]:
    from app.services.embedding_service import EmbeddingService
    from app.services.milvus_service import MilvusService

    vector = EmbeddingService().generate_embedding(text)
    return MilvusService().search(vector, account_id=account_id, limit=limit)


def find_duplicate_notes(
    db: Session,
    *,
    account_id: int,
    title: Optional[str] = None,
    content: Optional[str] = None,
    exclude_id: Optional[int] = None,
    threshold: float = NOTE_SIMILARITY_THRESHOLD,
    similar_notes: Optional[SimilarNotes] = None,
) -> Dict[str, Any]:
    """Exact and nearest-neighbour matches on one account. Returns ``{"matches": [...], "semantic": bool}``."""
    wanted_title = _text_key(title)
    wanted_text = _text_key(content)
    matches: Dict[int, Dict[str, Any]] = {}

    def row(note: NoteModel, reason: str, score: Optional[float]) -> Dict[str, Any]:
        return {
            "id": note.id,
            "title": note.title,  # never the text: this also covers sensitive notes
            "account_id": note.account_id,
            "is_sensitive": bool(note.is_sensitive),
            "reason": reason,
            "score": score,
        }

    notes = db.query(NoteModel).filter(NoteModel.account_id == account_id).all()
    for note in notes:
        if note.id == exclude_id:
            continue
        if wanted_text and len(wanted_text) >= 20 and _text_key(note.content) == wanted_text:
            matches[note.id] = row(note, "same text", 1.0)
        elif wanted_title and _text_key(note.title) == wanted_title:
            matches[note.id] = row(note, "same title", 1.0)

    semantic = False
    off_reason = None
    probe = f"{title or ''}\n{content or ''}".strip()[:EMBED_TEXT_LIMIT]
    if similar_notes is None and len(probe) >= 20:
        from app.services import vector_store

        off_reason = vector_store.reason()  # search by meaning off (#114): title and text only, nothing is embedded
    if len(probe) >= 20 and off_reason is None:
        try:
            hits = (similar_notes or _default_similar_notes)(probe, account_id, 10)
            semantic = True
        except Exception as exc:  # Ollama or Milvus down: exact matches still work
            logger.info("Semantic duplicate check unavailable: %s", exc)
            hits = []
        by_id = {n.id: n for n in notes}
        best: Dict[int, float] = {}
        for hit in hits:
            nid, score = hit.get("note_id"), float(hit.get("score") or 0.0)
            if nid is not None:
                best[int(nid)] = max(best.get(int(nid), 0.0), score)
        for nid, score in best.items():
            note = by_id.get(nid)
            if note is None or nid == exclude_id or score < threshold or nid in matches:
                continue
            matches[nid] = row(note, "very similar text", round(score, 3))

    ordered = sorted(matches.values(), key=lambda m: (-(m["score"] or 0), m["id"]))
    out: Dict[str, Any] = {"matches": ordered[:MAX_MATCHES], "semantic": semantic}
    if off_reason:
        out["semantic_off"] = off_reason
    return out


def check_duplicates(db: Session, kind: str, **params: Any) -> Dict[str, Any]:
    """Dispatch by ``kind`` (note / person / customer / opportunity); see the module docstring."""
    from app.features import is_enabled

    if kind not in KINDS:
        raise ValueError(f"kind must be one of {list(KINDS)}")
    result: Dict[str, Any] = {"kind": kind, "enabled": is_enabled(db, "duplicate_check"), "matches": [], "semantic": None}
    if not result["enabled"]:
        return result
    exclude_id = params.get("exclude_id")
    if kind == "person":
        result["matches"] = find_duplicate_people(db, params.get("name") or "", exclude_id)[:MAX_MATCHES]
    elif kind == "customer":
        result["matches"] = find_duplicate_customers(db, params.get("name"), params.get("email"), exclude_id)[:MAX_MATCHES]
    elif kind == "opportunity":
        result["matches"] = find_duplicate_opportunities(
            db, link=params.get("link"), title=params.get("title"), account_id=params.get("account_id"), exclude_id=exclude_id
        )[:MAX_MATCHES]
    else:
        account_id = params.get("account_id")
        if account_id is None:
            raise ValueError("account_id is required for notes")
        found = find_duplicate_notes(
            db,
            account_id=int(account_id),
            title=params.get("title"),
            content=params.get("content"),
            exclude_id=exclude_id,
            threshold=params.get("threshold") or NOTE_SIMILARITY_THRESHOLD,
            similar_notes=params.get("similar_notes"),
        )
        result.update(found)
    return result
