"""
Advanced Search API Endpoints
=============================

REST API endpoints for searching notes using hybrid, semantic and fulltext methods.

Endpoints:
    GET /api/search      - Search notes with multiple modes
    GET /api/search/tags - Get all unique tags (optionally filtered by account)

Search Types:
    - 'hybrid' (default): SQLite FTS5 keyword ranking (bm25) fused with the Milvus vector
      ranking by reciprocal-rank fusion; keeps working on keywords alone when embeddings fail
    - 'semantic': Vector similarity search via Milvus embeddings
    - 'fulltext': substring matching on title/content

Query Parameters (GET /api/search):
    - query: Search text (optional)
    - account_id: Filter by a single account (optional)
    - account_ids: Comma-separated account IDs to filter by (optional; none = all accounts)
    - note_id: Get specific note (optional)
    - tags: Comma-separated tag filter (optional)
    - meeting_types: Comma-separated note types (internal, customer, onsite, email, partner, generic)
    - updated_within_days: Only notes updated in the last N days (optional)
    - search_type: 'hybrid', 'semantic' or 'fulltext' (default: hybrid)
    - sort: 'relevance' (default, best match first) or 'newest' (latest change first)
    - limit: Max results (default: 50)
    - relaxed: true = skip the plausibility check and show the closest notes by meaning even when no
      note contains the words and nothing is clearly similar ("Search anyway")
    - query is at most 200 characters
    - include_archived / include_private: also archived notes / notes of personal accounts

Filters only (no query): every matching note, newest change first (the limit applies after sorting).

Hybrid Search Flow:
    1. Filter notes in SQLite (account, tags, types, recency, archived)
    2. Rank the filtered notes with FTS5 (app/services/fts_service.py); filler words are dropped
    2b. While the embedding model has changed and the index is not rebuilt (GET /api/index/health ->
        vector_search_paused) the meaning side is skipped: keyword-only results, never old vectors
        compared with a new-model query. The same while AI is switched off (feature flag ``ai``, #94) or search
        by meaning is off (#114, services/vector_store.py): then the response carries the headers
        X-Search-Mode: words and X-Search-Reason: ai_off | vector_store_off | vector_store_unavailable.
    3. Embed the query and rank the filtered notes by best chunk cosine score (>= the minimum score of the embedding model, SEARCH_MIN_SCORE unless SEARCH_SCORES_BY_MODEL sets one)
    4. Keep only meaning hits within the margin (SEARCH_MEANING_MARGIN or the model's own) of the best score (only MEANING_WEAK_LIMIT when
       even the best is below MEANING_WEAK_BEST); for queries of 2+ words keyword-only hits must
       contain every word when any note does, else at least half of the words
    5. Fuse both rankings with reciprocal-rank fusion (app/services/hybrid_search.py)
    Without FTS5 (or with only very short query words) the keyword side falls back to LIKE matching.

    Empty state: when no note contains the words and the best meaning hit is not plausible (see
    meaning_is_plausible, SEARCH_SEMANTIC_ONLY_MIN / SEARCH_MEANING_SPREAD) the result is empty and the response
    header X-Search-Closest-Available: true says that relaxed=true would list the closest notes.
    Keyword hits are never filtered by this.

Semantic Search Flow:
    Milvus similarity with the same margin rules; falls back to full text when embeddings fail.

Fulltext Search Flow:
    Notes with the query words in title, content or tags: every word when any note has them all,
    else at least half of them. Notes containing more of the words come first, then the phrase in
    the title, a word in the title, the phrase in the content, the newest.

Response Schema (SearchResult):
    - note_id, title, content (first 500 characters)
    - account_id, account_name, tags, assigned_persons, created_at, updated_at
    - snippet: about 240 characters around the first hit (or the passage that matched by meaning)
    - match: keyword | meaning | both | filter; score: similarity 0..1 when found by meaning
    - matched_terms: query words found in title, content or tags
    - meeting_type, meeting_date (due_date), is_archived, is_sensitive
    Sensitive notes are found but carry no content, snippet or matched words.

Related Files:
    - app/services/milvus_service.py: Semantic search
    - app/services/fts_service.py: FTS5 keyword index
    - app/services/hybrid_search.py: Rank fusion
    - app/services/search_snippet.py: query words, matched words, snippet
    - app/services/embedding_service.py: Query embedding
    - app/api/mcp.py: bublex_search_notes uses run_search()
    - frontend/src/components/search/SearchView.tsx: Search UI
    - frontend/src/services/api/search.api.ts: searchNotes()
"""
from datetime import datetime, timedelta
from statistics import median
from typing import List, Optional, Tuple
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import func
import logging

