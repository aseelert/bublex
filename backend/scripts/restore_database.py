"""
Restore the Bublex SQLite database from a backup
==================================================

Verifies the chosen backup (``PRAGMA integrity_check``), copies the current database to
``<db dir>/pre-restore-backups/`` as a safety copy, then atomically swaps the verified backup
in. Nothing is changed if the backup does not verify.

STOP THE BACKEND FIRST. Restoring SQLite alone is sufficient: the Milvus vector store is a
rebuildable cache. After restoring, start the backend and run
``venv/bin/python scripts/reindex_embeddings.py`` to rebuild the embeddings from the notes.

Encrypted backups (``notes_YYYY-MM-DD.db.enc``) are decrypted into a private temporary folder first
and verified like any other backup. The passphrase is taken from, in this order: the file named by
``--passphrase-file``, the environment variable ``BUBLEX_BACKUP_PASSPHRASE``, the stored key file
(``BACKUP_KEY_FILE``, default ``~/.bublex/backup.key``), or a hidden prompt. It is never accepted as
a command-line argument (it would show up in the process list).

Usage (from the backend directory):
    venv/bin/python scripts/restore_database.py ../database/backups/notes_2026-10-06.db
    venv/bin/python scripts/restore_database.py ../database/backups/notes_2026-10-06.db.enc
    venv/bin/python scripts/restore_database.py BACKUP --db /path/notes.db   # explicit target
    venv/bin/python scripts/restore_database.py BACKUP --check               # verify only
    venv/bin/python scripts/restore_database.py BACKUP.enc --passphrase-file /path/to/file

Exit code is 0 on success, 1 when the backup failed verification or the restore failed.
"""
import argparse
import getpass
import os
import shutil
import sys
import tempfile

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.backup_crypto import decrypt_file, is_encrypted_file  # noqa: E402
from app.db_backup import BackupError, resolve_sqlite_path, restore_sqlite, verify_sqlite  # noqa: E402
from app.services.backup_service import load_passphrase  # noqa: E402


def _passphrase(path_arg):
    """Passphrase for an encrypted backup (file, environment, stored key, else a hidden prompt)."""
    if path_arg:
        try:
            with open(path_arg, "r", encoding="utf-8") as handle:
                value = handle.read().rstrip("\r\n")
        except OSError as exc:
            raise BackupError(f"cannot read the passphrase file: {exc.strerror or exc.__class__.__name__}") from exc
        if not value:
            raise BackupError("the passphrase file is empty")
        return value
    stored, _source = load_passphrase()
    if stored:
        return stored
    if sys.stdin.isatty():
        return getpass.getpass("Passphrase of this backup: ")
    raise BackupError("this backup is encrypted: set BUBLEX_BACKUP_PASSPHRASE or use --passphrase-file")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("backup", help="backup file to restore (notes_YYYY-MM-DD.db)")
    parser.add_argument("--db", help="SQLite file to replace (default: the file named by DATABASE_URL)")
    parser.add_argument("--check", action="store_true", help="only verify the backup, change nothing")
    parser.add_argument("--passphrase-file", help="file holding the passphrase of an encrypted backup")
    args = parser.parse_args()

    target = args.db or resolve_sqlite_path()

    workdir = None
    try:
        source = args.backup
        if is_encrypted_file(args.backup):
            workdir = tempfile.mkdtemp(prefix="bublex-restore-")
            source = os.path.join(workdir, "decrypted.db")
            decrypt_file(args.backup, source, _passphrase(args.passphrase_file))
            print("Backup decrypted into a private temporary folder")
        tables = verify_sqlite(source)
        print(f"Backup OK: {args.backup} ({len(tables)} tables, integrity_check ok)")
        if args.check:
            return 0
        safety_copy = restore_sqlite(source, target)
    except BackupError as exc:
        print(f"Restore aborted, nothing was changed: {exc}", file=sys.stderr)
        return 1
    finally:
        if workdir:
            shutil.rmtree(workdir, ignore_errors=True)

    if safety_copy:
        print(f"Previous database saved to {safety_copy}")
    print(f"Restored {target}")
    print("Next: start the backend, then run scripts/reindex_embeddings.py to rebuild the vector store.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
