"""
Vector Index Health API
=======================

Shows how far the background embedding worker (services/embedding_queue.py) has got and
lets the user re-queue notes.

Endpoints:
    GET  /api/index/health            - counts per status, embedding model stored vs configured, worker state
    GET  /api/index/activity          - cheap "what is the AI doing right now": model requests in flight,
                                        index backlog and the full re-embed job. No database access, safe to poll.
                                        Each entry of ``ollama.active`` names kind, feature, feature_label,
                                        provider, model, started_at, seconds and a title ("Goals · Claude");
                                        it covers every provider, not only Ollama. ``index.embedding_model``
                                        is the model of the last indexing request (in memory).
    POST /api/index/reindex?scope=    - re-queue notes: all | failed | missing (pending + failed + untracked)

Counts (notes.embedding_status):
    indexed    vectors stored
    pending    queued or waiting for the worker
    failed     last attempt failed (error kept; retried with backoff, then on next startup)
    unindexed  never tracked (notes that predate background indexing and have no vectors)

Vector search pause: ``vector_search_paused`` is true while old-model vectors are in the index (same
condition as ``embedding_model_mismatch``). Search and the AI chat then run keyword-only until the reindex
finishes; the UI shows a banner. ``vector_filters_ready`` is false when the vector collection was built before
the scalar filter fields (is_archived, is_personal) existed; ``POST /api/index/reindex?scope=all`` recreates the
collection with them (all vectors are rebuilt in the background, search is keyword-only meanwhile).

Model mismatch: ``embedding_models_stored`` lists the models recorded on indexed notes;
``embedding_model_mismatch`` is true when any differs from the configured model, i.e.
search mixes vectors of different models until "reindex all" is run.
"""
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.note import Note as NoteModel
from app.services import ai_activity, ai_status, reindex_job
from app.services.embedding_queue import (
    FAILED,
    INDEXED,
    PENDING,
    configured_embedding_model,
    embedding_queue,
    mark_pending,
)

router = APIRouter()

_RECENT_ERRORS = 5


class IndexErrorEntry(BaseModel):
    note_id: int
    title: str
    error: Optional[str] = None


class WorkerState(BaseModel):
    worker_running: bool
    queued: int
    retrying: int
    active_note_id: Optional[int] = None


class IndexHealth(BaseModel):
    total_notes: int
    indexed: int
    pending: int
    failed: int
    unindexed: int
    embedding_model_configured: str
    embedding_models_stored: List[str]
    embedding_model_mismatch: bool
    vector_search_paused: bool = False
    vector_filters_ready: bool = True
    stale_model_notes: int
    worker: WorkerState
    recent_errors: List[IndexErrorEntry]


class OllamaRequest(BaseModel):
    """One model request in flight (the name is historic: it also covers Claude, OpenAI-compatible and Bob)."""

    kind: str  # generate | embed | pull
    label: str  # writing | indexing | downloading a model
    seconds: float
    feature: Optional[str] = None  # goal_match, summary, bubbler, search_index, ... (None when unknown)
    feature_label: Optional[str] = None  # "Goals", "Note summary", "Bubbler", "Search index"
    provider: Optional[str] = None  # "Ollama" or the provider name ("Claude", "ChatGPT", "Bob")
    model: Optional[str] = None  # model id, e.g. "gemma4:latest" or the embedding model
    started_at: Optional[float] = None  # epoch seconds
    title: Optional[str] = None  # one line for people: "Goals · Claude"


class OllamaActivity(BaseModel):
    busy: bool
    active: List[OllamaRequest]
    last_finished_at: Optional[float] = None


class IndexBacklog(BaseModel):
    worker_running: bool
    queued: int
    retrying: int
    active_note_id: Optional[int] = None
    # queued + retrying + the note being indexed now
    backlog: int
    # model of the last indexing request (in memory; None before the first one since the start)
    embedding_model: Optional[str] = None


class ReembedJob(BaseModel):
    status: str
    processed: int = 0
    total: Optional[int] = None


class AiReachability(BaseModel):
    """Is Ollama answering? Probed at most every few seconds (cached); never an error status itself."""

    reachable: bool
    reason: Optional[str] = None  # "ai_unavailable" when not reachable
    message: Optional[str] = None
    checked_at: Optional[float] = None


class AiActivity(BaseModel):
    busy: bool
    # background AI jobs that can be stopped right now ("Goals: year review", "Goals: year check"); see POST /index/activity/stop
    stoppable: List[str] = []
    ai: AiReachability
    ollama: OllamaActivity
    index: IndexBacklog
    reembed_job: ReembedJob


class ReindexResult(BaseModel):
    scope: str
    queued: int


def _count(db: Session, *conditions) -> int:
    return db.query(func.count(NoteModel.id)).filter(*conditions).scalar() or 0


def _filters_ready() -> bool:
    try:
        from app.services.milvus_service import MilvusService

        return MilvusService().has_scalar_filter_fields()
    except Exception:  # noqa: BLE001 - vector store unavailable: do not alarm about the schema
        return True


