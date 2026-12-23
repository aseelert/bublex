"""
Backup Settings API Endpoints
==============================

REST API endpoints for managing backup configuration.

Purpose:
    Allows users to configure automated backup settings including schedule,
    directory location, and retention policy. Uses a singleton pattern (id=1)
    for single-user mode.

Endpoints:
    GET  /api/backup-settings     - Get current backup settings
    PUT  /api/backup-settings     - Update backup settings
    POST /api/backup-settings/run - Manually trigger a backup (consistent, verified SQLite snapshot)
    GET  /api/backup-settings/list-backups?verify=  - Backup files and safety copies (encrypted flag, integrity status)
    POST /api/backup-settings/verify   - Check one backup file (decrypts encrypted ones with a passphrase)
    POST /api/backup-settings/restore  - Restore the database from a backup (BL-039, flag ``backup_restore``)
    GET  /api/backup-settings/restore/status - Restore running? plus the report of the last restore
    PUT  /api/backup-settings/encryption - Switch encryption of new backups on/off, set the passphrase (flag ``backup_encryption``)

Backup Settings Fields:
    - backup_enabled: Boolean to enable/disable automated backups
    - backup_directory: Path to backup directory (absolute or relative)
    - backup_time: Time of day to run backup (HH:MM format, 24-hour)
    - retention_days: Number of days to keep backups
    - last_backup_at: Timestamp of last successful backup
    - encrypt_backups: new backup files are encrypted (``*.db.enc``); plus read-only ``key_configured`` /
      ``key_source`` (``file`` or ``env``), ``encryption_available`` and ``restore_enabled`` (feature flags).
      The passphrase is accepted by PUT /encryption and POST /restore and is never returned or logged.

Singleton Pattern:
    Only one row exists in the database (id=1). If no row exists,
    GET creates one with default values from config.py.

Related Files:
    - app/models/backup_settings.py: BackupSettings model
    - backend/scripts/backup_databases.py: Backup execution script
    - app/config.py: Default backup configuration
    - frontend/src/components/SettingsPage.tsx: Backup settings UI
"""
import logging
import os
from typing import Optional, List
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy.orm import Session

from app.database import get_db
from app.db_backup import BackupError, resolve_sqlite_path
from app.features import is_enabled
from app.services import backup_service, restore_service
from app.models.backup_settings import BackupSettings as BackupSettingsModel
from app import config
from app.config import BACKUP_RETENTION_DAYS, BACKUP_TIME

router = APIRouter()
logger = logging.getLogger(__name__)


class BackupSettingsResponse(BaseModel):
    """Backup settings response schema."""
    backup_enabled: bool
    backup_directory: str
    backup_time: str
    retention_days: int
    last_backup_at: Optional[datetime] = None
    # BL-039: encryption of new backups and restore from the UI. Never contains the passphrase.
    encrypt_backups: bool = False
    key_configured: bool = False
    key_source: Optional[str] = None  # "file" | "env" | None
    key_file: Optional[str] = None
    encryption_available: bool = False  # feature flag backup_encryption
    restore_enabled: bool = True  # feature flag backup_restore

    model_config = ConfigDict(from_attributes=True)


class BackupSettingsUpdate(BaseModel):
    """Backup settings update schema."""
    backup_enabled: Optional[bool] = None
    backup_directory: Optional[str] = None
    backup_time: Optional[str] = None
    retention_days: Optional[int] = None

    @field_validator('backup_time')
    @classmethod
    def validate_time_format(cls, v: Optional[str]) -> Optional[str]:
        """Validate time format is HH:MM."""
        if v is None:
            return v
        try:
            parts = v.split(':')
            if len(parts) != 2:
                raise ValueError('Time must be in HH:MM format')
            hour, minute = int(parts[0]), int(parts[1])
            if not (0 <= hour <= 23 and 0 <= minute <= 59):
                raise ValueError('Invalid time values')
            return v
        except (ValueError, AttributeError):
            raise ValueError('Time must be in HH:MM format (24-hour)')

    @field_validator('retention_days')
    @classmethod
    def validate_retention_days(cls, v: Optional[int]) -> Optional[int]:
        """Validate retention days is positive."""
        if v is not None and v < 1:
            raise ValueError('Retention days must be at least 1')
        return v


class BackupRunResponse(BaseModel):
    """Response for manual backup execution."""
    success: bool
    message: str
    sqlite_backup: Optional[str] = None
    milvus_backup: Optional[str] = None