from app.config import SEARCH_MEANING_SPREAD, SEARCH_SEMANTIC_ONLY_MIN, score_thresholds
from app.services.embedding_queue import configured_embedding_model
from app.services.vector_state import vector_search_paused
from app.services import vector_store
from app.database import get_db
from app.models.note import Note as NoteModel, NoteTag
from app.services.note_redaction import redact_note_fields
from app.models.account import Account as AccountModel
from app.services.milvus_service import MilvusService
from app.services.embedding_service import EmbeddingService
from app.services.fts_service import fts_search
from app.services.hybrid_search import reciprocal_rank_fusion
from app.services.search_snippet import make_snippet, matched_terms, query_terms

logger = logging.getLogger(__name__)
router = APIRouter()

# Meaning hits must score within the margin (config.score_thresholds) of the best similarity of the query.
# When even the best similarity is below this, the meaning side only "guesses": keep a few hits.
MEANING_WEAK_BEST = 0.55
MEANING_WEAK_LIMIT = 8
MAX_QUERY_LENGTH = 200
# The spread check needs a few candidates to mean anything.
SPREAD_MIN_POOL = 5


def meaning_is_plausible(scores: List[float]) -> bool:
    """Is the best meaning hit a real match when no note contains the query words?

    Needs an absolute floor (SEARCH_SEMANTIC_ONLY_MIN) and, with enough candidates, a best score that
    stands out from the median candidate by SEARCH_MEANING_SPREAD. Gibberish gives a flat list of
    middling scores (nothing stands out); a real topic has a clear leader. Both are relative to the
    scores the configured model produces, and tunable per model.
    """
    if not scores:
        return False
    best = max(scores)
    if best < SEARCH_SEMANTIC_ONLY_MIN:
        return False
    if len(scores) >= SPREAD_MIN_POOL and best - median(scores) < SEARCH_MEANING_SPREAD:
        return False
    return True


def _parse_account_ids(account_id: Optional[int], account_ids: Optional[str]) -> List[int]:
    """Merge the legacy single account_id with a comma-separated account_ids list."""
    ids: List[int] = []
    if account_ids:
        for part in account_ids.split(","):
            part = part.strip()
            if not part:
                continue
            try:
                ids.append(int(part))
            except ValueError:
                raise HTTPException(status_code=400, detail=f"Invalid account id: {part}")
    if account_id and account_id not in ids:
        ids.append(account_id)
    return ids


class SearchResult(BaseModel):
    """Search result schema."""
    note_id: int
    title: str
    content: str  # first 500 characters ('' for sensitive notes)
    account_id: int
    account_name: str
    tags: List[str]
    assigned_persons: List[str]
    created_at: str
    updated_at: str
    snippet: str = ""  # about 240 characters around the first hit ('' for sensitive notes)
    match: str = "filter"  # keyword | meaning | both | filter (why the note is in the list)
    score: Optional[float] = None  # similarity 0..1 when the meaning side found the note
    matched_terms: List[str] = []  # query words found in title, content or tags
    meeting_type: str = ""
    meeting_date: Optional[str] = None  # the note's date (due_date), ISO
    is_archived: bool = False
    is_sensitive: bool = False


def _note_result(
    note: NoteModel,
    *,
    terms: List[str],
    match: str,
    score: Optional[float] = None,
    chunk: Optional[str] = None,
) -> dict:
    """One SearchResult dict. Sensitive notes carry no content, snippet or matched words."""
    tags = [tag.tag_name for tag in note.tags]
    sensitive = bool(note.is_sensitive)
    content = note.content or ""
    found = matched_terms(terms, note.title or "", content, tags=tags)
    if found and any(term in content.lower() for term in found):
        snippet = make_snippet(content, found)
    else:  # meaning-only hit: the passage that matched, else the start of the note
        snippet = make_snippet(chunk or content, found)
    return redact_note_fields({
        "note_id": note.id,
        "title": note.title,
        "content": content[:500],
        "account_id": note.account_id,
        "account_name": note.account.name if note.account else "",
        "tags": tags,
        "assigned_persons": [a.person.name for a in note.assignments if a.person],
        "created_at": note.created_at.isoformat() if note.created_at else "",
        "updated_at": note.updated_at.isoformat() if note.updated_at else "",
        "snippet": snippet,
        "match": match,
        "score": round(score, 3) if score is not None else None,
        "matched_terms": found,
        "meeting_type": "customer" if note.meeting_type == "online" else (note.meeting_type or ""),
        "meeting_date": note.due_date.isoformat() if note.due_date else None,
        "is_archived": bool(note.is_archived),
        "is_sensitive": sensitive,
    }, note, empty="")


