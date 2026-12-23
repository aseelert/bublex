"""Move a filled installation to another folder
=============================================

Settings, Admin, Data storage, **Move**: everything, only the data, or only the backups. The program itself is moved with
``scripts/move-app.sh`` (a running program cannot move its own folder).

A move is a checked copy and then a switch; the old files are never changed or deleted:

1. **Copy while Bublex runs**: attachments, backups and the other files go into ``.bublex-move`` inside the new folder.
2. **Pause** (requests get 503, as during a restore): wait until nobody uses the database, take its write lock so a
   background job cannot add anything to the old file, copy the database and whatever changed since step 1.
3. **Check**: SHA-256 of every file, ``integrity_check`` and the row count of every table.
4. **Switch**: folders inside the old data folder are renamed in the copied settings, the copy is put in place and
   ``data_location.switch`` opens it. The data-location file is written last. Until then a crash or an error leaves the
   old folder in use.

The search index is copied with its client closed. When its file changed meanwhile it is left out and built again.

Used by: app/api/setup.py (POST and GET /api/setup/move)
"""
import hashlib
import logging
import os
import re
import shutil
import sqlite3
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

from app import config
from app.db_backup import BackupError, backup_sqlite, resolve_sqlite_path, verify_sqlite
from app.services import data_location
from app.services.data_location import SetupConflict, SetupError

logger = logging.getLogger(__name__)

STAGING = ".bublex-move"
PREVIOUS = "previous-data-"
# In the data folder but not data: the pointer to it, the program's own files, logs and pid files of a Homebrew install
NOT_DATA = {"data-location", "README.md", ".gitkeep", ".DS_Store", "run", "logs", STAGING}
DATABASE_FILES = {"notes.db", "notes.db-wal", "notes.db-shm", "notes.db-journal"}
# What Bublex writes into a backup folder; other files of the user in that folder stay out of the move
BACKUP_NAMES = re.compile(r"^((notes|milvus_lite|files)_\d{4}-\d{2}-\d{2}\.(db|zip)(\.enc)?|pre-purge-account-.+|pre-update)$")
SPARE_BYTES = 64 * 1024 * 1024
QUIET_SECONDS = 30

_lock = threading.Lock()
_state: Dict[str, Any] = {"state": "idle"}


def state() -> Dict[str, Any]:
    return dict(_state)


def _progress(**values: Any) -> None:
    _state.update(values)


# ---- what moves

def _files_below(root: Path, relative: str) -> Iterator[Tuple[str, Path]]:
    """Every file (and link to a folder) of ``root/relative``, with its path relative to ``root``."""
    top = root / relative
    if top.is_symlink() and top.is_dir() or top.is_file():
        yield relative, top
        return
    for folder, dirs, names in os.walk(top):
        links = [d for d in dirs if (Path(folder) / d).is_symlink()]
        for name in names + links:
            path = Path(folder) / name
            if path.is_symlink() or path.is_file():
                yield str(path.relative_to(root)), path


def _data_files(root: Path, skip: Optional[Path]) -> Dict[str, Path]:
    """The files of a data folder without the live database; ``skip`` is a backup folder that stays."""
    found: Dict[str, Path] = {}
    for entry in sorted(root.iterdir()):
        if entry.name in NOT_DATA or entry.name.startswith(PREVIOUS):
            continue
        for relative, path in _files_below(root, entry.name):
            if path.parent == root / "structured" and path.name in DATABASE_FILES:
                continue
            if skip is not None and data_location.inside(path.parent, skip):
                continue
            found[relative] = path
    return found


def _backup_files(folder: Path) -> Dict[str, Path]:
    if not folder.is_dir():
        return {}
    return {relative: path for entry in sorted(folder.iterdir()) if BACKUP_NAMES.match(entry.name)
            for relative, path in _files_below(folder, entry.name)}


def _index_file(relative: str) -> bool:
    return Path(relative).parts[0] == "unstructured"


# ---- copying

def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while chunk := handle.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def _stamp(path: Path) -> Tuple[int, int]:
    info = path.stat()
    return info.st_size, info.st_mtime_ns


