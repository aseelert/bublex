"""
Background job for the vector re-embed
======================================

``POST /api/admin/search/rebuild-vectors?mode=reembed`` regenerates the embeddings of every note through
Ollama, which takes minutes on a real database, so it runs here as a small in-process job instead of inside
the HTTP request. Only one job runs at a time; its progress is polled with
``GET /api/admin/search/rebuild-vectors/status``.

The job first removes the chunks of notes that no longer exist in SQLite (stale rows left in Milvus by deleted
notes), then re-embeds the remaining notes one by one, recording per-note failures without stopping.

The job can be stopped (``stop()``, the X on the AI indicator): it ends after the note it is working on with the
status ``stopped``; the notes it did not reach keep their old vectors.

State lives in memory: it is lost on restart (a running job simply dies with the process; start it again,
re-embedding is idempotent).
"""
import logging
import threading
import uuid
from datetime import datetime, timezone
from typing import Callable, Optional

from app.services import ai_activity

logger = logging.getLogger(__name__)

MAX_RECORDED_FAILURES = 50
MAX_RECORDED_STALE_IDS = 200

_lock = threading.Lock()
_state: dict = {"status": "idle"}
_thread: Optional[threading.Thread] = None


class JobAlreadyRunning(RuntimeError):
    """A re-embed job is already in progress."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_status() -> dict:
    """Snapshot of the current (or last) job; ``{"status": "idle"}`` when none ever ran."""
    with _lock:
        snapshot = dict(_state)
        snapshot["failures"] = list(_state.get("failures", []))
        snapshot["stale_note_ids"] = list(_state.get("stale_note_ids", []))
        return snapshot


def is_running() -> bool:
    with _lock:
        return _state.get("status") == "running"


JOB = "reindex"  # the name of this job in ai_activity
_stop = threading.Event()


def stop() -> bool:
    """Stop the running job after the note it is working on (True when one was running). Notes that were not
    reached keep their old vectors; start the job again to finish (re-embedding is idempotent)."""
    with _lock:
        if _state.get("status") != "running":
            return False
        _stop.set()
        _state["stopping"] = True
    return True


def _update(**changes) -> None:
    with _lock:
        _state.update(changes)


def _run(session_factory: Callable, job_id: str) -> None:
    from app.api.notes import _upsert_note_embedding  # imported late: app.api.notes imports the services
    from app.models.note import Note
    from app.services.milvus_service import MilvusService

    db = None
    try:
        db = session_factory()
        note_ids = [row[0] for row in db.query(Note.id).order_by(Note.id).all()]
        _update(total=len(note_ids))

        try:
            stale = MilvusService().delete_stale_notes(note_ids)
            _update(stale_removed=len(stale), stale_note_ids=stale[:MAX_RECORDED_STALE_IDS])
            if stale:
                logger.info("Re-embed job %s removed stale chunks of %d deleted notes", job_id, len(stale))
        except Exception as exc:  # noqa: BLE001 - stale cleanup failing must not block the re-embed
            logger.warning("Re-embed job %s: stale chunk cleanup failed: %s", job_id, exc)
            _update(stale_error=str(exc))

        for note_id in note_ids:
            if _stop.is_set():  # the user stopped it: the rest keeps its old vectors
                _update(status="stopped", stopping=False, finished_at=_now())
                return
            try:
                note = db.get(Note, note_id)
                if note is None:  # deleted while the job was running
                    _update(skipped=_state.get("skipped", 0) + 1)
                else:
                    with ai_activity.scope(job=JOB):  # the dock indicator shows these embeddings as this job
                        _upsert_note_embedding(note, note.account)
                    _update(succeeded=_state.get("succeeded", 0) + 1)
            except Exception as exc:  # noqa: BLE001 - record per-note failures, keep going
                db.rollback()
                with _lock:
                    _state["failed"] = _state.get("failed", 0) + 1
                    if len(_state["failures"]) < MAX_RECORDED_FAILURES:
                        _state["failures"].append({"note_id": note_id, "error": str(exc)})
            finally:
                _update(processed=_state.get("processed", 0) + 1)
            db.expire_all()
        _update(status="completed", finished_at=_now())
    except Exception as exc:  # noqa: BLE001
        logger.error("Re-embed job %s failed: %s", job_id, exc, exc_info=True)
        _update(status="failed", error=str(exc), finished_at=_now())
    finally:
        if db is not None:
            db.close()


def start_reembed(session_factory: Optional[Callable] = None) -> dict:
    """Start the re-embed job in a background thread and return its initial status.

    Raises ``JobAlreadyRunning`` when one is in progress.
    """
    global _thread
    if session_factory is None:
        from app.database import BackgroundSessionLocal as session_factory  # noqa: N813

    with _lock:
        if _state.get("status") == "running":
            raise JobAlreadyRunning("A re-embed job is already running")
        job_id = uuid.uuid4().hex[:12]
        _stop.clear()
        _state.clear()
        _state.update(
            job_id=job_id,
            mode="reembed",
            status="running",
            total=0,
            processed=0,
            succeeded=0,
            failed=0,
            skipped=0,
            stale_removed=0,
            stale_note_ids=[],
            failures=[],
            started_at=_now(),
            finished_at=None,
            error=None,
        )
        _thread = threading.Thread(target=_run, args=(session_factory, job_id), name=f"reembed-{job_id}", daemon=True)
        _thread.start()
    return get_status()


def wait(timeout: float = 30.0) -> bool:
    """Block until the current job thread ends (tests). True when it finished within ``timeout``."""
    thread = _thread
    if thread is None:
        return True
    thread.join(timeout)
    return not thread.is_alive()