def _settings_row(db: Session) -> BackupSettingsModel:
    """The singleton settings row, created with the config defaults when missing."""
    settings = db.query(BackupSettingsModel).filter(BackupSettingsModel.id == 1).first()
    if not settings:
        settings = BackupSettingsModel(
            id=1,
            backup_enabled=True,
            backup_directory=config.BACKUP_DIR,
            backup_time=BACKUP_TIME,
            retention_days=BACKUP_RETENTION_DAYS,
            last_backup_at=None,
        )
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return settings


def _response(settings: BackupSettingsModel, db: Session, directory: Optional[str] = None) -> BackupSettingsResponse:
    key = backup_service.key_status()
    return BackupSettingsResponse(
        backup_enabled=settings.backup_enabled,
        backup_directory=directory if directory is not None else settings.backup_directory,
        backup_time=settings.backup_time,
        retention_days=settings.retention_days,
        last_backup_at=settings.last_backup_at,
        encrypt_backups=bool(settings.encrypt_backups),
        key_configured=key["configured"],
        key_source=key["source"],
        key_file=backup_service.key_file_path() if key["source"] != "env" else None,
        encryption_available=is_enabled(db, "backup_encryption"),
        restore_enabled=is_enabled(db, "backup_restore"),
    )


@router.get("/backup-settings", response_model=BackupSettingsResponse)
def get_backup_settings(db: Session = Depends(get_db)):
    """Get backup settings. Creates default if not exists."""
    # Use singleton pattern (id=1)
    settings = db.query(BackupSettingsModel).filter(BackupSettingsModel.id == 1).first()
    
    if not settings:
        # Create default settings from config
        settings = BackupSettingsModel(
            id=1,
            backup_enabled=True,
            backup_directory=config.BACKUP_DIR,
            backup_time=BACKUP_TIME,
            retention_days=BACKUP_RETENTION_DAYS,
            last_backup_at=None
        )
        db.add(settings)
        db.commit()
        db.refresh(settings)
    
    # Resolve to absolute path for display
    backup_dir = settings.backup_directory
    if not os.path.isabs(backup_dir):
        api_dir = os.path.dirname(os.path.abspath(__file__))  # backend/app/api
        app_dir = os.path.dirname(api_dir)  # backend/app
        backend_dir = os.path.dirname(app_dir)  # backend
        project_root = os.path.dirname(backend_dir)  # project root
        backup_dir = os.path.abspath(os.path.join(project_root, backup_dir))
    
    return _response(settings, db, backup_dir)


@router.put("/backup-settings", response_model=BackupSettingsResponse)
def update_backup_settings(
    update: BackupSettingsUpdate,
    db: Session = Depends(get_db),
):
    """Update backup settings."""
    from app import container

    problem = container.backup_dir_problem(update.backup_directory)
    if problem:  # in a container only the mounted backup folder survives
        raise HTTPException(status_code=400, detail=problem)
    # Use singleton pattern (id=1)
    settings = db.query(BackupSettingsModel).filter(BackupSettingsModel.id == 1).first()
    
    if not settings:
        settings = BackupSettingsModel(
            id=1,
            backup_enabled=update.backup_enabled if update.backup_enabled is not None else True,
            backup_directory=update.backup_directory if update.backup_directory is not None else config.BACKUP_DIR,
            backup_time=update.backup_time if update.backup_time is not None else BACKUP_TIME,
            retention_days=update.retention_days if update.retention_days is not None else BACKUP_RETENTION_DAYS,
            last_backup_at=None
        )
        db.add(settings)
    else:
        if update.backup_enabled is not None:
            settings.backup_enabled = update.backup_enabled
        if update.backup_directory is not None:
            settings.backup_directory = update.backup_directory
        if update.backup_time is not None:
            settings.backup_time = update.backup_time
        if update.retention_days is not None:
            settings.retention_days = update.retention_days
    
    db.commit()
    db.refresh(settings)
    
    return _response(settings, db)


