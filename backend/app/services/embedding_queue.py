"""
Background Embedding Queue
==========================

Saving a note must never wait for (or fail because of) Ollama or Milvus, so the
vector index is refreshed by a single in-process worker thread instead of inside the
request.

Flow:
    1. The API commits the note, then calls schedule_note_embedding(note_id). That marks
       the note ``pending`` and puts it on the queue; the request returns immediately.
    2. The worker loads the note in its own session, runs the indexer
       (``app.api.notes._upsert_note_embedding``) and records ``indexed`` (with time and
       embedding model) or ``failed`` (with the error) on the note.
       Indexing is serialized per note (index_now holds a per-note lock), so the worker and a
       manual "regenerate" request never delete+insert the same chunks at the same time. If
       the note was edited while it was being indexed (in-memory revision counter bumped by
       enqueue(), or a changed ``updated_at``) the run is NOT recorded as ``indexed``: the
       note stays ``pending`` and is queued again. If the note was deleted meanwhile, the
       vectors the run just wrote are removed again.
    3. A failure is retried with backoff (RETRY_DELAYS_SECONDS), then left ``failed``.
    4. On startup, startup_sweep() re-queues every ``pending``/``failed`` note, marks
       notes that predate this feature as ``indexed`` when Milvus already holds vectors
       for them, and removes vectors of notes that no longer exist and of sensitive notes (never embedded).
    5. Deleting a note or an account calls forget_notes(): the notes leave the queue and
       their vectors are removed (after the database commit).
    6. While AI is switched off (feature flag ``ai``, issue #94) the queue is paused: a note taken
       from the queue stays ``pending`` without a call to Ollama (outcome ``paused``), and the
       startup sweep only cleans up. Switching AI on again runs the sweep, which re-queues every
       ``pending``/``failed`` note, so what was written meanwhile is indexed.
    7. The same while search by meaning is off (#114, ``services/vector_store.py``: AI off, the ``vector_store`` flag
       off, or Milvus Lite could not be opened at start): a saved note is only marked ``pending`` and is not queued,
       the sweep does nothing (not even the clean-up, which would open Milvus) and deleting a note leaves its old
       vectors for the next sweep after the store is switched on again.

Status values (notes.embedding_status): NULL (never tracked), pending, indexed, failed.

Related Files:
    - app/api/index_health.py: health + reindex endpoints
    - app/api/notes.py: _upsert_note_embedding() is the indexer
    - app/migrations/scripts/m0014_note_embedding_status.py: the status columns
"""
import contextlib
import heapq
import logging
import threading
import time
from collections import deque
from datetime import datetime
from typing import Callable, Dict, Iterable, Optional, Set, Tuple

logger = logging.getLogger(__name__)

PENDING = "pending"
INDEXED = "indexed"
FAILED = "failed"
# index_now() outcomes besides indexed/failed
SKIPPED = "skipped"  # the note no longer exists
REQUEUED = "requeued"  # the note changed while it was indexed; queued again, nothing recorded
PAUSED = "paused"  # AI or search by meaning is off (#94, #114): the note stays pending, nothing was sent to a model

# Delay before retry 1, 2, 3 ...; after the last one the note stays "failed" until the
# next startup sweep or a manual re-index. (Total attempts = len(delays) + 1.)
RETRY_DELAYS_SECONDS = (30, 120, 600, 1800)
_MAX_ERROR_CHARS = 500


def configured_embedding_model() -> str:
    """Label of the model new vectors are made with: the Ollama embedding model (AI settings, else config default),
    or ``<model> via <host>`` for an OpenAI-compatible server (Settings → AI → Search index model, #98)."""
    from app.config import OLLAMA_EMBEDDING_MODEL

    try:
        from app.services import embedding_provider

        return embedding_provider.model_id()
    except Exception:  # noqa: BLE001 - settings unreadable: fall back to the default
        return OLLAMA_EMBEDDING_MODEL


def _default_indexer(note, account) -> None:
    # Looked up at call time so tests (and the other call sites) see the same function.
    from app.api import notes as notes_api

    notes_api._upsert_note_embedding(note, account)


