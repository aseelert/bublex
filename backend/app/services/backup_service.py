"""
Backup files: encryption key handling, encrypted backups, listing and verification
==================================================================================

Used by the Backup settings API, the scheduled backup (``scripts/backup_databases.py``) and
the MCP list tool. The low level pieces are in ``app/db_backup.py`` (consistent SQLite
snapshots, verification, retention) and ``app/backup_crypto.py`` (file encryption).

Where the passphrase lives (for scheduled, unattended backups)
--------------------------------------------------------------
A scheduled backup cannot ask for a passphrase, so it is read from, in this order:

1. the environment variable ``BUBLEX_BACKUP_PASSPHRASE`` (for people who inject secrets
   from a password manager or a launch agent), then
2. the key file ``BACKUP_KEY_FILE`` (default ``~/.bublex/backup.key``), a plain text file
   with mode ``0600`` that holds the passphrase.

The key file is deliberately *outside* the backup directory (a backup folder that is synced
to cloud storage must not contain the key) and the API refuses to write it inside that folder.
Trade-off: whoever can read your user account's files can read the key and so the backups;
what the encryption protects against is a backup file leaving the machine (cloud sync, a
lost disk or USB stick, a shared folder). Lose both the key file and the passphrase and the
encrypted backups cannot be opened: keep the passphrase somewhere safe as well.

If encryption is switched on but no passphrase is available, the backup *fails* (and keeps all
older backups). It never silently falls back to an unencrypted file.

The passphrase is never logged and never returned by an API.
"""
import hashlib
import logging
import os
import re
import shutil
import tempfile
import threading
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app import branding
from app.backup_crypto import (
    MIN_PASSPHRASE_LENGTH,
    encrypt_file,
    is_encrypted_file,
    verify_encrypted,
)
from app.db_backup import (
    BackupError,
    backup_file_best_effort,
    backup_sqlite,
    verify_sqlite,
)

logger = logging.getLogger(__name__)

ENV_PASSPHRASE = "BUBLEX_BACKUP_PASSPHRASE"
ENCRYPTED_SUFFIX = ".enc"
BACKUP_EXTENSIONS = (".db", ".db.enc")
FILES_EXTENSIONS = (".zip", ".zip.enc")  # files_YYYY-MM-DD.zip: the attachment folder (see attachment_store)

_BACKUP_FILE = re.compile(r"^(?P<base>notes|milvus_lite|files)_(?P<date>\d{4}-\d{2}-\d{2})(?P<ext>\.db(?:\.enc)?|\.zip(?:\.enc)?)$")
_SAFETY_FILE = re.compile(r"^notes\.pre-restore-(?P<stamp>\d{8}-\d{6})(?:-\d+)?\.db$")

_verify_cache: Dict[Tuple[str, int, int], Dict[str, Any]] = {}
_verify_cache_lock = threading.Lock()


# ------------------------------------------------------------------ key handling

def key_file_path() -> str:
    from app import config

    return os.path.abspath(os.path.expanduser(config.BACKUP_KEY_FILE))


def load_passphrase() -> Tuple[Optional[str], Optional[str]]:
    """The passphrase for scheduled backups and as default for restores: ``(passphrase, source)``."""
    from_env = branding.env("BACKUP_PASSPHRASE")
    if from_env:
        return from_env, "env"
    path = key_file_path()
    try:
        with open(path, "r", encoding="utf-8") as handle:
            value = handle.read().rstrip("\r\n")
    except FileNotFoundError:
        return None, None
    except OSError as exc:
        logger.warning("Backup key file %s could not be read: %s", path, exc.__class__.__name__)
        return None, None
    return (value, "file") if value else (None, None)


def key_status() -> Dict[str, Any]:
    """Whether a passphrase is available and where from (never the passphrase itself)."""
    passphrase, source = load_passphrase()
    return {"configured": passphrase is not None, "source": source}


def _is_inside(path: str, folder: str) -> bool:
    try:
        Path(path).resolve().relative_to(Path(folder).resolve())
        return True
    except ValueError:
        return False


def validate_passphrase(passphrase: str) -> None:
    if not isinstance(passphrase, str) or len(passphrase) < MIN_PASSPHRASE_LENGTH:
        raise BackupError(f"the passphrase must have at least {MIN_PASSPHRASE_LENGTH} characters")