@router.post("/backup-settings/run", response_model=BackupRunResponse)
def run_backup_now(db: Session = Depends(get_db)):
    """Manually trigger a backup now."""
    try:
        # Import here to avoid circular dependencies
        from scripts.backup_databases import run_backup
        from app.db_backup import resolve_milvus_path
        
        # Get current settings
        settings = db.query(BackupSettingsModel).filter(BackupSettingsModel.id == 1).first()
        if not settings:
            settings = BackupSettingsModel(
                id=1,
                backup_enabled=True,
                backup_directory=config.BACKUP_DIR,
                backup_time=BACKUP_TIME,
                retention_days=BACKUP_RETENTION_DAYS
            )
            db.add(settings)
            db.commit()
            db.refresh(settings)
        
        # Run backup with user's configured settings
        sqlite_backup, milvus_backup = run_backup(
            backup_dir=settings.backup_directory,
            retention_days=settings.retention_days,
            sqlite_path=resolve_sqlite_path(),  # same file the app engine uses (DATABASE_URL)
            milvus_path=resolve_milvus_path(),
            encrypt=bool(settings.encrypt_backups),
        )
        
        if not sqlite_backup:
            # The SQLite backup is the one that matters; a failed (or failed-verification) backup
            # is reported as a failure and does not move "last backup".
            hint = (
                " Encryption is switched on: check that a passphrase is stored (Settings, Backup & Scheduler)."
                if settings.encrypt_backups and not backup_service.key_status()["configured"]
                else ""
            )
            return BackupRunResponse(
                success=False,
                message="Backup failed: the SQLite backup could not be created or did not pass verification. "
                        "Existing backups were kept; see the backend log for details." + hint,
                milvus_backup=milvus_backup
            )

        # Update last backup time
        settings.last_backup_at = datetime.now()
        db.commit()

        message = "Backup completed successfully"
        from app.services import vector_store

        if not milvus_backup and vector_store.enabled():  # off (#114): the vector file is left out on purpose, no note
            message += " (the vector store backup was skipped; it can be rebuilt from SQLite)"
        return BackupRunResponse(
            success=True,
            message=message,
            sqlite_backup=sqlite_backup,
            milvus_backup=milvus_backup
        )

    except Exception as e:
        return BackupRunResponse(
            success=False,
            message=f"Backup failed: {str(e)}"
        )


class BackupFileInfo(BaseModel):
    """Backup file information schema."""
    filename: str
    filepath: str
    size_bytes: int
    size_formatted: str
    created_at: datetime
    database_type: str  # 'sqlite', 'milvus' or 'files' (attachment folder archive)
    encrypted: bool = False
    # ok / failed (plain SQLite, when verify=true) / encrypted (needs the passphrase to check) / unchecked
    integrity: str = "unchecked"
    integrity_detail: Optional[str] = None
    source: str = "backup"  # 'backup' (backup directory) or 'safety' (copy saved by an earlier restore)
    restorable: bool = True


def _backup_context(db: Session):
    settings = _settings_row(db)
    return settings, backup_service.resolve_backup_dir(settings.backup_directory), resolve_sqlite_path()


class BackupFolderStatus(BaseModel):
    path: str
    exists: bool
    readable: bool
    writable: bool
    error: Optional[str] = None
    hint: Optional[str] = None


@router.get("/backup-settings/folder-status", response_model=BackupFolderStatus)
def backup_folder_status(db: Session = Depends(get_db)):
    """Can the backend see and write the backup folder? An empty list is often a macOS privacy block
    (cloud storage such as Box or OneDrive, a removable drive): the backend process then may not read it."""
    _, backup_dir, _ = _backup_context(db)
    exists = os.path.isdir(backup_dir)
    readable = writable = False
    error = None
    if exists:
        try:
            os.listdir(backup_dir)
            readable = True
        except OSError as exc:
            error = exc.strerror or str(exc)
        writable = os.access(backup_dir, os.W_OK) and readable
    hint = None
    if exists and not readable:
        hint = ("macOS does not let the Bublex backend open this folder. Start Bublex from the Bublex app (menu bar "
                "> Restart Bublex) or from your own Terminal and allow access to the folder when macOS asks, or give "
                "the app or Terminal access in System Settings > Privacy & Security > Files and Folders / Full Disk Access. "
                "Until then backups to this folder may fail too.")
    elif not exists:
        hint = "The folder does not exist (yet). The next backup creates it, or pick another folder."
    return BackupFolderStatus(path=backup_dir, exists=exists, readable=readable, writable=writable, error=error, hint=hint)


@router.get("/backup-settings/list-backups", response_model=List[BackupFileInfo])
def list_available_backups(verify: bool = False, db: Session = Depends(get_db)):
    """
    List the backup files in the backup directory and the safety copies earlier restores saved.

    ``verify=true`` runs ``PRAGMA integrity_check`` on every plain SQLite backup (cached per file
    version); encrypted backups report ``integrity: "encrypted"`` and are checked with
    ``POST /backup-settings/verify``.
    """
    try:
        _, backup_dir, live_path = _backup_context(db)
        return backup_service.list_backups(backup_dir, live_path, verify=verify)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error listing backups: {str(e)}")


class BackupFileRequest(BaseModel):
    filename: str
    source: str = "backup"  # 'backup' or 'safety'
    # Only used to decrypt; never logged or returned. Empty = use the stored key.
    passphrase: Optional[str] = None


class BackupVerifyResponse(BaseModel):
    ok: bool
    encrypted: bool
    message: str


