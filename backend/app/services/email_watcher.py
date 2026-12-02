"""
Email folder watcher (optional, feature flag ``email_watcher``, default OFF)
===========================================================================

Every few minutes (and on "Run now" in Settings → Email capture) the ``*.eml`` files directly
inside the configured folder are imported into the configured account (or the default account).

* Imported and duplicate files are moved to ``<folder>/processed/``, files that could not be
  imported to ``<folder>/failed/`` (with the reason in the summary), so nothing is retried forever
  and nothing is deleted.
* Contact matches are *not* assigned automatically: the note is created without assignees and the
  suggestions are counted in the summary.
* Symbolic links and files above the size limit are skipped; only the top level of the folder is read.
* Activities: with personal sources on, an e-mail whose body or .json attachment holds activities JSON (e.g. a
  weekly summary sent by Copilot), and a ``.json`` / ``.txt`` file with such JSON, are imported as activities
  (``activity_import``, the same rules as Paste JSON) instead of becoming an e-mail note. While a sync is
  running the file waits for the next run.
* The summary of the last run (counts and one line per file) is stored in
  ``email_capture_settings.last_run_summary`` and shown in Settings.
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from sqlalchemy.orm import Session

from app.features import is_enabled
from app.models.account import Account as AccountModel
from app.models.email_capture import EmailCaptureSettings
from app.services import email_capture
from app.services.email_capture import EmailCaptureError, Limits

logger = logging.getLogger(__name__)

MAX_FILES_PER_RUN = 50
_run_lock = threading.Lock()


def get_settings(db: Session) -> EmailCaptureSettings:
    settings = db.query(EmailCaptureSettings).filter(EmailCaptureSettings.id == 1).first()
    if not settings:
        settings = EmailCaptureSettings(id=1)
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return settings


def check_folder(path: str) -> Path:
    """Validate a folder for the watcher: absolute, existing, readable and writable. Raises ValueError."""
    if not path or not path.strip():
        raise ValueError("The folder is empty.")
    folder = Path(os.path.expanduser(path.strip()))
    if not folder.is_absolute():
        raise ValueError("Use an absolute folder path.")
    if not folder.is_dir():
        raise ValueError(f"'{folder}' is not an existing folder.")
    if not os.access(folder, os.R_OK | os.W_OK | os.X_OK):
        raise ValueError(f"Bublex cannot read and write in '{folder}'.")
    return folder


def _move(file: Path, target_dir: Path) -> None:
    target_dir.mkdir(exist_ok=True)
    target = target_dir / file.name
    counter = 1
    while target.exists():
        target = target_dir / f"{file.stem}-{counter}{file.suffix}"
        counter += 1
    shutil.move(str(file), str(target))


def status(db: Session) -> Dict[str, Any]:
    settings = get_settings(db)
    summary = None
    if settings.last_run_summary:
        try:
            summary = json.loads(settings.last_run_summary)
        except ValueError:
            summary = None
    folder_problem = None
    if settings.watch_folder:
        try:
            check_folder(settings.watch_folder)
        except ValueError as exc:
            folder_problem = str(exc)
    return {
        "capture_enabled": is_enabled(db, "email_capture"),
        "watcher_enabled": is_enabled(db, "email_watcher"),
        "watch_folder": settings.watch_folder,
        "folder_problem": folder_problem,
        "default_account_id": settings.default_account_id,
        "last_run_at": settings.last_run_at.isoformat() if settings.last_run_at else None,
        "last_run_summary": summary,
        "recent": email_capture.recent_captures(db, 10),
    }


def run_once(db: Session, *, force: bool = False) -> Dict[str, Any]:
    """Process the folder once. ``force`` (manual "Run now") ignores the watcher flag but not the capture flag."""
    if not is_enabled(db, "email_capture"):
        return {"ran": False, "reason": "Email capture is switched off (Settings → Admin)."}
    if not force and not is_enabled(db, "email_watcher"):
        return {"ran": False, "reason": "The folder watcher is switched off."}
    settings = get_settings(db)
    if not settings.watch_folder:
        return {"ran": False, "reason": "No folder is configured."}
    try:
        folder = check_folder(settings.watch_folder)
    except ValueError as exc:
        return {"ran": False, "reason": str(exc)}
    if not _run_lock.acquire(blocking=False):
        return {"ran": False, "reason": "A run is already in progress."}
    try:
        account_id: Optional[int] = settings.default_account_id
        if account_id and not db.query(AccountModel.id).filter(AccountModel.id == account_id).first():
            account_id = None
        limits = Limits()
        summary: Dict[str, Any] = {"imported": 0, "duplicates": 0, "failed": 0, "suggestions": 0, "activities": 0, "items": []}
        activities_on = is_enabled(db, "personal_sources")
        suffixes = {".eml", ".json", ".txt"} if activities_on else {".eml"}
        files = sorted(p for p in folder.iterdir() if p.suffix.lower() in suffixes and p.is_file() and not p.is_symlink())
        for file in files[:MAX_FILES_PER_RUN]:
            item: Dict[str, Any] = {"file": file.name}
            try:
                if file.stat().st_size > limits.message:
                    raise EmailCaptureError(f"larger than {limits.message // (1024 * 1024)} MB")
                raw = file.read_bytes()
                found = _activities_in(file, raw, limits) if activities_on else None
                if found is not None or file.suffix.lower() != ".eml":
                    if found is None:
                        raise EmailCaptureError("no activities JSON in this file")
                    if not _import_activities(db, found, item, summary):
                        continue  # a sync is running: the file stays for the next run
                    _move(file, folder / "processed")
                    summary["items"].append(item)
                    continue
                result = email_capture.import_email(db, raw, account_id=account_id, source="watcher", filename=file.name)
                if result["duplicate"]:
                    summary["duplicates"] += 1
                    item.update(status="duplicate", note_id=result["note"]["note_id"])
                else:
                    summary["imported"] += 1
                    found = len(result["suggestions"]["customers"]) + len(result["suggestions"]["people"])
                    summary["suggestions"] += found
                    item.update(status="imported", note_id=result["note"]["note_id"], title=result["note"]["title"], suggestions=found)
                _move(file, folder / "processed")
            except Exception as exc:  # noqa: BLE001 - one bad file must not stop the run
                db.rollback()
                logger.warning("Email watcher: %s failed: %s", file.name, exc)
                summary["failed"] += 1
                item.update(status="failed", error=str(exc)[:300])
                try:
                    _move(file, folder / "failed")
                except OSError as move_exc:
                    item["error"] += f" (could not move the file: {move_exc})"
            summary["items"].append(item)
        summary["remaining"] = max(0, len(files) - MAX_FILES_PER_RUN)
        settings = get_settings(db)
        settings.last_run_at = datetime.now(timezone.utc)
        settings.last_run_summary = json.dumps(summary)
        db.commit()
        return {"ran": True, **summary}
    finally:
        _run_lock.release()


def _activities_in(file: Path, raw: bytes, limits: "Limits") -> Optional[str]:
    """Activities JSON in an e-mail (body, then .json/.txt attachments) or in a .json/.txt file, else None."""
    from app.services.activity_import import activities_json

    if file.suffix.lower() != ".eml":
        return activities_json(raw.decode("utf-8-sig", errors="replace"))
    parsed = email_capture.parse_email(raw, limits=limits)
    found = activities_json(parsed.body)
    for att in parsed.attachments:
        if found:
            break
        if att.filename.lower().endswith((".json", ".txt")) and len(att.data) <= 2 * 1024 * 1024:
            found = activities_json(att.data.decode("utf-8-sig", errors="replace"))
    return found


def _import_activities(db: Session, text: str, item: Dict[str, Any], summary: Dict[str, Any]) -> bool:
    """Import activities JSON; False when a sync holds the lock (try again next run). Rejected entries are
    reported, not retried."""
    from app.api.personal_sources import build_sync_config
    from app.services.activity_import import run_import
    from app.services.personal_sources_sync import SyncBusy

    try:
        result = run_import(db, text, dry_run=False, config=build_sync_config(db))
    except SyncBusy:
        item.update(status="waiting", error="a sync is running; tried again on the next run")
        summary["items"].append(item)
        return False
    if not result.get("ok"):
        raise EmailCaptureError(result.get("error") or "the activities could not be read")
    summary["activities"] += result.get("imported", 0)
    item.update(status="activities", imported=result.get("imported", 0), rejected=result.get("rejected", 0),
                ignored=result.get("ignored", []))
    return True


def run_scheduled() -> None:
    """Scheduler entry point: never raises."""
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        if is_enabled(db, "email_watcher") and is_enabled(db, "email_capture"):
            result = run_once(db)
            if result.get("ran") and (result["imported"] or result["failed"] or result["duplicates"]):
                logger.info("Email watcher: %s imported, %s duplicates, %s failed", result["imported"], result["duplicates"], result["failed"])
    except Exception as exc:  # noqa: BLE001
        logger.error("Email watcher failed: %s", exc, exc_info=True)
    finally:
        db.close()