def _like_ranking(notes: List[NoteModel], query: str) -> List[int]:
    """Substring fallback used when FTS5 cannot answer: any term in title/content, title hits first."""
    query_lower = query.lower()
    terms = query_lower.split()
    hits = []
    for note in notes:
        title = (note.title or "").lower()
        content = (note.content or "").lower()
        if any(term in title or term in content for term in terms):
            hits.append((0 if query_lower in title else 1, note.id))
    hits.sort(key=lambda hit: hit[0])
    return [note_id for _, note_id in hits]


def _vector_hits(
    query: str,
    account_ids: List[int],
    allowed_ids: set,
    limit: int,
    include_archived: bool = False,
    include_private: bool = False,
    min_score: Optional[float] = None,
) -> dict:
    """Best chunk per note from Milvus (score >= the model's minimum), restricted to allowed_ids.

    ``is_archived`` / ``is_personal`` go into the Milvus filter expression so the limit is spent
    on notes that can be shown; ``allowed_ids`` stays as the exact final filter.
    Returns {} when embedding or Milvus is unavailable so hybrid search degrades to keywords.
    """
    if min_score is None:
        min_score = score_thresholds(configured_embedding_model())["min"]
    try:
        from app.services import ai_activity

        with ai_activity.for_feature("search"):
            query_embedding = EmbeddingService().generate_embedding(query)
        results = MilvusService().search(
            query_embedding,
            account_ids=account_ids or None,
            limit=max(limit * 3, 30),
            output_fields=["note_id", "chunk_text"],
            is_archived=None if include_archived else False,
            is_personal=None if (include_private or account_ids) else False,
        )
    except Exception as exc:  # noqa: BLE001 - any embedding/Milvus failure just drops the vector side
        logger.warning("Hybrid search: vector side unavailable, using keywords only (%s)", exc)
        return {}
    hits: dict = {}
    for result in results:
        note_id = result.get("note_id")
        score = result.get("score", 0.0)
        if note_id not in allowed_ids or score < min_score:
            continue
        if note_id not in hits or score > hits[note_id]["score"]:
            hits[note_id] = {"score": score, "chunk_text": result.get("chunk_text") or ""}
    return hits


@router.get("/search/tags")
def get_all_tags(
    account_id: Optional[int] = Query(None, description="Filter tags by account ID"),
    account_ids: Optional[str] = Query(None, description="Comma-separated account IDs to filter tags by"),
    include_private: bool = Query(False, description="Also count tags of notes in personal accounts when no account is selected"),
    db: Session = Depends(get_db),
):
    """
    Get all tags currently used in notes (optionally limited to the given accounts).

    Tags are ordered by how many notes use them (most used first, then alphabetically).
    `counts` maps each tag to its note count.
    """
    query = db.query(NoteTag.tag_name, func.count(NoteTag.note_id))
    
    selected_account_ids = _parse_account_ids(account_id, account_ids)
    if selected_account_ids:
        # Only count tags from notes in these accounts
        query = query.join(NoteModel).filter(NoteModel.account_id.in_(selected_account_ids))
    elif not include_private:
        from app.services.archive_filter import exclude_personal_accounts

        query = exclude_personal_accounts(query.join(NoteModel), NoteModel.account_id)
    
    rows = query.group_by(NoteTag.tag_name).all()
    rows.sort(key=lambda row: (-row[1], row[0].lower()))
    return {
        "tags": [row[0] for row in rows],
        "counts": {row[0]: row[1] for row in rows},
    }




