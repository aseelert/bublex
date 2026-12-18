"""Running Bublex in a container (Docker, OrbStack, Podman, a NAS).

The image sets ``BUBLEX_INSTALL=docker``. Four things are different there:

* **Storage check** (``storage_problem``): SQLite needs working file locks and shared memory for its
  write-ahead log. Network shares (SMB, NFS) and some bind mounts do not give them, and the result is a
  damaged database weeks later. The entrypoint runs ``python -m app.container check`` before the server
  starts and refuses to start on such a folder. ``BUBLEX_SKIP_STORAGE_CHECK=1`` switches it off.
* **Backup folder** (``backup_dir_problem``, ``pin_backup_dir``): backups must land on the mounted backup
  folder (``BACKUP_DIR``, ``/backups``). Any other path inside a container is lost with the container, so a
  folder outside it is refused, and one that came with a database from another computer is corrected.
* **Ollama address** (``pin_ollama_url``): "localhost" in a saved address means the container itself, so it is
  replaced by ``OLLAMA_BASE_URL`` (the host, or an Ollama container).
* **Who runs commands** (``drop_to_owner``): ``docker exec`` runs as root. Files root creates in the data
  folder cannot be opened by the Bublex user afterwards, so commands give up root first.

The entrypoint starts the server with ``python -m app.container serve`` (storage check, HTTPS from ``app.tls``,
then uvicorn) and Docker asks ``python -m app.container health``.

Nothing here runs outside a container.
"""
from __future__ import annotations

import logging
import os
import sqlite3
import subprocess
import sys
from pathlib import Path
from typing import Optional

from app import branding

logger = logging.getLogger(__name__)

_SECOND_WRITER = """
import sqlite3, sys
con = sqlite3.connect(sys.argv[1], timeout=0.3)
try:
    con.execute("BEGIN IMMEDIATE")
    print("got-lock")
except sqlite3.OperationalError as exc:
    print("locked" if "locked" in str(exc).lower() else "error: " + str(exc))
"""


def in_container() -> bool:
    return (branding.env("INSTALL", "") or "").strip().lower() == "docker"


PODMAN_MARKER = Path("/run/.containerenv")    # Podman writes this file into every container; Docker writes /.dockerenv


def engine() -> str:
    """``podman`` or ``docker``: the command the owner types on the host, for the texts that show one."""
    return "podman" if PODMAN_MARKER.exists() else "docker"


# ------------------------------------------------------------------ storage check

def storage_problem(folder: Path) -> Optional[str]:
    """Why ``folder`` cannot hold the database, or None when it can. Leaves nothing behind."""
    folder = Path(folder)
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        return f"The folder {folder} cannot be created: {exc}"
    if not os.access(folder, os.W_OK | os.X_OK):
        return (f"The folder {folder} is not writable for user {os.getuid()}:{os.getgid()}. "
                "Set PUID and PGID to the owner of the folder, or change the owner of the folder.")
    probe = folder / f".bublex-storage-check-{os.getpid()}.db"
    first = None
    try:
        first = sqlite3.connect(str(probe), timeout=2)
        mode = first.execute("PRAGMA journal_mode=WAL").fetchone()[0]
        if str(mode).lower() != "wal":
            return f"The folder {folder} does not support SQLite's write-ahead log (got '{mode}')."
        first.execute("CREATE TABLE probe (x INTEGER)")
        first.execute("INSERT INTO probe VALUES (1)")
        first.commit()
        # A second process must see the write lock of the first one. Inside one process SQLite keeps its own
        # table of locks, so only another process shows whether the file system honours them.
        first.execute("BEGIN IMMEDIATE")
        done = subprocess.run([sys.executable, "-c", _SECOND_WRITER, str(probe)], capture_output=True, text=True,
                              timeout=30, stdin=subprocess.DEVNULL)
        answer = (done.stdout or "").strip() or (done.stderr or "").strip()[-200:]
        first.rollback()
        if answer == "got-lock":
            return f"The folder {folder} does not honour file locks: two programs could write the database at once."
        if answer != "locked":
            return f"The lock test in {folder} failed: {answer or 'no answer'}"
    except (sqlite3.Error, OSError, subprocess.SubprocessError) as exc:
        return f"SQLite cannot work in {folder}: {exc}"
    finally:
        if first is not None:
            try:
                first.close()
            except sqlite3.Error:
                pass
        for suffix in ("", "-wal", "-shm", "-journal"):
            try:
                os.remove(str(probe) + suffix)
            except OSError:
                pass
    return None


