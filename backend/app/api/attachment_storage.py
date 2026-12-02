"""
Attachment storage API
======================

Where the bytes of attachments (images, files) are kept: inside the database (default) or in a folder.
Backups include the folder as ``files_YYYY-MM-DD.zip`` next to ``notes_YYYY-MM-DD.db`` (see scripts/backup_databases.py).

Endpoints:
    GET  /api/attachment-storage        - setting, folder, counts and bytes per place, missing files, running move
    PUT  /api/attachment-storage        - {storage: database|folder, folder?}; new uploads follow it. 400 for an unwritable
                                          folder, 409 when the folder is changed while attachments are stored in it
    POST /api/attachment-storage/move   - {direction: to_folder|to_database}; takes a database backup first, then moves
                                          file by file (copy, verify, switch), in the background; 409 when one is running
    GET  /api/attachment-storage/move   - progress of the current or last move
    GET  /api/attachment-storage/orphans - files in the folder that no attachment points at (report only)

Related Files: app/services/attachment_store.py, app/models/note_image.py, MCP tools
bublex_get_attachment_storage / bublex_update_attachment_storage.
"""
from typing import Any, Dict, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import attachment_store

router = APIRouter(prefix="/api/attachment-storage", tags=["attachment-storage"])


class StorageUpdate(BaseModel):
    storage: Optional[Literal["database", "folder"]] = None
    folder: Optional[str] = None  # "" = back to the default folder


class MoveRequest(BaseModel):
    direction: Literal["to_folder", "to_database"]


@router.get("")
def get_attachment_storage(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return attachment_store.status(db.get_bind())


@router.put("")
def update_attachment_storage(body: StorageUpdate, db: Session = Depends(get_db)) -> Dict[str, Any]:
    engine = db.get_bind()
    try:
        # a folder change is a 409 when files live in the old folder; any other invalid value is a 400
        current = attachment_store.status(engine)
        if body.folder is not None and current["in_folder"]:
            import os
            requested = os.path.abspath(os.path.expanduser(body.folder.strip())) if body.folder.strip() else attachment_store.default_folder(engine)
            if requested != current["folder"]:
                raise HTTPException(status_code=409, detail="Attachments are stored in the current folder: move them back into the database first.")
        return attachment_store.set_settings(engine, body.storage, body.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/move")
def move_attachments(body: MoveRequest, db: Session = Depends(get_db)) -> Dict[str, Any]:
    if attachment_store.move_state().get("state") in ("backing_up", "running"):
        raise HTTPException(status_code=409, detail="A move is already running.")
    try:
        return attachment_store.start_move(db.get_bind(), body.direction)
    except ValueError as exc:
        raise HTTPException(status_code=409 if "already running" in str(exc) else 500, detail=str(exc))


@router.get("/move")
def get_move_progress() -> Dict[str, Any]:
    return attachment_store.move_state()


@router.get("/orphans")
def get_orphans(db: Session = Depends(get_db)) -> Dict[str, Any]:
    files = attachment_store.orphan_files(db.get_bind())
    return {"count": len(files), "files": files[:200]}
