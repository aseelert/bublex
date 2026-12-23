"""
First-start Setup API
=====================

Where should Bublex keep its database, and should it make backups? Asked once, while the installation is empty.
What happens is described in ``app/services/data_location.py``.

Endpoints:
    GET  /api/setup        - ``needed`` (ask now?), ``missing_folder`` (the chosen folder is not there, for example a drive
                             that is not connected), ``data`` (folder, database file, default folder, ``fixed_by``) and
                             ``backups`` (on/off, folder, time, retention).
    POST /api/setup/check  - Body ``{"data_folder": "...", "backup_folder": "..."}``: which folder would really be used, a
                             Bublex database that is already there, free space, ``error`` and ``warning``. Changes nothing.
    POST /api/setup        - Body ``{"confirm": true, "data_folder": "...", "use_existing": false, "backup_enabled": true,
                             "backup_folder": "..."}``. ``400`` when a folder cannot be used, ``409`` when the installation
                             has data or the folder holds a database and ``use_existing`` is not set. Nothing is changed then.
    POST /api/setup/retry  - Look again for the missing folder: ``{"found": true}`` when it is in use again.

    POST /api/setup/move/check - Body ``{"what": "everything|data|backups", "folder": "..."}``: what a move of a filled
                             installation would copy, what stays, free space, ``existing`` and ``error``. Changes nothing.
    POST /api/setup/move   - The same body plus ``"confirm": true`` and, when the folder holds a Bublex database,
                             ``"set_aside_existing": true``. Runs in the background (``app/services/data_move.py``): checked
                             copy, then the switch; the old files stay. ``409`` while another move, restore or update runs.
    GET  /api/setup/move   - The running or last move. Answers during the pause of a move too.

Not available through MCP: where the data lives is a person's decision. ``bublex_get_storage_info`` shows the result.

Related Files:
    - frontend/src/components/common/FirstStartSetup.tsx
    - frontend/src/components/settings/sections/MoveDataCard.tsx
"""
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.db_backup import BackupError
from app.services import data_location, data_move

router = APIRouter(prefix="/setup")


class CheckRequest(BaseModel):
    data_folder: Optional[str] = None
    backup_folder: Optional[str] = None


class MoveRequest(BaseModel):
    what: Literal["everything", "data", "backups"]
    folder: str
    confirm: bool = False
    set_aside_existing: bool = False


class SetupRequest(BaseModel):
    confirm: bool = False
    data_folder: Optional[str] = None
    use_existing: bool = False
    backup_enabled: bool = True
    backup_folder: Optional[str] = None


def _refuse(exc: Exception) -> HTTPException:
    return HTTPException(status_code=409 if isinstance(exc, data_location.SetupConflict) else 400, detail=str(exc))


@router.get("")
def get_setup():
    """Is the first-start question open, and which folders are in use."""
    return data_location.status()


@router.post("/check")
def check_folders(request: CheckRequest):
    """Look at the chosen folders without changing anything."""
    return {
        "data": data_location.check_data_folder(request.data_folder) if request.data_folder is not None else None,
        "backup": data_location.check_backup_folder(request.backup_folder) if request.backup_folder is not None else None,
    }


@router.post("")
def apply_setup(request: SetupRequest):
    """Use the chosen folders from now on (empty installation only)."""
    if not request.confirm:
        raise HTTPException(status_code=400, detail="Send confirm=true to apply the setup")
    try:
        return data_location.apply(request.data_folder, request.use_existing, request.backup_enabled, request.backup_folder)
    except (data_location.SetupError, BackupError) as exc:
        raise _refuse(exc)


@router.post("/retry")
def retry_missing_folder():
    """Look again for a data folder that was not there at the start."""
    try:
        return {"found": data_location.retry_missing()}
    except (data_location.SetupError, BackupError) as exc:
        raise _refuse(exc)


@router.post("/move/check")
def check_move(request: MoveRequest):
    """What a move to this folder would do: size, free space, what stays. Changes nothing."""
    return data_move.plan(request.what, request.folder)


@router.post("/move")
def start_move(request: MoveRequest):
    """Copy, check and switch in the background. The old files stay."""
    if not request.confirm:
        raise HTTPException(status_code=400, detail="Send confirm=true to start the move")
    try:
        return data_move.start(request.what, request.folder, request.set_aside_existing)
    except (data_location.SetupError, BackupError) as exc:
        raise _refuse(exc)


@router.get("/move")
def get_move():
    """The running or last move: ``state`` idle, running, done or failed."""
    return data_move.state()