STORAGE_ADVICE = (
    "Bublex did not start, so nothing was damaged. Use a named volume or a folder on a local disk of the "
    "machine that runs the container. Do not use a network share (SMB, NFS) for the data folder; the backup "
    "folder may be one. To start anyway, set BUBLEX_SKIP_STORAGE_CHECK=1."
)


def check_storage() -> int:
    """Exit code for the entrypoint: 0 = the data folder is fine."""
    from app import config

    if (branding.env("SKIP_STORAGE_CHECK", "") or "").strip().lower() in ("1", "true", "yes", "on"):
        print("Storage check skipped (BUBLEX_SKIP_STORAGE_CHECK).", file=sys.stderr, flush=True)
        return 0
    database = config.DATABASE_URL.replace("sqlite:///", "", 1)
    for folder in (Path(database).parent, Path(config.MILVUS_DATA_PATH).parent):
        problem = storage_problem(folder)
        if problem:
            advice = "Bublex did not start, so nothing was damaged." if "not writable" in problem or "cannot be created" in problem else STORAGE_ADVICE
            print(f"ERROR: {problem}\n{advice}", file=sys.stderr, flush=True)
            return 1
    backups = Path(config.BACKUP_DIR)
    try:
        backups.mkdir(parents=True, exist_ok=True)
        writable = os.access(backups, os.W_OK | os.X_OK)
    except OSError:
        writable = False
    if not writable:
        # Not fatal: the app runs, Settings -> Backup and the backup warning show the problem.
        print(f"WARNING: the backup folder {backups} is not writable for user {os.getuid()}:{os.getgid()}. "
              "Backups will fail until it is.", file=sys.stderr, flush=True)
    return 0


# ------------------------------------------------------------------ backup folder

def _inside(path: str, root: str) -> bool:
    try:
        Path(os.path.realpath(path)).relative_to(os.path.realpath(root))
        return True
    except ValueError:
        return False


def backup_dir_problem(directory: Optional[str]) -> Optional[str]:
    """In a container: why this backup folder is refused (None = fine). Outside a container: always None."""
    if not in_container() or not directory:
        return None
    from app import config
    from app.services.backup_service import resolve_backup_dir

    if _inside(resolve_backup_dir(directory), config.BACKUP_DIR):
        return None
    return (f"In a container backups are written to {config.BACKUP_DIR} (or a folder inside it), because any other "
            f"path is lost when the container is replaced. To keep them elsewhere, mount that place at {config.BACKUP_DIR}.")


def pin_backup_dir() -> Optional[str]:
    """In a container: move a saved backup folder that points outside ``BACKUP_DIR`` back to it.

    Happens with a database that was copied in from another computer, whose setting still names a folder of that
    computer. Returns the old value when it was changed. Never raises."""
    if not in_container():
        return None
    try:
        from app import config
        from app.database import SessionLocal
        from app.models.backup_settings import BackupSettings

        db = SessionLocal()
        try:
            row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
            if row is None or not row.backup_directory or backup_dir_problem(row.backup_directory) is None:
                return None
            old = row.backup_directory
            row.backup_directory = config.BACKUP_DIR
            db.commit()
            logger.warning("Backup folder was %s, which is not on the mounted backup folder; now %s.", old, config.BACKUP_DIR)
            return old
        finally:
            db.close()
    except Exception as exc:  # noqa: BLE001 - startup must not fail because of this
        logger.warning("Could not check the backup folder setting: %s", exc)
        return None


# ------------------------------------------------------------------ Ollama address

_LOCAL_NAMES = ("localhost", "127.0.0.1", "::1")


def _host_of(url: str) -> str:
    from urllib.parse import urlsplit

    try:
        return (urlsplit(url).hostname or "").lower()
    except ValueError:
        return ""