def save_key_file(passphrase: str, backup_dir: str, replace: bool = False) -> str:
    """
    Store the passphrase in the key file (mode 0600, atomic). Returns the key file path.

    Refuses a key file inside the backup directory, and refuses to overwrite an existing different
    key unless ``replace`` is true (backups made with the old passphrase need it to be opened).
    """
    validate_passphrase(passphrase)
    path = key_file_path()
    if _is_inside(path, backup_dir):
        raise BackupError("the key file must not be inside the backup directory (set BACKUP_KEY_FILE to another place)")
    existing, source = load_passphrase()
    if source == "env":
        raise BackupError(f"the passphrase comes from the environment variable {ENV_PASSPHRASE}; unset it to store one in a file")
    if existing is not None and existing != passphrase and not replace:
        raise BackupError(
            "a different passphrase is already stored; backups made with it can only be opened with the old passphrase. "
            "Confirm the replacement to continue"
        )
    directory = os.path.dirname(path)
    os.makedirs(directory, mode=0o700, exist_ok=True)
    tmp = f"{path}.{os.getpid()}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(passphrase + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    finally:
        try:
            os.remove(tmp)
        except FileNotFoundError:
            pass
    return path


# ------------------------------------------------------------------ encrypted backups

def _encrypt_verified(plain_path: str, dest: str, passphrase: str) -> str:
    """Encrypt ``plain_path`` to ``dest`` (temp file, authenticated re-read, atomic rename)."""
    tmp = f"{dest}.{os.getpid()}.tmp"
    try:
        digest = encrypt_file(plain_path, tmp, passphrase)
        verify_encrypted(tmp, passphrase, expected_sha256=digest)
        os.replace(tmp, dest)
    finally:
        try:
            os.remove(tmp)
        except FileNotFoundError:
            pass
    return dest


def _private_workdir() -> str:
    # mkdtemp creates the directory with mode 0700; the plaintext snapshot never touches the backup folder.
    return tempfile.mkdtemp(prefix="bublex-backup-")


def backup_sqlite_encrypted(source: str, dest: str, passphrase: str) -> str:
    """Consistent verified snapshot of ``source``, encrypted to ``dest`` (``*.db.enc``)."""
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    workdir = _private_workdir()
    try:
        plain = os.path.join(workdir, "snapshot.db")
        backup_sqlite(source, plain)
        return _encrypt_verified(plain, dest, passphrase)
    except OSError as exc:
        raise BackupError(f"encrypted backup of {source} failed: {exc}") from exc
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def backup_file_encrypted(source: str, dest: str, passphrase: str) -> str:
    """Best-effort copy of a file (the vector store) encrypted to ``dest``."""
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    workdir = _private_workdir()
    try:
        plain = os.path.join(workdir, "copy.db")
        backup_file_best_effort(source, plain)
        return _encrypt_verified(plain, dest, passphrase)
    except OSError as exc:
        raise BackupError(f"encrypted backup of {source} failed: {exc}") from exc
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


# ------------------------------------------------------------------ locating files

def resolve_backup_dir(setting_value: str) -> str:
    """Absolute backup directory; relative values resolve against the project root (as the scheduler does)."""
    from app import config

    if os.path.isabs(setting_value):
        return setting_value
    return os.path.abspath(os.path.join(str(config.BASE_DIR), setting_value))


def safety_dir_for(live_path: str) -> str:
    return str(Path(live_path).parent / "pre-restore-backups")


def _human_size(size: int) -> str:
    if size < 1024:
        return f"{size} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    if size < 1024 * 1024 * 1024:
        return f"{size / (1024 * 1024):.1f} MB"
    return f"{size / (1024 * 1024 * 1024):.1f} GB"


def _check_plain_sqlite(path: str, stat: os.stat_result) -> Dict[str, Any]:
    key = (path, stat.st_size, stat.st_mtime_ns)
    with _verify_cache_lock:
        cached = _verify_cache.get(key)
    if cached is not None:
        return cached
    try:
        tables = verify_sqlite(path)
        result = {"status": "ok", "detail": f"integrity_check ok, {len(tables)} tables"}
    except BackupError as exc:
        result = {"status": "failed", "detail": str(exc)}
    with _verify_cache_lock:
        if len(_verify_cache) > 200:
            _verify_cache.clear()
        _verify_cache[key] = result
    return result