def _filtered_notes(
    db: Session,
    *,
    selected_account_ids: List[int],
    note_id: Optional[int],
    type_list: List[str],
    updated_within_days: Optional[int],
    tag_list: List[str],
    include_archived: bool,
    include_private: bool,
) -> List[NoteModel]:
    """All notes that pass the filters, newest change first (ties: highest id first)."""
    note_query = db.query(NoteModel).join(AccountModel)
    if not include_archived:
        note_query = note_query.filter(NoteModel.is_archived == False)  # noqa: E712
    if selected_account_ids:
        note_query = note_query.filter(NoteModel.account_id.in_(selected_account_ids))
    else:
        # across accounts: archived accounts are left out (explicit account ids still search them)
        note_query = note_query.filter(AccountModel.archived_at.is_(None))
        if not include_private:  # personal accounts only when asked for (or selected explicitly)
            note_query = note_query.filter(AccountModel.is_personal.is_(False))
    if note_id:
        if selected_account_ids:
            note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
            if note and note.account_id not in selected_account_ids:
                raise HTTPException(status_code=400, detail="Note does not belong to the specified account")
        note_query = note_query.filter(NoteModel.id == note_id)
    if type_list:
        if "customer" in type_list and "online" not in type_list:
            type_list = [*type_list, "online"]  # legacy value, treated as customer
        note_query = note_query.filter(NoteModel.meeting_type.in_(type_list))
    if updated_within_days:
        note_query = note_query.filter(NoteModel.updated_at >= datetime.utcnow() - timedelta(days=updated_within_days))
    if tag_list:  # notes that carry every selected tag
        tagged = (
            db.query(NoteTag.note_id)
            .filter(NoteTag.tag_name.in_(tag_list))
            .group_by(NoteTag.note_id)
            .having(func.count(func.distinct(NoteTag.tag_name)) == len(set(tag_list)))
        )
        note_query = note_query.filter(NoteModel.id.in_(tagged))
    # Explicit order: ties in the rankings below keep it (it used to depend on the index SQLite scanned).
    return note_query.order_by(NoteModel.updated_at.desc(), NoteModel.id.desc()).all()


def _fulltext_ranking(notes: List[NoteModel], query: str, terms: List[str]) -> List[int]:
    """Notes with at least one term in title, content or tags; best first.

    Order: notes containing more of the words first (all words before some), then the whole
    phrase in the title, then any word in the title, then the newest change (the input order).
    """
    phrase = query.strip().lower()
    ranked = []
    for position, note in enumerate(notes):
        title = (note.title or "").lower()
        content = (note.content or "").lower()
        tags = " ".join(tag.tag_name.lower() for tag in note.tags)
        found = [term for term in terms if term in title or term in content or term in tags]
        if not found:
            continue
        ranked.append((
            -len(found),
            0 if phrase and phrase in title else 1,
            0 if any(term in title for term in found) else 1,
            0 if phrase and phrase in content else 1,
            position,
            note.id,
        ))
    ranked.sort()
    return [row[-1] for row in ranked]


def _keep_best_coverage(keyword_ids: List[int], terms: List[str], by_id: dict, keep: set) -> List[int]:
    """Keyword hits of a multi-word query: when some notes contain every word, only those stay;
    otherwise notes with at least half of the words. Notes in ``keep`` (meaning hits) always stay."""
    def coverage(nid: int) -> int:
        note = by_id[nid]
        return len(matched_terms(terms, note.title or "", note.content or "", tags=[t.tag_name for t in note.tags]))

    counts = {nid: coverage(nid) for nid in keyword_ids}
    needed = len(terms) if any(c == len(terms) for c in counts.values()) else (len(terms) + 1) // 2
    return [nid for nid in keyword_ids if nid in keep or counts[nid] >= needed]


def _vector_limit(limit: int, allowed: int) -> int:
    """How many chunks to fetch from Milvus: enough that filtered searches still fill the page."""
    return min(max(limit * 4, allowed * 3, 60), 2000)


def run_search(
    db: Session,
    *,
    query: Optional[str] = None,
    account_ids: Optional[List[int]] = None,
    note_id: Optional[int] = None,
    meeting_types: Optional[List[str]] = None,
    updated_within_days: Optional[int] = None,
    tags: Optional[List[str]] = None,
    search_type: str = "hybrid",
    sort: str = "relevance",
    limit: int = 50,
    include_archived: bool = False,
    include_private: bool = False,
    relaxed: bool = False,
) -> List[dict]:
    """The search behind GET /api/search and the MCP tool ``bublex_search_notes`` (see the module docstring)."""
    return run_search_meta(
        db, query=query, account_ids=account_ids, note_id=note_id, meeting_types=meeting_types,
        updated_within_days=updated_within_days, tags=tags, search_type=search_type, sort=sort, limit=limit,
        include_archived=include_archived, include_private=include_private, relaxed=relaxed,
    )[0]