def pin_ollama_url() -> Optional[str]:
    """In a container: a saved Ollama address on "localhost" is replaced by ``OLLAMA_BASE_URL``.

    Inside a container "localhost" is the container itself, where no Ollama runs. The address comes with a
    database from another computer, or from a first start before the setting was known. An address the owner set
    to another machine is left alone. Returns the old value when it was changed. Never raises."""
    if not in_container():
        return None
    try:
        from app import config
        from app.database import SessionLocal
        from app.models.ai_settings import AISettings

        wanted = config.OLLAMA_BASE_URL
        if _host_of(wanted) in _LOCAL_NAMES:
            return None
        db = SessionLocal()
        try:
            row = db.query(AISettings).filter(AISettings.id == 1).first()
            if row is None or _host_of(row.ollama_base_url or "") not in _LOCAL_NAMES:
                return None
            old = row.ollama_base_url
            row.ollama_base_url = wanted
            db.commit()
            logger.warning("Ollama address was %s, which is the container itself; now %s.", old, wanted)
            return old
        finally:
            db.close()
    except Exception as exc:  # noqa: BLE001 - startup must not fail because of this
        logger.warning("Could not check the Ollama address: %s", exc)
        return None


# ------------------------------------------------------------------ commands run with `docker exec`

def drop_to_owner(path: Path) -> bool:
    """Running as root on files that belong to someone else: become that user. True when it switched.

    ``docker exec bublex ...`` is root, while the server runs as PUID:PGID. A file root creates next to the
    database (a journal, a new setup code) would lock the server out of its own data."""
    if not hasattr(os, "geteuid") or os.geteuid() != 0:
        return False
    target = Path(path)
    while not target.exists() and target != target.parent:
        target = target.parent
    try:
        stat = target.stat()
    except OSError:
        return False
    if stat.st_uid == 0:
        return False
    os.setgroups([])
    os.setgid(stat.st_gid)
    os.setuid(stat.st_uid)
    return True


# ------------------------------------------------------------------ start and health

PORT = 8000


def server_command() -> list:
    """The uvicorn command line: plain HTTP, or HTTPS when a certificate is configured (``app.tls``).

    No access log on the console (the health check alone writes a line every 30 seconds); requests are in the log folder."""
    from app import tls

    command = [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", str(PORT), "--no-access-log"]
    prepared = tls.prepare()
    if prepared is None:
        print("Serving plain HTTP on port 8000. Put HTTPS in front of it, or set BUBLEX_TLS, before other machines use it.", file=sys.stderr, flush=True)
        return command
    cert, key, note = prepared
    print(note, file=sys.stderr, flush=True)
    return command + ["--ssl-certfile", cert, "--ssl-keyfile", key]


def serve() -> int:
    """Check the data folder, prepare HTTPS, then become the server (this process is replaced)."""
    from app import tls

    code = check_storage()
    if code:
        return code
    try:
        command = server_command()
    except tls.TlsError as exc:
        print(f"ERROR: {exc}\nBublex did not start. To start without HTTPS, remove the BUBLEX_TLS settings.", file=sys.stderr, flush=True)
        return 1
    os.execv(command[0], command)
    return 1  # not reached


def health() -> int:
    """For the container's health check: does the server answer on this machine (HTTP or HTTPS)?"""
    import ssl
    import urllib.request

    from app import tls

    try:
        secure = tls.mode() != "off"
    except tls.TlsError:
        secure = False
    context = None
    if secure:
        # The check talks to 127.0.0.1, a name no certificate is made for: it asks "is the server up", not "who is it".
        context = ssl.create_default_context()
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    try:
        with urllib.request.urlopen(f"{'https' if secure else 'http'}://127.0.0.1:{PORT}/health", timeout=4, context=context) as answer:
            return 0 if answer.status == 200 else 1
    except Exception:  # noqa: BLE001 - any failure means "not healthy"
        return 1


def main(argv) -> int:
    if argv[:1] == ["check"]:
        return check_storage()
    if argv[:1] == ["serve"]:
        return serve()
    if argv[:1] == ["health"]:
        return health()
    print("usage: python -m app.container check | serve | health", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