@router.get("/index/health", response_model=IndexHealth)
def get_index_health(db: Session = Depends(get_db)):
    """Counts of indexed/pending/failed/unindexed notes plus embedding-model drift."""
    configured = configured_embedding_model()
    stored = [
        row[0]
        for row in db.query(NoteModel.embedding_model)
        .filter(NoteModel.embedding_status == INDEXED, NoteModel.embedding_model.isnot(None))
        .distinct()
        .order_by(NoteModel.embedding_model)
        .all()
    ]
    stale = _count(
        db,
        NoteModel.embedding_status == INDEXED,
        NoteModel.embedding_model.isnot(None),
        NoteModel.embedding_model != configured,
    )
    errors = (
        db.query(NoteModel.id, NoteModel.title, NoteModel.embedding_error)
        .filter(NoteModel.embedding_status == FAILED)
        .order_by(NoteModel.id.desc())
        .limit(_RECENT_ERRORS)
        .all()
    )
    return {
        "total_notes": _count(db),
        "indexed": _count(db, NoteModel.embedding_status == INDEXED),
        "pending": _count(db, NoteModel.embedding_status == PENDING),
        "failed": _count(db, NoteModel.embedding_status == FAILED),
        "unindexed": _count(db, NoteModel.embedding_status.is_(None)),
        "embedding_model_configured": configured,
        "embedding_models_stored": stored,
        "embedding_model_mismatch": stale > 0,
        "vector_search_paused": stale > 0,
        "vector_filters_ready": _filters_ready(),
        "stale_model_notes": stale,
        "worker": embedding_queue.stats(),
        "recent_errors": [{"note_id": r[0], "title": r[1], "error": r[2]} for r in errors],
    }


def _stoppable() -> List[str]:
    """The background AI jobs that run right now and can be stopped by the user."""
    from app.services import goal_matching, goal_review

    out = []
    if goal_review.is_running():
        out.append("Goals: year review")
    if goal_matching.scan_status().get("running"):
        out.append("Goals: year check")
    return out


@router.post("/index/activity/stop")
def stop_ai_jobs(db: Session = Depends(get_db)):
    """Stop the background AI jobs that run right now (the X on the AI indicator): the year review of the goals and
    the year check. Each stops before its next model call; the call that is on its way cannot be taken back, and what
    was found until then is kept. A single answer that a page is waiting for (a summary, a chat answer) is not a
    background job: it ends with its own request."""
    from app.services import goal_matching, goal_review

    stopped = []
    if goal_review.stop(db) is not None:
        stopped.append("Goals: year review")
    if goal_matching.stop_scan():
        stopped.append("Goals: year check")
    return {"stopped": stopped}


@router.get("/index/activity", response_model=AiActivity)
def get_ai_activity():
    """What the AI side is doing right now: Ollama requests running, notes waiting to be indexed, re-embed job.

    ``ai`` says whether Ollama is reachable (one small probe, cached for 5 seconds, skipped while Ollama is
    answering one of our own requests). The rest is in-memory state, so the UI can poll every few seconds
    while something is running and rarely otherwise.
    """
    ollama = ai_activity.snapshot()
    worker = embedding_queue.stats()
    backlog = worker["queued"] + worker["retrying"] + (1 if worker["active_note_id"] is not None else 0)
    job = reindex_job.get_status()
    job_running = job.get("status") == "running"
    return {
        "stoppable": _stoppable(),
        "busy": ollama["busy"] or backlog > 0 or job_running,
        "ai": ai_status.get_status(),
        "ollama": ollama,
        "index": {**worker, "backlog": backlog, "embedding_model": ai_activity.last_embedding_model()},
        "reembed_job": {
            "status": job.get("status", "idle"),
            "processed": job.get("processed", 0),
            "total": job.get("total"),
        },
    }


@router.post("/index/reindex", response_model=ReindexResult)
def reindex_notes(
    scope: str = Query(default="failed", description="all | failed | missing (pending + failed + never indexed)"),
    db: Session = Depends(get_db),
):
    """Queue notes for background re-indexing; returns immediately."""
    if scope == "all":
        query = db.query(NoteModel.id)
    elif scope == "failed":
        query = db.query(NoteModel.id).filter(NoteModel.embedding_status == FAILED)
    elif scope == "missing":
        query = db.query(NoteModel.id).filter(
            NoteModel.embedding_status.is_(None) | NoteModel.embedding_status.in_([PENDING, FAILED])
        )
    else:
        raise HTTPException(status_code=422, detail="scope must be one of: all, failed, missing")
    ids = [row[0] for row in query.all()]
    if scope == "all":
        # A full reindex is the upgrade path for the vector collection: recreate it when it still
        # lacks the scalar filter fields, so every note is indexed with them.
        try:
            from app.services.milvus_service import MilvusService

            milvus = MilvusService()
            if not milvus.has_scalar_filter_fields():
                milvus.rebuild_collection()
        except Exception:  # noqa: BLE001 - the reindex itself still works on the old schema
            logging.getLogger(__name__).exception("Could not recreate the vector collection")
    if ids:
        mark_pending(db, ids)
        embedding_queue.enqueue(ids)
    return {"scope": scope, "queued": len(ids)}