def list_backups(backup_dir: str, live_path: str, verify: bool = False) -> List[Dict[str, Any]]:
    """
    Backup files in ``backup_dir`` plus the safety copies earlier restores left next to the live database.

    ``integrity`` is ``ok`` / ``failed`` for plain SQLite files when ``verify`` is true (the result is
    cached per file version), ``encrypted`` for encrypted files (checking them needs the passphrase, see
    ``verify_backup``), and ``unchecked`` otherwise (or for the vector store, which is a rebuildable cache).
    """
    entries: List[Dict[str, Any]] = []

    def add(directory: str, name: str, source: str, db_type: str, encrypted: bool, when: Optional[str]) -> None:
        path = os.path.join(directory, name)
        try:
            stat = os.stat(path)
        except OSError:
            return
        if not os.path.isfile(path):
            return
        integrity, detail = "unchecked", None
        if encrypted:
            integrity = "encrypted"
        elif db_type == "sqlite" and verify:
            result = _check_plain_sqlite(path, stat)
            integrity, detail = result["status"], result["detail"]
        entries.append(
            {
                "filename": name,
                "filepath": path,
                "size_bytes": stat.st_size,
                "size_formatted": _human_size(stat.st_size),
                "created_at": datetime.fromtimestamp(stat.st_mtime),
                "database_type": db_type,
                "encrypted": encrypted,
                "integrity": integrity,
                "integrity_detail": detail,
                "source": source,
                "restorable": db_type == "sqlite" and integrity != "failed",
            }
        )

    def _names(directory: str) -> List[str]:
        # An unreadable folder (macOS privacy block on cloud storage, unmounted drive) must not break
        # the whole list: the safety copies are still shown.
        try:
            return sorted(os.listdir(directory)) if os.path.isdir(directory) else []
        except OSError as exc:
            logger.warning("Cannot read backup folder %s: %s", directory, exc)
            return []

    for name in _names(backup_dir):
        match = _BACKUP_FILE.match(name)
        if not match:
            continue
        add(
            backup_dir,
            name,
            "backup",
            {"notes": "sqlite", "files": "files"}.get(match.group("base"), "milvus"),
            match.group("ext").endswith(ENCRYPTED_SUFFIX),
            match.group("date"),
        )
    safety = safety_dir_for(live_path)
    for name in _names(safety):
        if _SAFETY_FILE.match(name):
            add(safety, name, "safety", "sqlite", False, None)
    entries.sort(key=lambda entry: entry["created_at"], reverse=True)
    return entries


def resolve_backup_file(filename: str, source: str, backup_dir: str, live_path: str) -> str:
    """
    Path of a listed backup. ``filename`` must be a plain file name that matches the backup naming
    scheme and exist in the right folder: no paths, no ``..``, no other files.
    """
    if not filename or filename != os.path.basename(filename) or "\\" in filename or filename.startswith("."):
        raise BackupError("invalid backup file name")
    if source == "safety":
        if not _SAFETY_FILE.match(filename):
            raise BackupError("invalid safety copy name")
        directory = safety_dir_for(live_path)
    elif source == "backup":
        match = _BACKUP_FILE.match(filename)
        if not match or match.group("base") != "notes":
            raise BackupError("only notes_YYYY-MM-DD.db or notes_YYYY-MM-DD.db.enc can be used")
        directory = backup_dir
    else:
        raise BackupError("source must be 'backup' or 'safety'")
    path = os.path.join(directory, filename)
    if not os.path.isfile(path):
        raise FileNotFoundError(filename)
    return path


def verify_backup(path: str, passphrase: Optional[str] = None) -> Dict[str, Any]:
    """
    Check one backup file. Plain: ``PRAGMA integrity_check``. Encrypted: every chunk is authenticated
    with the passphrase (given, else the stored key), then the decrypted database is integrity-checked.
    Returns ``{ok, encrypted, message}``; never raises for a bad backup.
    """
    encrypted = is_encrypted_file(path)
    if not encrypted:
        try:
            tables = verify_sqlite(path)
        except BackupError as exc:
            return {"ok": False, "encrypted": False, "message": str(exc)}
        return {"ok": True, "encrypted": False, "message": f"integrity_check ok, {len(tables)} tables"}

    secret = passphrase or load_passphrase()[0]
    if not secret:
        return {"ok": False, "encrypted": True, "message": "this backup is encrypted: enter its passphrase to check it"}
    workdir = _private_workdir()
    try:
        from app.backup_crypto import decrypt_file

        plain = os.path.join(workdir, "check.db")
        decrypt_file(path, plain, secret)
        tables = verify_sqlite(plain)
        return {"ok": True, "encrypted": True, "message": f"decrypted and verified, {len(tables)} tables"}
    except BackupError as exc:
        return {"ok": False, "encrypted": True, "message": str(exc)}
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def sha256_of(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()
