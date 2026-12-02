"""
Scheduled sync of the personal sources
======================================

Runs inside Bublex's scheduler loop (main.py), so no cron or launchd job is needed. The schedule lives in the
personal sources configuration:

    "schedule": {"enabled": true, "day": "monday", "time": "06:00"}      # day: monday..sunday, or "daily"

``run_if_due()`` is called every 15 minutes. It runs when the last scheduled time has passed and no run has
happened since, so a run that was missed (Mac asleep, Bublex not running) is caught up at the next check.

Optional ``pre_sync_commands`` (a list of shell commands, e.g. a script that refreshes a wiki) run first, one after
the other, each with a time limit. They can only be set by editing the settings file, never through the API, so a
web page cannot make Bublex run commands. The result of the last run is kept in personal_sources_schedule.json.
"""
from __future__ import annotations

import json
import logging
import subprocess
import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)
DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
COMMAND_TIMEOUT = 4 * 3600
_lock = threading.Lock()


def last_slot(schedule: Dict[str, Any], now: datetime) -> Optional[datetime]:
    """The most recent scheduled time at or before ``now`` (None if the schedule is invalid)."""
    try:
        hh, mm = (int(x) for x in str(schedule.get("time") or "06:00").split(":"))
    except ValueError:
        return None
    day = str(schedule.get("day") or "monday").lower()
    slot = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
    if day == "daily":
        return slot if slot <= now else slot - timedelta(days=1)
    if day not in DAYS:
        return None
    slot -= timedelta(days=(now.weekday() - DAYS.index(day)) % 7)
    return slot if slot <= now else slot - timedelta(days=7)


def next_slot(schedule: Dict[str, Any], now: datetime) -> Optional[datetime]:
    last = last_slot(schedule, now)
    if last is None:
        return None
    return last + (timedelta(days=1) if str(schedule.get("day")).lower() == "daily" else timedelta(days=7))


def status_path(config_file: Path) -> Path:
    return config_file.with_name("personal_sources_schedule.json")


def load_status(config_file: Path) -> Dict[str, Any]:
    try:
        return json.loads(status_path(config_file).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_status(config_file: Path, data: Dict[str, Any]) -> None:
    p = status_path(config_file)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")


def is_due(schedule: Dict[str, Any], status: Dict[str, Any], now: datetime) -> bool:
    if not schedule.get("enabled"):
        return False
    slot = last_slot(schedule, now)
    if slot is None:
        return False
    last = status.get("last_started")
    return not last or datetime.fromisoformat(last) < slot


def run_now(trigger: str = "manual", locked: bool = False) -> Dict[str, Any]:
    """Pre-sync commands (from the settings file only), then the sync of every enabled source. One run at a time.
    ``locked``: the caller already holds ``_lock`` (the API takes it before starting the thread)."""
    from app.api.personal_sources import build_sync_config, config_path
    from app.database import SessionLocal
    from app.features import is_enabled
    from app.services.personal_sources_sync import SyncBusy, run_sync

    if not locked and not _lock.acquire(blocking=False):
        return {"ok": False, "error": "A sync is already running."}
    result: Dict[str, Any] = {"ok": True, "trigger": trigger, "commands": []}
    cfg_file = None
    try:
        cfg_file = config_path()
        status = load_status(cfg_file)
        status.update({"last_started": datetime.now().isoformat(timespec="seconds"), "running": True, "trigger": trigger})
        save_status(cfg_file, status)
        from app.api.personal_sources import load_config

        for cmd in load_config().get("pre_sync_commands") or []:
            t0 = datetime.now()
            try:
                p = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=COMMAND_TIMEOUT)
                ok = p.returncode == 0
                tail = (p.stdout or "")[-300:] if ok else (p.stderr or p.stdout or "")[-300:]
            except subprocess.TimeoutExpired:
                ok, tail = False, f"stopped after {COMMAND_TIMEOUT // 3600} h"
            result["commands"].append({"command": cmd[:120], "ok": ok, "seconds": int((datetime.now() - t0).total_seconds()), "tail": tail})
            logger.info("personal sources: pre-sync command %s (%s)", "ok" if ok else "failed", cmd[:80])
        db = SessionLocal()
        try:
            if not is_enabled(db, "personal_sources"):
                result.update(ok=False, error="Personal sources are switched off.")
            else:
                try:
                    rep = run_sync(db, build_sync_config(db), None, dry_run=False)
                except SyncBusy as exc:
                    result.update(ok=False, error=str(exc))
                else:
                    result["sync"] = {k: rep.get(k) for k in ("created", "updated", "kept", "monday")}
                    result["sync"]["skipped_accounts"] = len(rep.get("skipped") or [])
                    result["sync"]["errors"] = len(rep.get("errors") or [])
        finally:
            db.close()
    except Exception as exc:  # a failed run is reported, never raised into the scheduler thread
        logger.error("personal sources: scheduled sync failed: %s", exc, exc_info=True)
        result.update(ok=False, error=str(exc)[:300])
    finally:
        try:
            if cfg_file is not None:
                status = load_status(cfg_file)
                status.update({"running": False, "last_finished": datetime.now().isoformat(timespec="seconds"), "last_result": result})
                save_status(cfg_file, status)
        except OSError as exc:  # the status file is informational; never let it keep the lock or crash the thread
            logger.error("personal sources: could not save the sync status: %s", exc)
        finally:
            _lock.release()
    return result


def start_in_background(trigger: str) -> bool:
    """Take the lock here, then run in a daemon thread, so two quick calls cannot both start a run."""
    if not _lock.acquire(blocking=False):
        return False
    threading.Thread(target=run_now, args=(trigger, True), daemon=True, name="personal-sources-sync").start()
    return True


def run_if_due() -> None:
    """Called by the scheduler loop. Never raises."""
    try:
        from app.api.personal_sources import config_path, load_config

        cfg = load_config()
        if is_due(cfg.get("schedule") or {}, load_status(config_path()), datetime.now()):
            # in its own thread: the commands can take hours and must not block backups or the e-mail watcher
            if start_in_background("schedule"):
                logger.info("personal sources: scheduled sync started")
    except Exception as exc:
        logger.error("personal sources: schedule check failed: %s", exc, exc_info=True)