def _locate(db: Session, request: BackupFileRequest) -> str:
    _, backup_dir, live_path = _backup_context(db)
    try:
        return backup_service.resolve_backup_file(request.filename, request.source, backup_dir, live_path)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Backup file not found")
    except BackupError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/backup-settings/verify", response_model=BackupVerifyResponse)
def verify_backup_file(request: BackupFileRequest, db: Session = Depends(get_db)):
    """Check one backup: integrity_check for plain files; authenticate and open encrypted ones with the passphrase."""
    path = _locate(db, request)
    return backup_service.verify_backup(path, request.passphrase)


class RestoreRequest(BackupFileRequest):
    confirm: bool = False


class RestoreReport(BaseModel):
    success: bool
    restored_from: str
    encrypted: bool
    safety_copy: Optional[str] = None
    safety_copy_name: Optional[str] = None
    before: dict
    backup_contents: dict
    after: dict
    notes_queued_for_reindex: int
    verification: Optional[dict] = None
    steps: List[str]
    started_at: str
    finished_at: str
    undo: Optional[str] = None


class RestoreStatus(BaseModel):
    in_progress: bool
    last_report: Optional[RestoreReport] = None


@router.get("/backup-settings/restore/status", response_model=RestoreStatus)
def restore_status():
    """Whether a restore is running and what the last restore in this backend run did."""
    return {"in_progress": restore_service.is_restoring(), "last_report": restore_service.last_report()}


@router.get("/backup-settings/restore/verify")
def verify_restore(db: Session = Depends(get_db)):
    """Is the database whole and does the search index agree with it? integrity_check plus the note counts of the database
    against the search index (indexed / waiting / vectors present / vectors of notes that are gone). Read-only; run it after a
    restore, and again once the re-index has caught up (``status`` ok)."""
    from app.services.doctor import verify_consistency

    return verify_consistency(db)


@router.post("/backup-settings/restore", response_model=RestoreReport)
def restore_backup_now(request: RestoreRequest, db: Session = Depends(get_db)):
    """
    Replace the database with a backup, with the app running.

    Requires ``confirm: true``. The backup is verified first (and decrypted when encrypted), the current
    database is saved as a safety copy, the swap is atomic, migrations bring an older backup up to date
    and the search index is re-queued. If anything after the swap fails the safety copy is put back.
    Restoring cannot be done through MCP on purpose.
    """
    if not is_enabled(db, "backup_restore"):
        raise HTTPException(status_code=403, detail="Restore from the UI is switched off (Settings, Admin, Features). Use scripts/restore_database.py instead.")
    if not request.confirm:
        raise HTTPException(status_code=400, detail="Restoring replaces the current database: send confirm=true to proceed")
    path = _locate(db, request)
    from app.database import engine

    passphrase = request.passphrase or (backup_service.load_passphrase()[0] if path.endswith(backup_service.ENCRYPTED_SUFFIX) else None)
    db.close()  # release this request's connection before the file is swapped
    try:
        return restore_service.restore_backup(path, resolve_sqlite_path(), engine, passphrase=passphrase)
    except restore_service.RestoreFailed as exc:
        logger.error("Restore failed: %s", exc)
        raise HTTPException(status_code=500, detail=str(exc))
    except BackupError as exc:
        # nothing was changed (bad backup, wrong passphrase, no space, already running)
        raise HTTPException(status_code=400, detail=f"Nothing was changed: {exc}")


class EncryptionUpdate(BaseModel):
    enabled: bool
    # Plain str: length is checked in the handler so a validation error never echoes the passphrase back.
    passphrase: Optional[str] = None
    replace_key: bool = False


@router.put("/backup-settings/encryption", response_model=BackupSettingsResponse)
def update_backup_encryption(update: EncryptionUpdate, db: Session = Depends(get_db)):
    """
    Switch encryption of new backup files on or off and optionally store the passphrase.

    The passphrase is written to the key file (mode 0600, outside the backup directory) and never returned.
    Switching off keeps the key (older encrypted backups still need it). Replacing a different stored
    passphrase needs ``replace_key: true``.
    """
    if not is_enabled(db, "backup_encryption"):
        raise HTTPException(status_code=403, detail="Encrypted backups are switched off (Settings, Admin, Features)")
    settings = _settings_row(db)
    backup_dir = backup_service.resolve_backup_dir(settings.backup_directory)
    try:
        if update.passphrase:
            backup_service.save_key_file(update.passphrase, backup_dir, replace=update.replace_key)
        if update.enabled and not backup_service.key_status()["configured"]:
            raise BackupError("set a passphrase first: encrypted backups need one")
    except BackupError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    settings.encrypt_backups = bool(update.enabled)
    db.commit()
    db.refresh(settings)
    return _response(settings, db)