def run_search_meta(
    db: Session,
    *,
    query: Optional[str] = None,
    account_ids: Optional[List[int]] = None,
    note_id: Optional[int] = None,
    meeting_types: Optional[List[str]] = None,
    updated_within_days: Optional[int] = None,
    tags: Optional[List[str]] = None,
    search_type: str = "hybrid",
    sort: str = "relevance",
    limit: int = 50,
    include_archived: bool = False,
    include_private: bool = False,
    relaxed: bool = False,
) -> Tuple[List[dict], dict]:
    """run_search plus ``{"closest_available": bool, "relaxed": bool}``.

    closest_available is true when the result is empty only because the meaning hits were not
    plausible; the same call with relaxed=True then returns the closest notes."""
    meta = {"closest_available": False, "relaxed": bool(relaxed)}
    text = (query or "").strip()
    type_list = [t.strip().lower() for t in (meeting_types or []) if t and t.strip()]
    tag_list = [t.strip() for t in (tags or []) if t and t.strip()]
    if not text and not tag_list and not type_list and not updated_within_days and not note_id:
        raise HTTPException(status_code=400, detail="Provide a search query, tags, note types or a date range")

    notes = _filtered_notes(
        db,
        selected_account_ids=list(account_ids or []),
        note_id=note_id,
        type_list=type_list,
        updated_within_days=updated_within_days,
        tag_list=tag_list,
        include_archived=include_archived,
        include_private=include_private,
    )
    if not notes:
        return [], meta
    by_id = {note.id: note for note in notes}
    terms = query_terms(text)

    if not text:  # filters only: newest change first
        return [_note_result(note, terms=[], match="filter") for note in notes[:limit]], meta

    allowed_ids = set(by_id)
    keyword_ids: List[int] = []
    vector: dict = {}
    if search_type in ("hybrid", "fulltext"):
        if search_type == "hybrid":
            keyword = fts_search(db, text, note_ids=allowed_ids, limit=max(limit * 3, 60))
            keyword_ids = [nid for nid, _ in keyword] if keyword is not None else _like_ranking(notes, text)
        else:
            keyword_ids = _fulltext_ranking(notes, text, terms)
    thresholds = score_thresholds(configured_embedding_model())
    if search_type in ("hybrid", "semantic") and not vector_store.enabled():
        # AI is switched off (feature flag "ai", issue #94) or search by meaning is off (#114: switched off, or Milvus
        # Lite could not be opened at start): no query embedding, words only. A "semantic" search falls back to the
        # full-text ranking below (no vector hits).
        meta["words_only"] = vector_store.reason() or vector_store.SWITCHED_OFF
    elif search_type in ("hybrid", "semantic") and vector_search_paused(db):
        # The embedding model changed and the index still holds the old model's vectors:
        # comparing them with a new-model query would rank noise. Keywords only until the reindex is done.
        logger.info("Search: embedding model changed, vector index not rebuilt yet; using keywords only")
    elif search_type in ("hybrid", "semantic"):
        vector = _vector_hits(
            text, list(account_ids or []), allowed_ids, _vector_limit(limit, len(allowed_ids)),
            include_archived=include_archived, include_private=include_private, min_score=0.0,
        )
        normal = {nid: hit for nid, hit in vector.items() if hit["score"] >= thresholds["min"]}
        if not relaxed:
            if not keyword_ids and vector and not (normal and meaning_is_plausible([h["score"] for h in normal.values()])):
                meta["closest_available"] = True  # nothing contains the words and nothing stands out
                normal = {}
            vector = normal
        if vector:
            # Only notes close to the best similarity count as "same meaning"; otherwise every note
            # above the similarity floor joins the list and buries the real hits.
            best = max(hit["score"] for hit in vector.values())
            vector = {nid: hit for nid, hit in vector.items() if hit["score"] >= best - thresholds["margin"]}
            if best < MEANING_WEAK_BEST:
                keep = sorted(vector, key=lambda nid: vector[nid]["score"], reverse=True)[:MEANING_WEAK_LIMIT]
                vector = {nid: vector[nid] for nid in keep}
    if keyword_ids and len(terms) >= 2:
        keyword_ids = _keep_best_coverage(keyword_ids, terms, by_id, keep=set(vector))
    vector_ids = sorted(vector, key=lambda nid: vector[nid]["score"], reverse=True)

    if search_type == "fulltext":
        ordered = keyword_ids
    elif search_type == "semantic":
        ordered = vector_ids
        if not vector:  # embeddings unavailable or nothing similar: fall back to keywords
            keyword_ids = _fulltext_ranking(notes, text, terms)
            ordered = keyword_ids
            if keyword_ids:
                meta["closest_available"] = False
    else:
        ordered = [nid for nid, _ in reciprocal_rank_fusion([keyword_ids, vector_ids])]

    keyword_set = set(keyword_ids)
    results = []
    for nid in ordered[:limit]:
        in_keyword, in_vector = nid in keyword_set, nid in vector
        match = "both" if in_keyword and in_vector else "meaning" if in_vector else "keyword"
        results.append(_note_result(
            by_id[nid],
            terms=terms,
            match=match,
            score=vector[nid]["score"] if in_vector else None,
            chunk=vector[nid]["chunk_text"] if in_vector else None,
        ))
    if sort == "newest":
        results.sort(key=lambda r: r["updated_at"], reverse=True)
    if results:
        meta["closest_available"] = False
    return results, meta


