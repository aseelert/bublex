"""
Is the vector index usable with the configured embedding model?
================================================================

Vectors made by one embedding model cannot be compared with a query embedded by another one.
After the embedding model is changed, the old vectors stay in the index until every note has been
re-indexed. During that time search and the AI chat run keyword-only (FTS) instead of comparing
mismatched vectors, and the UI shows a banner (``GET /api/index/health`` ->
``vector_search_paused``).

``stale_model_notes`` counts indexed notes whose stored model differs from the configured one;
the index is "mixed" as long as that number is above zero.
"""
import logging
from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.note import Note as NoteModel
from app.services.embedding_queue import INDEXED, configured_embedding_model

logger = logging.getLogger(__name__)


def stale_model_notes(db: Session, configured: Optional[str] = None) -> int:
    """Indexed notes whose vectors come from another embedding model than the configured one."""
    configured = configured or configured_embedding_model()
    return (
        db.query(func.count(NoteModel.id))
        .filter(
            NoteModel.embedding_status == INDEXED,
            NoteModel.embedding_model.isnot(None),
            NoteModel.embedding_model != configured,
        )
        .scalar()
        or 0
    )


def vector_search_paused(db: Session) -> bool:
    """True while old-model vectors are in the index: search and chat must stay keyword-only."""
    try:
        return stale_model_notes(db) > 0
    except Exception:  # noqa: BLE001 - unknown state: do not block search
        logger.exception("Could not read the embedding model state")
        return False