def update_status(db, note_ids, values: dict) -> None:
    """Set embedding_* columns on notes (chunked) and commit.

    ``updated_at`` is pinned to itself: a status change is bookkeeping, not an edit, and
    must not re-sort "recently updated" lists.
    """
    from app.models.note import Note

    from app.database import begin_immediate

    ids = list(note_ids)
    values = {**values, "updated_at": Note.updated_at}
    begin_immediate(db.connection())  # take the write lock up front, where the busy timeout is honoured
    for start in range(0, len(ids), 500):
        db.query(Note).filter(Note.id.in_(ids[start:start + 500])).update(values, synchronize_session=False)
    db.commit()


class EmbeddingQueue:
    """Single worker thread with de-duplication, retry/backoff and per-note status."""

    def __init__(self, indexer: Optional[Callable] = None, autostart: bool = True):
        self.indexer = indexer or _default_indexer
        self.autostart = autostart  # tests turn this off and call drain() themselves
        self.retry_delays = RETRY_DELAYS_SECONDS
        self._cv = threading.Condition()
        self._ready: deque = deque()
        self._ready_ids: Set[int] = set()
        self._delayed: list = []  # heap of (due_monotonic, seq, note_id)
        self._delayed_seq: Dict[int, int] = {}  # note_id -> seq of its live heap entry
        self._seq = 0
        self._attempts: Dict[int, int] = {}
        self._active: Optional[int] = None
        self._rerun: Set[int] = set()  # saved again while being indexed
        self._revision: Dict[int, int] = {}  # note_id -> bumped by every enqueue()
        self._note_locks: Dict[int, list] = {}  # note_id -> [lock, users]
        self._thread: Optional[threading.Thread] = None
        self._stopping = False

    # ---- queue management -------------------------------------------------

    def enqueue(self, note_ids: Iterable[int]) -> None:
        """Queue notes for (re)indexing. Fresh work resets the retry budget."""
        with self._cv:
            for note_id in note_ids:
                self._attempts[note_id] = 0
                self._revision[note_id] = self._revision.get(note_id, 0) + 1
                if note_id == self._active:
                    self._rerun.add(note_id)
                    continue
                self._delayed_seq.pop(note_id, None)  # a waiting retry is superseded
                if note_id not in self._ready_ids:
                    self._ready_ids.add(note_id)
                    self._ready.append(note_id)
            self._cv.notify_all()
        if self.autostart:
            self._ensure_thread()

    def discard(self, note_ids: Iterable[int]) -> None:
        """Drop notes from every queue (deleted notes): ready, retrying, rerun, bookkeeping."""
        gone = set(note_ids)
        with self._cv:
            if gone & self._ready_ids:
                self._ready = deque(i for i in self._ready if i not in gone)
                self._ready_ids -= gone
            for note_id in gone:
                self._delayed_seq.pop(note_id, None)  # the heap entry is skipped when due
                self._attempts.pop(note_id, None)
                self._rerun.discard(note_id)
                self._revision.pop(note_id, None)

    def clear_waiting(self) -> int:
        """Drop every note that waits to be indexed or retried (the user stopped the indexing) and return how many.
        The note being indexed right now finishes. The dropped notes stay ``pending`` in the database, so the next
        start (startup sweep) or "Reindex missing" picks them up again: nothing is lost, it is only not done now."""
        with self._cv:
            waiting = set(self._ready_ids) | set(self._delayed_seq)
            self._ready.clear()
            self._ready_ids.clear()
            self._delayed_seq.clear()  # the heap entries are skipped when due
            self._rerun.clear()
            for note_id in waiting:
                self._attempts.pop(note_id, None)
            return len(waiting)

    def _revision_of(self, note_id: int) -> int:
        with self._cv:
            return self._revision.get(note_id, 0)

    @contextlib.contextmanager
    def _note_lock(self, note_id: int):
        """Serialize indexing of one note (worker vs. a manual re-index request)."""
        with self._cv:
            entry = self._note_locks.setdefault(note_id, [threading.Lock(), 0])
            entry[1] += 1
        try:
            with entry[0]:
                yield
        finally:
            with self._cv:
                entry[1] -= 1
                if entry[1] == 0 and self._note_locks.get(note_id) is entry:
                    del self._note_locks[note_id]

    def stats(self) -> dict:
        with self._cv:
            return {
                "worker_running": bool(self._thread and self._thread.is_alive()),
                "queued": len(self._ready),
                "retrying": len(self._delayed_seq),
                "active_note_id": self._active,
            }

    def _ensure_thread(self) -> None:
        with self._cv:
            if self._thread and self._thread.is_alive():
                return
            self._stopping = False
            self._thread = threading.Thread(target=self._loop, name="embedding-worker", daemon=True)
            self._thread.start()

    def _next(self, block: bool) -> Optional[int]:
        """Pop the next due note id; with block=True wait for one (worker thread)."""
        with self._cv:
            while True:
                now = time.monotonic()
                while self._delayed and self._delayed[0][0] <= now:
                    _, seq, note_id = heapq.heappop(self._delayed)
                    if self._delayed_seq.get(note_id) == seq:  # skip superseded entries
                        del self._delayed_seq[note_id]
                        if note_id not in self._ready_ids:
                            self._ready_ids.add(note_id)
                            self._ready.append(note_id)
                if self._ready:
                    note_id = self._ready.popleft()
                    self._ready_ids.discard(note_id)
                    self._active = note_id
                    return note_id
                if not block or self._stopping:
                    return None
                wait = (self._delayed[0][0] - now) if self._delayed else None
                self._cv.wait(timeout=wait)

    def _loop(self) -> None:
        while True:
            note_id = self._next(block=True)
            if note_id is None:  # stop() was called
                return
            try:
                self._run(note_id)
            except Exception:  # noqa: BLE001 - the worker must survive anything
                logger.exception("Embedding worker crashed on note %s", note_id)
                with self._cv:
                    self._active = None

    def stop(self) -> None:
        """Stop the worker thread after its current note (tests)."""
        with self._cv:
            self._stopping = True
            self._cv.notify_all()
            thread = self._thread
        if thread and thread.is_alive():
            thread.join(timeout=10)

    def resume(self) -> None:
        """Start again after ``stop`` with what is still queued."""
        with self._cv:
            self._stopping = False
            waiting = bool(self._ready or self._delayed)
        if waiting:
            self._ensure_thread()

    def drain(self, include_delayed: bool = False) -> None:
        """Process everything queued, synchronously (tests / maintenance)."""
        if include_delayed:
            with self._cv:
                for _, seq, note_id in list(self._delayed):
                    if self._delayed_seq.get(note_id) == seq:
                        del self._delayed_seq[note_id]
                        if note_id not in self._ready_ids:
                            self._ready_ids.add(note_id)
                            self._ready.append(note_id)
                self._delayed.clear()
        while True:
            note_id = self._next(block=False)
            if note_id is None:
                return
            self._run(note_id)

    # ---- one note ---------------------------------------------------------

    def _run(self, note_id: int) -> None:
        """Index one note, then decide: done, retry later, or give up."""
        ok = False
        try:
            outcome, _error = self.index_now(note_id)
            ok = outcome != FAILED
        finally:
            with self._cv:
                self._active = None
                rerun = note_id in self._rerun
                self._rerun.discard(note_id)
                attempts = self._attempts.get(note_id, 0)
                if rerun:
                    # edited while indexing: the vectors are stale, go again right away
                    self._attempts[note_id] = 0
                    if note_id not in self._ready_ids:
                        self._ready_ids.add(note_id)
                        self._ready.append(note_id)
                    self._cv.notify_all()
                elif ok:
                    self._attempts.pop(note_id, None)
                elif attempts < len(self.retry_delays):
                    self._attempts[note_id] = attempts + 1
                    self._seq += 1
                    self._delayed_seq[note_id] = self._seq
                    heapq.heappush(self._delayed, (time.monotonic() + self.retry_delays[attempts], self._seq, note_id))
                    self._cv.notify_all()
                    logger.info("Embedding for note %s failed; retry %s in %ss", note_id, attempts + 1, self.retry_delays[attempts])
                else:
                    self._attempts.pop(note_id, None)
                    logger.warning("Embedding for note %s failed; giving up until the next sweep/re-index", note_id)

    def index_now(self, note_id: int) -> Tuple[str, Optional[str]]:
        """Index a note in the calling thread and record the result on the note.

        Returns (``indexed`` | ``failed`` | ``skipped`` | ``requeued`` | ``paused``, error). ``skipped`` =
        note is gone (its vectors are removed); ``requeued`` = the note was edited while it
        was being indexed, so nothing was recorded and it was queued again; ``paused`` = AI is
        switched off, the note stays pending. Indexing is serialized per note. Never raises.
        """
        from app.services import vector_store

        current = vector_store.state()
        if not current["enabled"]:  # AI or search by meaning off: the queue is paused, the note waits as pending
            from app.database import BackgroundSessionLocal

            db = BackgroundSessionLocal()
            try:
                self._keep_pending(db, note_id)
            finally:
                db.close()
            if current["reason"] == vector_store.AI_OFF:
                from app.services.ai_status import OFF_MESSAGE

                return PAUSED, OFF_MESSAGE
            return PAUSED, current["message"]
        with self._note_lock(note_id):
            return self._index_locked(note_id)

    def _index_locked(self, note_id: int) -> Tuple[str, Optional[str]]:
        from sqlalchemy.orm import joinedload

        from app.database import BackgroundSessionLocal
        from app.models.account import Account
        from app.models.note import Note, NoteAssignment

        revision = self._revision_of(note_id)
        db = BackgroundSessionLocal()  # worker thread: long busy timeout (see app/database.py)
        try:
            note = (
                db.query(Note)
                .options(
                    joinedload(Note.assignments).joinedload(NoteAssignment.person),
                    joinedload(Note.tags),
                    joinedload(Note.parent_note),
                )
                .filter(Note.id == note_id)
                .first()
            )
            if not note:
                forget_notes([note_id])
                return SKIPPED, None
            started_updated_at = note.updated_at
            error = None
            try:
                account = db.query(Account).filter(Account.id == note.account_id).first()
                if not account:
                    raise RuntimeError("account not found")
                self.indexer(note, account)
            except Exception as exc:  # noqa: BLE001 - Ollama/Milvus down, bad dimension, ...
                error = (str(exc) or type(exc).__name__)[:_MAX_ERROR_CHARS]
                logger.warning("Embedding failed for note %s: %s", note_id, error)

            verdict = self._changed_since(db, note_id, revision, started_updated_at)
            if verdict == SKIPPED:  # deleted while we were indexing: remove what we just wrote
                forget_notes([note_id])
                return SKIPPED, None
            if verdict == REQUEUED:  # edited while we were indexing: this run is stale
                self._keep_pending(db, note_id)
                self.enqueue([note_id])
                return REQUEUED, None
            self._record(db, note_id, error)
            return (FAILED, error) if error else (INDEXED, None)
        except Exception as exc:  # noqa: BLE001
            logger.exception("Could not index note %s", note_id)
            return FAILED, str(exc)[:_MAX_ERROR_CHARS]
        finally:
            db.close()

    def _changed_since(self, db, note_id: int, revision: int, started_updated_at) -> Optional[str]:
        """SKIPPED if the note is gone, REQUEUED if it changed since the run began, else None."""
        from app.models.note import Note

        db.rollback()  # end the read snapshot so the next query sees the latest commit
        row = db.query(Note.updated_at).filter(Note.id == note_id).first()
        if row is None:
            return SKIPPED
        if self._revision_of(note_id) != revision or row[0] != started_updated_at:
            return REQUEUED
        return None

    @staticmethod
    def _keep_pending(db, note_id: int) -> None:
        try:
            update_status(db, [note_id], {"embedding_status": PENDING})
        except Exception:  # noqa: BLE001 - the re-queue that follows still re-indexes it
            logger.exception("Could not flag note %s as pending", note_id)
            db.rollback()

    @staticmethod
    def _record(db, note_id: int, error: Optional[str]) -> None:
        values = (
            {"embedding_status": FAILED, "embedding_error": error}
            if error
            else {
                "embedding_status": INDEXED,
                "embedding_error": None,
                "embedding_indexed_at": datetime.utcnow(),
                "embedding_model": configured_embedding_model(),
            }
        )
        update_status(db, [note_id], values)

    # ---- startup ----------------------------------------------------------

    def startup_sweep(self) -> None:
        """Re-queue pending/failed notes, off the startup path."""
        threading.Thread(target=self.sweep, name="embedding-sweep", daemon=True).start()

    def sweep(self) -> int:
        """Re-queue pending/failed notes; adopt legacy notes Milvus already has vectors for."""
        from app.database import BackgroundSessionLocal
        from app.models.note import Note

        from app.services import vector_store

        if not vector_store.enabled():
            # AI or search by meaning off (#94, #114): nothing is queued and Milvus is not opened, not even for the
            # clean-up below; switching it on runs this sweep again.
            return 0
        db = BackgroundSessionLocal()  # background thread: long busy timeout
        try:
            self._adopt_legacy(db)
            self._purge_orphans(db)
            self._purge_sensitive(db)
            ids = [
                row[0]
                for row in db.query(Note.id).filter(Note.embedding_status.in_([PENDING, FAILED])).all()
            ]
        except Exception:  # noqa: BLE001
            logger.exception("Embedding startup sweep failed")
            return 0
        finally:
            db.close()
        if ids:
            logger.info("Embedding sweep: re-queueing %s pending/failed note(s)", len(ids))
            self.enqueue(ids)
        return len(ids)

    @staticmethod
    def _adopt_legacy(db) -> None:
        """Notes without a status that already have vectors in Milvus count as indexed.

        The model that produced them is unknown (stays NULL), so they never trigger the
        model-mismatch warning; "reindex all" refreshes them.
        """
        from app.models.note import Note
        from app.services.milvus_service import MilvusService

        untracked = [row[0] for row in db.query(Note.id).filter(Note.embedding_status.is_(None)).all()]
        if not untracked:
            return
        try:
            in_milvus = set(MilvusService().list_note_ids())
        except Exception as exc:  # noqa: BLE001 - Milvus unavailable: leave them "unindexed"
            logger.warning("Embedding sweep: could not read Milvus (%s)", exc)
            return
        adopt = [note_id for note_id in untracked if note_id in in_milvus]
        update_status(db, adopt, {"embedding_status": INDEXED})

    @staticmethod
    def _purge_orphans(db) -> None:
        """Remove vectors of notes that no longer exist (deleted while Milvus was offline, ...)."""
        from app.models.note import Note
        from app.services.milvus_service import MilvusService

        try:
            milvus = MilvusService()
            in_milvus = set(milvus.list_note_ids())
            if not in_milvus:
                return
            existing = {row[0] for row in db.query(Note.id).all()}
            orphans = sorted(in_milvus - existing)
            if orphans:
                logger.info("Embedding sweep: removing vectors of %s deleted note(s)", len(orphans))
                milvus.delete_embeddings(orphans)
        except Exception as exc:  # noqa: BLE001 - Milvus unavailable: try again at the next start
            logger.warning("Embedding sweep: could not clean orphan vectors (%s)", exc)

    @staticmethod
    def _purge_sensitive(db) -> None:
        """Remove vectors of sensitive notes (indexed before sensitive notes were kept out of the AI)."""
        from app.models.note import Note
        from app.services.milvus_service import MilvusService

        try:
            sensitive = {row[0] for row in db.query(Note.id).filter(Note.is_sensitive.is_(True)).all()}
            if not sensitive:
                return
            milvus = MilvusService()
            leftovers = sorted(sensitive & set(milvus.list_note_ids()))
            if leftovers:
                logger.info("Embedding sweep: removing vectors of %s sensitive note(s)", len(leftovers))
                milvus.delete_embeddings(leftovers)
        except Exception as exc:  # noqa: BLE001 - Milvus unavailable: try again at the next start
            logger.warning("Embedding sweep: could not clean vectors of sensitive notes (%s)", exc)