def _split(value: Optional[str]) -> List[str]:
    return [part.strip() for part in (value or "").split(",") if part.strip()]


@router.get("/search", response_model=List[SearchResult])
def search_notes(
    query: Optional[str] = Query(None, max_length=MAX_QUERY_LENGTH, description="Search query text, at most 200 characters (optional if tags are provided)"),
    account_id: Optional[int] = Query(None, description="Filter by account ID"),
    account_ids: Optional[str] = Query(None, description="Comma-separated account IDs to filter by (empty = all accounts)"),
    note_id: Optional[int] = Query(None, description="Filter by specific note ID"),
    meeting_types: Optional[str] = Query(None, description="Comma-separated note types to filter by"),
    updated_within_days: Optional[int] = Query(None, ge=1, le=3650, description="Only notes updated within the last N days"),
    tags: Optional[str] = Query(None, description="Comma-separated list of tags to filter by (a note must carry all)"),
    search_type: str = Query("hybrid", pattern="^(hybrid|semantic|fulltext)$", description="Search type: hybrid (FTS5 + Milvus), semantic (Milvus) or fulltext (substring)"),
    sort: str = Query("relevance", pattern="^(relevance|newest)$", description="relevance (best match first) or newest (latest change first)"),
    limit: int = Query(50, ge=1, le=100, description="Maximum number of results"),
    include_archived: bool = Query(False, description="Include archived notes in search results"),
    include_private: bool = Query(False, description="Also search notes of personal accounts when no account is selected (left out by default)"),
    relaxed: bool = Query(False, description="Show the closest notes by meaning even when nothing clearly matches (\"Search anyway\")"),
    response: Response = None,
    db: Session = Depends(get_db),
):
    """
    Search notes by text (hybrid, semantic or full text) and/or filters.

    No account = all accounts except archived ones and, unless ``include_private=true``, personal
    ones. Any filter works without a text query; filter-only results come newest first.
    Each result says why it matched (``match``), shows a passage around the hit (``snippet``) and,
    for sensitive notes, never any content.
    """
    results, meta = run_search_meta(
        db,
        query=query,
        account_ids=_parse_account_ids(account_id, account_ids),
        note_id=note_id,
        meeting_types=_split(meeting_types),
        updated_within_days=updated_within_days,
        tags=_split(tags),
        search_type=search_type,
        sort=sort,
        limit=limit,
        include_archived=include_archived,
        include_private=include_private,
        relaxed=relaxed,
    )
    if meta["closest_available"]:
        response.headers["X-Search-Closest-Available"] = "true"
    if meta.get("words_only"):  # AI or search by meaning off: the search found words only, and says why
        response.headers["X-Search-Mode"] = "words"
        response.headers["X-Search-Reason"] = meta["words_only"]
    return results
