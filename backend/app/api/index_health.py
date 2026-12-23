"""
Vector Index Health API
=======================

Shows how far the background embedding worker (services/embedding_queue.py) has got and
lets the user re-queue notes.

Endpoints:
    GET  /api/index/health            - counts per status, embedding model stored vs configured, worker state
    GET  /api/index/activity          - cheap "what is the AI doing right now": model requests in flight,
                                        index backlog and the full re-embed job. No database access, safe to poll.
                                        Each entry of ``ollama.active`` names id, kind, feature, feature_label,
                                        provider, model, started_at, seconds, a title ("Goals · Claude"),
                                        ``stoppable`` and ``stop_id`` (the task it is stopped with);
                                        it covers every provider, not only Ollama. ``index.embedding_model``
                                        is the model of the last indexing request (in memory).
                                        ``tasks`` lists everything that can be stopped right now, each once:
                                        ``[{id, title, kind}]`` with ids ``call:<n>`` (one model request) and
                                        ``job:goal_review | job:goal_check | job:reindex | job:index_queue``;
                                        ``stoppable`` holds their titles.
    POST /api/index/activity/stop     - stop AI work. Body (optional): ``{"id": "<task id>"}`` stops that task,
                                        ``{"request_id": "<X-AI-Request-Id of a request>"}`` stops the model
                                        calls of that request, no body stops everything. Returns
                                        ``{"stopped": [titles]}``. The model call really ends (the connection is
                                        closed, a Bob Shell process is killed); the request that waited for it
                                        answers 499 ``{"error": "ai_stopped", "detail": "Stopped by you. Nothing
                                        was saved."}`` and nothing of it is saved. See services/ai_tasks.py.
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

Search by meaning (#114): ``vector_store`` is ``{enabled, reason, message, detail}``. Off (reason ``ai_off``,
``vector_store_off`` or ``vector_store_unavailable``) means the vector store is not opened, nothing is embedded and saved
notes only wait as ``pending``; the counts stay as they are, the UI shows "off" instead of them, and
``POST /api/index/reindex`` answers 409 with the reason. Switched on again, the waiting notes are queued; Reindex
missing catches the rest.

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
from app.services import ai_activity, ai_status, ai_tasks, reindex_job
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


class VectorStoreState(BaseModel):
    """Search by meaning on or off (#114, services/vector_store.py)."""

    enabled: bool = True
    # why it is off: ai_off (AI switched off) | vector_store_off (switched off in Settings, Admin, Features)
    # | vector_store_unavailable (Milvus Lite could not be opened at start; the error is in ``detail``)
    reason: Optional[str] = None
    message: Optional[str] = None
    detail: Optional[str] = None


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
    embedding_provider: str = "ollama"  # "openai": an OpenAI-compatible server makes the vectors (#98)
    embedding_outside: bool = False  # true: note text is sent to that server
    embedding_dimensions: int = 1024
    worker: WorkerState
    recent_errors: List[IndexErrorEntry]
    vector_store: VectorStoreState = VectorStoreState()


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
    id: Optional[int] = None  # id of this request while it runs
    stoppable: bool = False  # can be stopped on its own (writing, model download); an embedding only with its job
    stopping: bool = False  # a stop was asked for and the call is ending
    job: Optional[str] = None  # background job it belongs to: goal_review | goal_check | reindex
    stop_id: Optional[str] = None  # what POST /index/activity/stop takes to stop it: "call:<id>" or "job:<name>"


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
    missing_model: Optional[str] = None  # Ollama answers, but the default chat model is not installed


class AiTask(BaseModel):
    """One thing that can be stopped right now."""

    id: str  # call:<n> | job:goal_review | job:goal_check | job:reindex | job:index_queue
    title: str  # "Note summary · Ollama", "Goals: year review", "Search index"
    kind: str  # call | job


class StopRequest(BaseModel):
    id: Optional[str] = None  # a task id from GET /index/activity; left out: everything
    request_id: Optional[str] = None  # the X-AI-Request-Id header of the request to stop


class AiActivity(BaseModel):
    busy: bool
    # titles of everything that can be stopped right now (the entries of ``tasks``); see POST /index/activity/stop
    stoppable: List[str] = []
    tasks: List[AiTask] = []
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


def _provider_fields() -> dict:
    try:
        from app.services import embedding_provider

        outside = embedding_provider.is_outside()
        return {"embedding_provider": "openai" if outside else "ollama", "embedding_outside": outside,
                "embedding_dimensions": embedding_provider.dimension()}
    except Exception:  # noqa: BLE001 - settings unreadable: the local default
        return {}


@router.get("/index/health", response_model=IndexHealth)
def get_index_health(db: Session = Depends(get_db)):
    """Counts of indexed/pending/failed/unindexed notes plus embedding-model drift, and whether search by meaning is
    on (``vector_store``; while it is off the store is not opened and nothing is indexed, #114)."""
    from app.services import vector_store

    store = vector_store.state()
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
        "vector_filters_ready": _filters_ready() if store["enabled"] else True,
        "stale_model_notes": stale,
        **_provider_fields(),
        "worker": embedding_queue.stats(),
        "recent_errors": [{"note_id": r[0], "title": r[1], "error": r[2]} for r in errors],
        "vector_store": store,
    }


@router.post("/index/activity/stop")
def stop_ai_work(body: Optional[StopRequest] = None, db: Session = Depends(get_db)):
    """Stop AI work (the X on the AI indicator, a Stop button): one task by ``id``, the model calls of one request by
    ``request_id``, or everything when the body is left out. A model call really ends: the stream to Ollama is closed,
    the connection to Claude or an OpenAI-compatible server is closed, a Bob Shell process is killed. The request that
    waited for it answers 499 ``ai_stopped`` and saves nothing. The year review and the year check of the goals keep
    what they found until then; the re-embed job ends after its current note; notes waiting for the search index stay
    marked as waiting."""
    body = body or StopRequest()
    try:
        return {"stopped": ai_tasks.stop(db, body.id, body.request_id)}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/index/activity", response_model=AiActivity)
def get_ai_activity():
    """What the AI side is doing right now: Ollama requests running, notes waiting to be indexed, re-embed job.

    ``ai`` says whether Ollama is reachable (one small probe, cached for 5 seconds, skipped while Ollama is
    answering one of our own requests). The rest is in-memory state, so the UI can poll every few seconds
    while something is running and rarely otherwise.
    """
    ollama = ai_activity.snapshot()
    for entry in ollama["active"]:
        entry["stop_id"] = ai_tasks.stop_id(entry)
    tasks = ai_tasks.tasks(ollama)
    worker = embedding_queue.stats()
    backlog = worker["queued"] + worker["retrying"] + (1 if worker["active_note_id"] is not None else 0)
    job = reindex_job.get_status()
    job_running = job.get("status") == "running"
    return {
        "stoppable": [task["title"] for task in tasks],
        "tasks": tasks,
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
    """Queue notes for background re-indexing; returns immediately. 409 ``vector_store_off`` /
    ``vector_store_unavailable`` while search by meaning is off (#114): switch it on first."""
    from app.services import vector_store

    vector_store.require()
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