embedding_queue = EmbeddingQueue()


def forget_notes(note_ids: Iterable[int]) -> bool:
    """Deleted notes: drop them from the queue and remove their vectors from Milvus.

    Call it AFTER the delete has been committed. A run that is indexing one of these notes
    right now notices the missing row when it finishes and calls this again, so vectors it
    wrote after our delete are removed too. Never raises; False = Milvus could not be
    cleaned (the next startup sweep removes the orphans).
    """
    ids = [int(i) for i in note_ids]
    if not ids:
        return True
    embedding_queue.discard(ids)
    from app.services import vector_store

    if not vector_store.enabled():  # off (#114): Milvus stays closed; the sweep after switching on removes the orphans
        return True
    try:
        from app.services.milvus_service import MilvusService

        MilvusService().delete_embeddings(ids)
        return True
    except Exception as exc:  # noqa: BLE001 - deleting must not fail because Milvus is offline
        logger.warning("Could not remove vectors of deleted note(s) %s: %s", ids[:10], exc)
        return False


def mark_pending(db, note_ids: Iterable[int]) -> None:
    """Flag notes ``pending`` (keeps the last error/model for context) and commit."""
    update_status(db, note_ids, {"embedding_status": PENDING})


def schedule_note_embedding(note_id: int, db=None) -> bool:
    """Queue a note for background (re)indexing. Never raises; returns False if it could not.

    ``db`` is the caller's session, used to flag the note ``pending`` (a fresh session is
    used when omitted). The note's own save has already been committed by then.
    """
    try:
        try:
            if db is not None:
                mark_pending(db, [note_id])
            else:
                from app.database import SessionLocal

                with SessionLocal() as own:
                    mark_pending(own, [note_id])
        except Exception:  # noqa: BLE001 - bookkeeping failed (e.g. DB busy): still index the note
            logger.exception("Could not flag note %s as pending", note_id)
            if db is not None:
                try:
                    db.rollback()  # leave the caller's session usable for building the response
                except Exception:  # noqa: BLE001
                    pass
        from app.services import vector_store

        if vector_store.enabled():  # off (#114): the note waits as pending, nothing is queued
            embedding_queue.enqueue([note_id])
        return True
    except Exception:  # noqa: BLE001 - saving a note must not depend on the index
        logger.exception("Could not queue note %s for embedding", note_id)
        return False


