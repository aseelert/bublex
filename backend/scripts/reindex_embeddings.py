"""
Rebuild the Milvus vector store from SQLite
===========================================

The Milvus Lite file is a cache derived from the notes in SQLite. After restoring a SQLite
backup (or losing/clearing milvus_lite.db) this regenerates every note's embeddings using the
same code path as ``POST /api/notes/{id}/embedding``. Needs Ollama running with the embedding
model. Safe to re-run; notes that fail are reported and do not stop the run.

Usage (from the backend directory):
    venv/bin/python scripts/reindex_embeddings.py                 # every note
    venv/bin/python scripts/reindex_embeddings.py --missing-only  # only notes without embeddings
    venv/bin/python scripts/reindex_embeddings.py --purge-orphans # also drop vectors of notes that no longer exist

Exit code is 0 when every note was indexed, 1 when some failed.
"""
import argparse
import logging
import os
import sys
from typing import Callable, Dict, List, Optional

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

logger = logging.getLogger("reindex_embeddings")


def reindex(
    db,
    missing_only: bool = False,
    upsert: Optional[Callable] = None,
    has_embeddings: Optional[Callable[[List[int]], set]] = None,
    purge_orphans: bool = False,
    list_vector_note_ids: Optional[Callable[[], List[int]]] = None,
    delete_vectors: Optional[Callable[[int], None]] = None,
) -> Dict[str, List[int]]:
    """
    Regenerate embeddings for notes; returns the note ids that were indexed, skipped and failed.

    With ``purge_orphans`` the vectors of note ids that are not in SQLite (e.g. notes created
    after the restored backup) are deleted too and reported under ``purged``.
    """
    from sqlalchemy.orm import joinedload

    from app.models.account import Account
    from app.models.note import Note, NoteAssignment

    if upsert is None:
        from app.api.notes import _upsert_note_embedding as upsert
    if has_embeddings is None or (purge_orphans and (list_vector_note_ids is None or delete_vectors is None)):
        from app.services.milvus_service import MilvusService

        milvus = MilvusService()
        has_embeddings = has_embeddings or milvus.has_embeddings
        list_vector_note_ids = list_vector_note_ids or milvus.list_note_ids
        delete_vectors = delete_vectors or milvus.delete_embedding

    notes = (
        db.query(Note)
        .options(
            joinedload(Note.assignments).joinedload(NoteAssignment.person),
            joinedload(Note.tags),
            joinedload(Note.parent_note),
        )
        .order_by(Note.id)
        .all()
    )
    already = has_embeddings([n.id for n in notes]) if missing_only else set()
    result: Dict[str, List[int]] = {"indexed": [], "skipped": [], "failed": [], "purged": []}
    if purge_orphans:
        known = {n.id for n in notes}
        for orphan in sorted(set(list_vector_note_ids()) - known):
            delete_vectors(orphan)
            result["purged"].append(orphan)
    for note in notes:
        if note.id in already:
            result["skipped"].append(note.id)
            continue
        account = db.query(Account).filter(Account.id == note.account_id).first()
        if not account:
            result["skipped"].append(note.id)
            continue
        try:
            upsert(note, account)
            result["indexed"].append(note.id)
        except Exception as exc:  # one bad note must not stop the rebuild
            logger.error("Note %s failed: %s", note.id, exc)
            result["failed"].append(note.id)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--missing-only", action="store_true", help="skip notes that already have embeddings")
    parser.add_argument("--purge-orphans", action="store_true", help="delete vectors of notes that are not in SQLite")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")

    import app.main  # noqa: F401  registers every model, as in production
    from app.database import SessionLocal

    with SessionLocal() as db:
        result = reindex(db, missing_only=args.missing_only, purge_orphans=args.purge_orphans)
    print(f"Indexed {len(result['indexed'])}, skipped {len(result['skipped'])}, failed {len(result['failed'])}, purged {len(result['purged'])}")
    if result["failed"]:
        print(f"Failed note ids: {result['failed']}", file=sys.stderr)
    return 1 if result["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