def _copy(source: Path, target: Path) -> Tuple[int, int]:
    """Copy one file and read the copy back. Returns size and time of the source as copied."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.is_symlink() and (source.is_dir() or not source.exists()):  # a linked folder stays where it is
        target.unlink(missing_ok=True)
        os.symlink(os.path.realpath(source) if source.exists() else os.readlink(source), target)
        return 0, 0
    before = _stamp(source)
    digest = hashlib.sha256()
    with open(source, "rb") as src, open(target, "wb") as dst:
        while chunk := src.read(1024 * 1024):
            digest.update(chunk)
            dst.write(chunk)
        dst.flush()
        os.fsync(dst.fileno())
    shutil.copystat(source, target)
    if _sha256(target) != digest.hexdigest():
        raise SetupError(f"The copy of {source.name} is not identical to the original.")
    return before


def _changed(source: Path, copied: Optional[Tuple[int, int]]) -> bool:
    if copied is None:
        return True
    if copied == (0, 0) and source.is_symlink():
        return False
    return _stamp(source) != copied


def _copy_all(files: Dict[str, Path], staging: Path, done: Dict[str, Tuple[int, int]], lenient: bool) -> None:
    """Copy what is new or changed. ``lenient``: the app still writes, so a file may vanish; the second pass settles it."""
    for relative, source in files.items():
        try:
            if _changed(source, done.get(relative)):
                done[relative] = _copy(source, staging / relative)
                _progress(files_done=len(done))
        except FileNotFoundError:
            if not lenient:
                raise


def _forget_vanished(files: Dict[str, Path], staging: Path, done: Dict[str, Tuple[int, int]]) -> None:
    for relative in set(done) - set(files):
        (staging / relative).unlink(missing_ok=True)
        del done[relative]


def _row_counts(path: Path) -> Dict[str, int]:
    conn = sqlite3.connect(f"file:{path.resolve().as_posix()}?mode=ro", uri=True, timeout=30)
    try:
        names = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'")]
        return {name: conn.execute(f'SELECT count(*) FROM "{name}"').fetchone()[0] for name in names}
    finally:
        conn.close()


# ---- nobody writes into the old database any more

def _wait(condition: Callable[[], bool], seconds: float) -> bool:
    end = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > end:
            return False
        time.sleep(0.05)
    return True


class _WriteGuard:
    """Keeps everybody from writing into the old database file, until every connection to it is closed.

    ``take`` waits for running work and then holds the write lock. A job that opened the old file before the switch can
    therefore not store anything there unnoticed: it gets "database is locked" and reports or repeats it."""

    def __init__(self, path: str):
        from app.database import background_engine, engine

        self._pools = [engine.pool, background_engine.pool]  # those of the old file; the switch makes new ones
        self._path = path
        self._conn: Optional[sqlite3.Connection] = None

    def _idle(self) -> bool:
        return all(pool.checkedout() == 0 for pool in self._pools)

    def take(self) -> None:
        if not _wait(self._idle, QUIET_SECONDS):
            raise SetupError("Bublex is still busy with other work. Try again in a moment.")
        self._conn = sqlite3.connect(self._path, timeout=10, isolation_level=None)
        self._conn.execute("BEGIN IMMEDIATE")

    def release(self) -> None:
        if self._conn is None:
            return
        if not _wait(self._idle, QUIET_SECONDS):
            logger.warning("A job still has the previous database open after the move")
        self._conn.close()  # rolls back the empty transaction
        self._conn = None


# ---- the plan

def _backup_folder() -> Path:
    from app.database import SessionLocal
    from app.models.backup_settings import BackupSettings
    from app.services.backup_service import resolve_backup_dir

    with SessionLocal() as db:
        row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
        value = row.backup_directory if row and row.backup_directory else config.BACKUP_DIR
    return Path(resolve_backup_dir(os.path.expanduser(value)))


def _attachment_folder() -> Tuple[Path, bool]:
    from app.database import engine
    from app.services import attachment_store

    with engine.connect() as conn:
        found = attachment_store.read_settings(conn)
    return Path(found["folder"]), found["folder_is_default"]


def _size(files: Dict[str, Path]) -> int:
    total = 0
    for path in files.values():
        try:
            total += path.stat().st_size
        except OSError:
            pass
    return total


def _busy() -> Optional[str]:
    from app.services import attachment_store, restore_service, update_apply

    if attachment_store.move_state().get("state") in ("backing_up", "running"):
        return "Attachments are being moved right now. Wait until that is done."
    if restore_service.is_restoring():
        return "A restore is running. Wait until that is done."
    if update_apply._job_lock.locked():
        return "An update is running. Wait until that is done."
    return None


def plan(what: str, folder: str) -> Dict[str, Any]:
    """What a move would do. Changes nothing; ``error`` says why it is not possible."""
    old = Path(config.DATA_DIR)
    backups = _backup_folder()
    out: Dict[str, Any] = {"what": what, "folder": None, "error": None, "warning": None, "existing": None, "browse_from": None,
                           "from_folder": str(backups if what == "backups" else old), "bytes": 0, "files": 0, "free_bytes": None,
                           "backup_folder": str(backups), "stays": []}
    try:
        if config.DATA_LOCATION_MISSING is not None:
            raise SetupError(f"The data folder {config.DATA_LOCATION_MISSING} was not found, so there is nothing to move.")
        if what == "backups":
            checked = data_location.check_backup_folder(folder)
            files = _backup_files(backups)
        else:
            if data_location.fixed_by():
                raise SetupError("The data folder is set outside the app (environment variable or container volume). Change it there.")
            checked = data_location.check_data_folder(folder)
            out["existing"], out["warning"] = checked["existing"], checked["warning"]
            files = _data_files(old, skip=backups if what == "data" and _own_folder(backups, old) else None)
        out["browse_from"] = checked["browse_from"]
        if checked["error"]:
            raise SetupError(checked["error"])
        target = Path(checked["folder"])
        out["folder"] = str(target)
        source = backups if what == "backups" else old
        if target.resolve() == source.resolve():
            raise SetupError("This is the folder that is in use now. Choose another one.")
        if what != "backups" and (data_location.inside(target, source) or data_location.inside(source, target)):
            raise SetupError("One of the two folders is inside the other. Choose a folder outside the current one.")

        size = _size(files)
        out["files"] = len(files)
        if what != "backups":
            size += os.path.getsize(resolve_sqlite_path())
            out["files"] += 1
            attachments, _default = _attachment_folder()
            if not data_location.inside(attachments, old) and attachments.is_dir():
                out["stays"].append({"name": "Attachments", "folder": str(attachments)})
        if what == "everything":
            if not data_location.inside(backups, old):
                own = _backup_files(backups)
                size += _size(own)
                out["files"] += len(own)
            out["backup_folder"] = str(_new_backup_folder(backups, old, target))
        elif what == "backups":
            out["backup_folder"] = str(target)
        else:
            out["stays"].append({"name": "Backups", "folder": str(backups)})
        out["bytes"] = size
        out["free_bytes"] = shutil.disk_usage(data_location.nearest_existing(target)).free
        if out["free_bytes"] < size + SPARE_BYTES:
            raise SetupError("There is not enough free space in the new folder.")
    except SetupError as exc:
        out["error"] = str(exc)
    except OSError as exc:
        out["error"] = f"The folder cannot be used: {exc.strerror or exc}"
    return out


# ---- the move

def _own_folder(backups: Path, old: Path) -> bool:
    """Backups in a folder of their own inside the data folder."""
    return data_location.inside(backups, old) and backups.resolve() != old.resolve()


def _new_backup_folder(backups: Path, old: Path, new: Path) -> Path:
    """Where the backups are after everything moved."""
    inside = _renamed(backups, old, new)
    if inside:
        return Path(inside)
    return new / ("backups-2" if (old / "backups").exists() else "backups")  # never mixed with older ones


def _renamed(value: Path, old: Path, new: Path) -> Optional[str]:
    """``value`` with ``old`` replaced by ``new``, or None when it is outside ``old``."""
    if not data_location.inside(value, old):
        return None
    return str(new / value.resolve().relative_to(old.resolve()))


def _move_data(what: str, new: Path) -> Dict[str, Any]:
    from app.services import restore_service
    from app.services.embedding_queue import embedding_queue

    old = Path(config.DATA_DIR)
    old_database = resolve_sqlite_path()
    backups = _backup_folder()
    attachments, attachments_default = _attachment_folder()
    with_backups = what == "everything"
    skip = backups if not with_backups and _own_folder(backups, old) else None
    new_backups = _new_backup_folder(backups, old, new) if with_backups else backups
    outside_backups = with_backups and not data_location.inside(backups, old)
    staging = new / STAGING
    aside = new / f"{PREVIOUS}{datetime.now():%Y%m%d-%H%M%S}"
    placed: List[Tuple[Path, Path]] = []  # (from, to) of every rename, to undo it
    copied: Dict[str, Tuple[int, int]] = {}
    copied_backups: Dict[str, Tuple[int, int]] = {}
    index_ok = True
    guard = _WriteGuard(old_database)

    def undo() -> None:
        for source, target in reversed(placed):
            os.rename(target, source)
        placed.clear()
        if aside.is_dir():
            aside.rmdir()

    def fill() -> None:
        nonlocal index_ok
        _progress(step="database")
        files = _data_files(old, skip)
        _forget_vanished(files, staging, copied)
        _copy_all({k: v for k, v in files.items() if not _index_file(k)}, staging, copied, lenient=False)
        if outside_backups:
            _copy_all(_backup_files(backups), staging / new_backups.name, copied_backups, lenient=False)
        index = {k: v for k, v in files.items() if _index_file(k)}
        try:
            _copy_all(index, staging, copied, lenient=False)
            index_ok = not any(_changed(path, copied.get(name)) for name, path in index.items())
        except (OSError, SetupError) as exc:
            logger.warning("The search index was not copied (%s); it is built again", exc)
            index_ok = False
        if not index_ok:
            shutil.rmtree(staging / "unstructured", ignore_errors=True)

        database = staging / "structured" / "notes.db"
        backup_sqlite(old_database, str(database))
        _progress(step="check")
        verify_sqlite(str(database), min_tables={"accounts", "notes"})
        if _row_counts(database) != _row_counts(Path(old_database)):
            raise SetupError("The copied database does not have the same number of rows.")
        conn = sqlite3.connect(database, timeout=30)
        try:
            conn.execute("UPDATE backup_settings SET backup_directory = ? WHERE id = 1", (str(new_backups),))
            moved = None if attachments_default else _renamed(attachments, old, new)
            if moved:
                conn.execute("UPDATE backup_settings SET attachment_folder = ? WHERE id = 1", (moved,))
            conn.commit()
        finally:
            conn.close()

        for entry in sorted(staging.iterdir()):
            target = new / entry.name
            if target.exists() or target.is_symlink():
                if target.is_dir() and not target.is_symlink() and not any(target.iterdir()):
                    target.rmdir()
                else:
                    aside.mkdir(exist_ok=True)
                    os.rename(target, aside / entry.name)
                    placed.append((target, aside / entry.name))
            os.rename(entry, target)
            placed.append((entry, target))

    try:
        shutil.rmtree(staging, ignore_errors=True)
        staging.mkdir(parents=True)
        first = {k: v for k, v in _data_files(old, skip).items() if not _index_file(k)}
        _copy_all(first, staging, copied, lenient=True)
        if outside_backups:
            _copy_all(_backup_files(backups), staging / new_backups.name, copied_backups, lenient=True)
        _progress(step="pause")
        embedding_queue.stop()
        with restore_service.database_swap():
            guard.take()
            data_location.switch(new, fill=fill, undo=undo)
    finally:
        guard.release()
        shutil.rmtree(staging, ignore_errors=True)
        embedding_queue.resume()
    if not index_ok:
        restore_service.requeue_search_index()
    data_location.mark_done()
    old_copy = sorted({Path(name).parts[0] for name in copied} | {"structured"})
    return {"folder": str(new), "old_folder": str(old), "old_copy": old_copy, "index_rebuilt": not index_ok}


def _move_backups(new: Path) -> Dict[str, Any]:
    old = _backup_folder()
    new.mkdir(parents=True, exist_ok=True)
    files = _backup_files(old)
    clash = [name for name, path in files.items()
             if (new / name).exists() and not (new / name).is_dir() and _sha256(new / name) != _sha256(path)]
    if clash:
        raise SetupConflict(f"{new} already has other backups with the same name ({clash[0]}). Choose another folder.")
    created: List[Path] = []
    done: Dict[str, Tuple[int, int]] = {}
    try:
        for name, path in files.items():
            if not (new / name).exists():
                created.append(new / name)
                done[name] = _copy(path, new / name)
                _progress(files_done=len(done))
        data_location.save_backup_folder(str(new))
    except Exception:
        for path in created:
            path.unlink(missing_ok=True)
        raise
    return {"folder": str(new), "old_folder": str(old), "old_copy": sorted({Path(name).parts[0] for name in files}), "index_rebuilt": False}


def _run(what: str, folder: Path) -> None:
    try:
        result = _move_backups(folder) if what == "backups" else _move_data(what, folder)
        _progress(state="done", step=None, finished_at=datetime.now().isoformat(timespec="seconds"), **result)
        logger.info("Moved %s from %s to %s", what, result["old_folder"], result["folder"])
    except Exception as exc:  # noqa: BLE001 - every failure is shown to the user; the old folder is still in use
        logger.error("Moving %s to %s failed", what, folder, exc_info=True)
        text = str(exc) if isinstance(exc, (SetupError, BackupError)) else f"{type(exc).__name__}: {exc}"
        _progress(state="failed", step=None, error=text, finished_at=datetime.now().isoformat(timespec="seconds"))
    finally:
        _lock.release()


def start(what: str, folder: str, set_aside: bool) -> Dict[str, Any]:
    """Check the move and run it in the background; ``state()`` tells how far it is."""
    if not _lock.acquire(blocking=False):
        raise SetupConflict("A move is already running.")
    try:
        busy = _busy()
        if busy:
            raise SetupConflict(busy)
        found = plan(what, folder)
        if found["error"]:
            raise SetupError(found["error"])
        if found["existing"] and not set_aside:
            raise SetupConflict(f"There is already a Bublex database in {found['folder']}. Confirm that it may be set aside, or choose another folder.")
        _state.clear()
        _progress(state="running", what=what, step="copy", files_done=0, files=found["files"], bytes=found["bytes"], folder=found["folder"],
                  error=None, started_at=datetime.now().isoformat(timespec="seconds"))
        threading.Thread(target=_run, args=(what, Path(found["folder"])), name="data-move", daemon=True).start()
    except BaseException:
        _lock.release()
        raise
    return state()