def requeue_notes(db, note_ids: Iterable[int]) -> int:
    """Re-index notes whose indexed metadata changed (renamed or deleted account, person or tag,
    archive flag, personal flag). Flags them pending and queues them; never raises.
    Returns how many notes were queued."""
    ids = sorted({int(i) for i in note_ids})
    if not ids:
        return 0
    try:
        mark_pending(db, ids)
        from app.services import vector_store

        if vector_store.enabled():  # off (#114): they wait as pending until it is switched on
            embedding_queue.enqueue(ids)
        return len(ids)
    except Exception:  # noqa: BLE001 - the edit itself must not fail because of the index
        logger.exception("Could not queue %s note(s) for re-indexing", len(ids))
        return 0


def note_ids_of_account(db, account_id: int) -> list:
    from app.models.note import Note

    return [row[0] for row in db.query(Note.id).filter(Note.account_id == account_id).all()]


def note_ids_of_person(db, person_id: int) -> list:
    """Notes the person is assigned to plus all notes of the accounts the person belongs to."""
    from app.models.note import Note, NoteAssignment
    from app.models.person import Person

    ids = {row[0] for row in db.query(NoteAssignment.note_id).filter(NoteAssignment.person_id == person_id).all()}
    person = db.query(Person).filter(Person.id == person_id).first()
    if person is not None:
        account_ids = [a.id for a in person.accounts]
        if account_ids:
            ids.update(row[0] for row in db.query(Note.id).filter(Note.account_id.in_(account_ids)).all())
    return sorted(ids)
