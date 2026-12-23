"""
Note Versions API
=================

API endpoints for note version history management.

Endpoints:
    GET /api/notes/{note_id}/versions - List all versions for a note
    GET /api/notes/{note_id}/versions/{version_number} - Get specific version
    POST /api/notes/{note_id}/versions/{version_number}/restore - Restore a version
    GET /api/notes/{note_id}/versions/compare - Compare two versions
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import func, desc, select
from sqlalchemy.exc import IntegrityError
from typing import Iterable, List, Optional
import difflib
from datetime import datetime, timedelta

from app.database import get_db
from app.models.note_version import NoteVersion
from app.models.note import Note
from app.services.image_refs import image_ids_in

router = APIRouter()


@router.get("/notes/{note_id}/versions")
def get_note_versions(
    note_id: int,
    skip: int = 0,
    limit: int = 50,
    db: Session = Depends(get_db)
):
    """
    Get all versions for a note.
    
    Returns versions in descending order (newest first).
    """
    # Verify note exists
    note = db.query(Note).filter(Note.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    
    # Get versions
    versions = db.query(NoteVersion)\
        .filter(NoteVersion.note_id == note_id)\
        .order_by(desc(NoteVersion.version_number))\
        .offset(skip)\
        .limit(limit)\
        .all()
    
    return {
        "note_id": note_id,
        "total_versions": db.query(func.count(NoteVersion.id))\
            .filter(NoteVersion.note_id == note_id).scalar(),
        "versions": [
            {
                "id": v.id,
                "version_number": v.version_number,
                "title": v.title,
                "content": v.content,
                "created_by": v.created_by,
                "created_at": v.created_at.isoformat() if v.created_at else None,
                "change_summary": v.change_summary,
            }
            for v in versions
        ]
    }


# IMPORTANT: Compare route must come BEFORE the generic /{version_number} route
# to avoid FastAPI trying to parse "compare" as an integer
@router.get("/notes/{note_id}/versions/compare")
def compare_note_versions(
    note_id: int,
    v1: int,
    v2: int,
    db: Session = Depends(get_db)
):
    """
    Compare two versions of a note.
    
    Returns a unified diff showing the changes between versions.
    """
    # Validate parameters
    if v1 <= 0 or v2 <= 0:
        raise HTTPException(status_code=422, detail="Version numbers must be positive integers")
    
    if v1 == v2:
        raise HTTPException(status_code=422, detail="Cannot compare a version with itself")
    
    # Get both versions
    version1 = db.query(NoteVersion)\
        .filter(
            NoteVersion.note_id == note_id,
            NoteVersion.version_number == v1
        )\
        .first()
    
    version2 = db.query(NoteVersion)\
        .filter(
            NoteVersion.note_id == note_id,
            NoteVersion.version_number == v2
        )\
        .first()
    
    if not version1:
        raise HTTPException(status_code=404, detail=f"Version {v1} not found")
    
    if not version2:
        raise HTTPException(status_code=404, detail=f"Version {v2} not found")
    
    # Generate diff
    content1 = version1.content or ""
    content2 = version2.content or ""
    
    diff_lines = list(difflib.unified_diff(
        content1.splitlines(keepends=True),
        content2.splitlines(keepends=True),
        fromfile=f"Version {v1}",
        tofile=f"Version {v2}",
        lineterm=''
    ))
    
    # Count changes
    additions = sum(1 for line in diff_lines if line.startswith('+') and not line.startswith('+++'))
    deletions = sum(1 for line in diff_lines if line.startswith('-') and not line.startswith('---'))
    
    return {
        "note_id": note_id,
        "version1": {
            "number": v1,
            "title": version1.title,
            "created_at": version1.created_at.isoformat() if version1.created_at else None,
        },
        "version2": {
            "number": v2,
            "title": version2.title,
            "created_at": version2.created_at.isoformat() if version2.created_at else None,
        },
        "diff": diff_lines,
        "stats": {
            "additions": additions,
            "deletions": deletions,
            "total_changes": additions + deletions
        }
    }

@router.get("/notes/{note_id}/versions/{version_number}")
def get_note_version(
    note_id: int,
    version_number: int,
    db: Session = Depends(get_db)
):
    """Get a specific version of a note."""
    version = db.query(NoteVersion)\
        .filter(
            NoteVersion.note_id == note_id,
            NoteVersion.version_number == version_number
        )\
        .first()
    
    if not version:
        raise HTTPException(status_code=404, detail="Version not found")
    
    return {
        "id": version.id,
        "note_id": version.note_id,
        "version_number": version.version_number,
        "title": version.title,
        "content": version.content,
        "created_by": version.created_by,
        "created_at": version.created_at.isoformat() if version.created_at else None,
        "change_summary": version.change_summary,
    }


@router.post("/notes/{note_id}/versions/{version_number}/restore")
def restore_note_version(
    note_id: int,
    version_number: int,
    db: Session = Depends(get_db)
):
    """
    Restore a note to a previous version.
    
    This creates a new version with the content from the specified version.
    """
    # Get the version to restore
    version = db.query(NoteVersion)\
        .filter(
            NoteVersion.note_id == note_id,
            NoteVersion.version_number == version_number
        )\
        .first()
    
    if not version:
        raise HTTPException(status_code=404, detail="Version not found")
    
    # Get the current note
    note = db.query(Note).filter(Note.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    
    # Create a version of the current state before restoring
    current_version = create_note_version(
        note, db, change_summary=f"Before restore to version {version_number}",
        protect_ids={version.id},
    )

    # Update the note with the restored content
    note.title = version.title
    note.content = version.content
    
    db.commit()
    db.refresh(note)
    
    return {
        "message": f"Note restored to version {version_number}",
        "note": {
            "id": note.id,
            "title": note.title,
            "content": note.content,
            "updated_at": note.updated_at.isoformat() if note.updated_at else None,
        },
        "new_version_number": current_version.version_number
    }



@router.delete("/notes/{note_id}/versions/{version_number}")
def delete_note_version(
    note_id: int,
    version_number: int,
    db: Session = Depends(get_db)
):
    """
    Delete a specific version of a note.
    
    Cannot delete the latest version.
    """
    # Get the version to delete
    version = db.query(NoteVersion)\
        .filter(
            NoteVersion.note_id == note_id,
            NoteVersion.version_number == version_number
        )\
        .first()
    
    if not version:
        raise HTTPException(status_code=404, detail="Version not found")
    
    # Check if this is the latest version
    max_version = db.query(func.max(NoteVersion.version_number))\
        .filter(NoteVersion.note_id == note_id).scalar()
    
    if version_number == max_version:
        raise HTTPException(
            status_code=400,
            detail="Cannot delete the latest version. Use restore to revert to an older version first."
        )
    
    db.delete(version)
    db.commit()
    
    return {"message": f"Version {version_number} deleted successfully"}


@router.delete("/notes/{note_id}/versions")
def delete_old_versions(
    note_id: int,
    keep: int = 1,
    db: Session = Depends(get_db)
):
    """
    Delete old versions of a note, keeping only the most recent N versions.
    
    Args:
        note_id: The note ID
        keep: Number of recent versions to keep (default: 1, minimum: 1)
    """
    # Verify note exists
    note = db.query(Note).filter(Note.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    
    # Ensure we keep at least 1 version
    if keep < 1:
        keep = 1
    
    # Get versions to delete (all except the most recent N)
    versions_to_delete = db.query(NoteVersion)\
        .filter(NoteVersion.note_id == note_id)\
        .order_by(desc(NoteVersion.version_number))\
        .offset(keep)\
        .all()
    
    deleted_count = len(versions_to_delete)
    
    for version in versions_to_delete:
        db.delete(version)
    
    db.commit()
    
    return {
        "message": f"Deleted {deleted_count} old version(s), kept {keep} most recent",
        "deleted_count": deleted_count,
        "kept_count": keep
    }


# Autosave fires every few seconds while typing; one history entry per window is plenty.
VERSION_THROTTLE = timedelta(seconds=90)
MAX_VERSIONS_PER_NOTE = 50


def _next_version_number_expr(note_id: int):
    """
    SQL expression for the note's next version number.

    Evaluated by the INSERT statement itself (INSERT ... (SELECT max+1)), so the
    read and the write are one statement and cannot interleave with another
    writer on the same database.
    """
    return (
        select(func.coalesce(func.max(NoteVersion.version_number), 0) + 1)
        .where(NoteVersion.note_id == note_id)
        .scalar_subquery()
    )


def add_note_version(db: Session, note_id: int, title: str, content: Optional[str],
                     created_by: str, change_summary: str) -> NoteVersion:
    """
    Insert a version with a freshly allocated version_number and flush it.

    There is no unique constraint on (note_id, version_number) yet, so the number
    is computed inside the INSERT. If a unique index is ever added and a concurrent
    writer still wins the number, the insert is retried once with a re-read number
    (inside a SAVEPOINT, so the caller's transaction survives).
    """
    for attempt in (1, 2):
        version = NoteVersion(
            note_id=note_id,
            version_number=_next_version_number_expr(note_id),
            title=title,
            content=content,
            created_by=created_by,
            change_summary=change_summary,
        )
        try:
            with db.begin_nested():
                db.add(version)
                db.flush()
            db.refresh(version)
            return version
        except IntegrityError:
            if attempt == 2:
                raise
    raise RuntimeError("unreachable")  # pragma: no cover


def create_note_version(note: Note, db: Session, change_summary: str = "Auto-saved version", created_by: str = "system",
                        protect_ids: Optional[Iterable[int]] = None):
    """
    Create a new version holding the note's CURRENT title/content.

    Call it before the note is modified so the previous state is preserved. The
    caller owns the transaction; nothing is committed here. Cleanup never deletes
    the new version nor any id in protect_ids (e.g. the version being restored).
    """
    version = add_note_version(db, note.id, note.title, note.content, created_by, change_summary)

    cleanup_old_versions(note.id, db, keep=MAX_VERSIONS_PER_NOTE, protect_ids={version.id, *(protect_ids or ())})

    return version


def snapshot_before_update(note: Note, new_title: str, new_content: Optional[str], db: Session,
                           replaces_other_edit: bool = False) -> Optional[NoteVersion]:
    """
    Snapshot the note's previous state ahead of an edit (called from update_note).

    Skipped when title and content are unchanged, when the latest version already
    holds this exact state, or when the latest version is younger than
    VERSION_THROTTLE (so autosave does not create a version per keystroke burst).

    The throttle does not apply when the edit loses something no version holds yet: the
    user replaces a newer text on purpose (``replaces_other_edit``, "Keep my version"),
    or a picture leaves the text (without a version it would be deleted).
    """
    if new_title == note.title and (new_content or "") == (note.content or ""):
        return None

    last = db.query(NoteVersion)\
        .filter(NoteVersion.note_id == note.id)\
        .order_by(desc(NoteVersion.version_number))\
        .first()
    if last:
        if (last.title, last.content or "") == (note.title, note.content or ""):
            return None
        # SQLite hands created_at back naive (stored as UTC by CURRENT_TIMESTAMP)
        created = last.created_at.replace(tzinfo=None) if last.created_at else None
        must_keep = replaces_other_edit or image_ids_in(note.content) - image_ids_in(new_content)
        if not must_keep and created and datetime.utcnow() - created < VERSION_THROTTLE:
            return None

    return create_note_version(note, db, change_summary="Before edit", created_by="user")


def cleanup_old_versions(note_id: int, db: Session, keep: int = MAX_VERSIONS_PER_NOTE,
                         protect_ids: Optional[Iterable[int]] = None):
    """
    Keep only the most recent N versions of a note, plus its first version.

    Deletes older versions to prevent database bloat. Versions whose id is in
    protect_ids are never deleted (they are in use by the caller).
    """
    protected = set(protect_ids or ())
    first_version = db.query(func.min(NoteVersion.version_number))\
        .filter(NoteVersion.note_id == note_id).scalar()
    versions_to_delete = db.query(NoteVersion)\
        .filter(NoteVersion.note_id == note_id)\
        .order_by(desc(NoteVersion.version_number))\
        .offset(keep)\
        .all()

    for version in versions_to_delete:
        if version.version_number != first_version and version.id not in protected:
            db.delete(version)
