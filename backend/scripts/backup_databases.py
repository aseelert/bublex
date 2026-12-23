"""
Database Backup Script
======================

Creates rolling daily backups of SQLite and Milvus databases.

Features:
    - Backs up SQLite database (notes.db) with the sqlite3 online backup API: a consistent
      snapshot written to a temp file, verified (integrity_check + table list), then renamed
    - Backs up Milvus database (milvus_lite.db) best effort; it is a rebuildable cache
    - Implements rolling retention (keeps last N days, never fewer than 3 backups, only
      files named <base>_YYYY-MM-DD.db, and nothing is pruned after a failed backup)
    - Creates backups directory if it doesn't exist
    - Uses date-based filenames (YYYY-MM-DD format)
    - Optional encryption (``--encrypt`` or Settings -> Backup & Scheduler): files are written as
      ``notes_YYYY-MM-DD.db.enc`` (AES-256-GCM, passphrase from BUBLEX_BACKUP_PASSPHRASE or the key
      file, see app/services/backup_service.py). If encryption is requested but no passphrase is
      available the backup FAILS instead of writing a plain file.

Usage:
    python -m scripts.backup_databases [--encrypt]

Configuration:
    - BACKUP_DIR: Directory for backups (default: "backups")
    - BACKUP_RETENTION_DAYS: Number of days to keep backups (default: 7)
    - DATABASE_URL: the SQLite file to back up (same value the app engine uses)
    - Set via environment variables or config.py

Related Files:
    - backend/app/config.py: Configuration constants
    - backend/app/main.py: Scheduler integration
"""
import os
import logging
from datetime import datetime
from pathlib import Path
from typing import Optional

# Import config after setting up paths
import sys
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, backend_dir)

from app import config
from app.config import BACKUP_RETENTION_DAYS
from app.services import backup_service
from app.db_backup import (
    BackupError,
    MIN_BACKUPS_TO_KEEP,
    backup_file_best_effort,
    backup_sqlite,
    prune_backups,
    resolve_milvus_path,
    resolve_sqlite_path,
)

logger = logging.getLogger(__name__)


def _backup_path(source_path: str, backup_dir: str, base_filename: str, encrypted: bool = False) -> str:
    today = datetime.now().strftime("%Y-%m-%d")
    suffix = Path(source_path).suffix + (backup_service.ENCRYPTED_SUFFIX if encrypted else "")
    return os.path.join(backup_dir, f"{base_filename}_{today}{suffix}")


def backup_database(source_path: str, backup_dir: str, base_filename: str, passphrase: Optional[str] = None) -> Optional[str]:
    """
    Back up a SQLite database with the online backup API, verify it, and rename it into place.

    Never copies the live file byte for byte, so a write in progress cannot tear the
    backup. A copy that fails verification is discarded and any previous backup is kept.

    Args:
        source_path: Path to source database file
        backup_dir: Directory to store backups
        base_filename: Base filename (without extension)
        passphrase: when given, the backup is encrypted (file name ends in .db.enc)

    Returns:
        Path to created backup file, or None if backup failed
    """
    if not os.path.exists(source_path):
        logger.warning(f"Source file does not exist: {source_path}")
        return None

    backup_path = _backup_path(source_path, backup_dir, base_filename, encrypted=bool(passphrase))
    try:
        if passphrase:
            backup_service.backup_sqlite_encrypted(source_path, backup_path, passphrase)
        else:
            backup_sqlite(source_path, backup_path)
        file_size = os.path.getsize(backup_path)
        logger.info(f"Backed up {source_path} to {backup_path} ({file_size:,} bytes, integrity verified)")
        return backup_path
    except BackupError as e:
        logger.error(f"Failed to backup {source_path}: {e}")
        return None


def vector_store_in_use() -> bool:
    """Is search by meaning on (#114)? Unknown (the app's settings cannot be read): yes, back the file up."""
    try:
        from app.services import vector_store

        return vector_store.enabled()
    except Exception:  # noqa: BLE001
        return True


def backup_vector_store(source_path: str, backup_dir: str, base_filename: str, passphrase: Optional[str] = None) -> Optional[str]:
    """
    Best-effort backup of the Milvus Lite file.

    The vector store is a rebuildable cache (scripts/reindex_embeddings.py regenerates it
    from SQLite), so this is a cheap temp-copy-and-rename that is skipped, not forced,
    when the file keeps changing underneath the copy.
    """
    if not os.path.exists(source_path):
        logger.warning(f"Source file does not exist: {source_path}")
        return None

    backup_path = _backup_path(source_path, backup_dir, base_filename, encrypted=bool(passphrase))
    try:
        if passphrase:
            backup_service.backup_file_encrypted(source_path, backup_path, passphrase)
        else:
            backup_file_best_effort(source_path, backup_path)
        logger.info(f"Backed up {source_path} to {backup_path} ({os.path.getsize(backup_path):,} bytes)")
        return backup_path
    except BackupError as e:
        logger.warning(f"Vector store backup skipped (it can be rebuilt from SQLite): {e}")
        return None


def backup_attachment_files(sqlite_path: str, backup_dir: str, passphrase: Optional[str] = None) -> Optional[str]:
    """
    Archive the attachment folder (attachments stored "in a folder", Settings) as ``files_YYYY-MM-DD.zip``
    (``.zip.enc`` when encrypting). Returns None when there is no such folder or it is empty, or the archive failed
    (the database backup is what matters; the failure is logged).
    """
    import tempfile
    from sqlalchemy import create_engine
    from app.services import attachment_store

    engine = create_engine(f"sqlite:///{sqlite_path}")
    try:
        dest = _backup_path("files.zip", backup_dir, "files", encrypted=bool(passphrase))
        if passphrase:
            workdir = tempfile.mkdtemp(prefix="bublex-files-")
            try:
                plain = attachment_store.archive_files_folder(engine, os.path.join(workdir, "files.zip"))
                if not plain:
                    return None
                backup_service._encrypt_verified(plain, dest, passphrase)
            finally:
                import shutil
                shutil.rmtree(workdir, ignore_errors=True)
        else:
            if not attachment_store.archive_files_folder(engine, dest):
                return None
        logger.info(f"Archived attachment files to {dest} ({os.path.getsize(dest):,} bytes)")
        return dest
    except Exception as e:  # noqa: BLE001
        logger.error(f"Attachment files backup failed: {e}")
        return None
    finally:
        engine.dispose()


def cleanup_old_backups(backup_dir: str, retention_days: int, base_filename: str):
    """
    Delete backup files older than retention_days.

    Only files named exactly ``<base_filename>_YYYY-MM-DD.<ext>`` are ever deleted, and the
    newest MIN_BACKUPS_TO_KEEP of them are kept regardless of age.

    Args:
        backup_dir: Directory containing backups
        retention_days: Number of days to keep backups
        base_filename: Base filename pattern to match
    """
    try:
        deleted = prune_backups(
            backup_dir, base_filename, retention_days, min_keep=MIN_BACKUPS_TO_KEEP,
            extension=backup_service.FILES_EXTENSIONS if base_filename == "files" else backup_service.BACKUP_EXTENSIONS,
        )
        if deleted:
            logger.info(f"Cleaned up {len(deleted)} old backup(s)")
    except Exception as e:
        logger.error(f"Error during backup cleanup: {e}")


def run_backup(
    backup_dir: str = None,
    retention_days: int = None,
    sqlite_path: str = None,
    milvus_path: str = None,
    encrypt: bool = False,
    include_vectors: Optional[bool] = None,
):
    """
    Run the backup process for both SQLite and Milvus databases.

    The SQLite backup is the one that matters (a restore of SQLite alone is sufficient; the
    vector store is rebuilt from it). Retention pruning for a database only runs after that
    database was backed up successfully, so a failing backup never costs older backups.

    Args:
        backup_dir: Directory to store backups (optional, uses config default if not provided)
        retention_days: Number of days to keep backups (optional, uses config default if not provided)
        sqlite_path: SQLite file to back up (optional, derived from the configured DATABASE_URL)
        milvus_path: Milvus Lite file to back up (optional, derived from the configured MILVUS_DATA_PATH)
        encrypt: write encrypted ``*.db.enc`` files; fails (no plain fallback) when no passphrase is available
        include_vectors: back up the vector store file; None (default) = only while search by meaning is on (#114).
            While it is off the vector file is left out without a warning (there is none, or it is not in use).

    Returns:
        tuple: (sqlite_backup_path, milvus_backup_path); an entry is None if that backup failed
    """
    # Use provided values or fall back to config defaults
    if backup_dir is None:
        backup_dir = config.BACKUP_DIR
    if retention_days is None:
        retention_days = BACKUP_RETENTION_DAYS

    # Get project root (parent of backend directory)
    script_dir = os.path.dirname(os.path.abspath(__file__))
    backend_dir = os.path.dirname(script_dir)
    project_root = os.path.dirname(backend_dir)

    # Paths to source databases: the files the app really uses (DATABASE_URL / MILVUS_DATA_PATH)
    if sqlite_path is None:
        sqlite_path = resolve_sqlite_path()
    if milvus_path is None:
        milvus_path = resolve_milvus_path()

    # Backup directory - handle both absolute and relative paths
    if os.path.isabs(backup_dir):
        # If absolute path, use it directly
        final_backup_dir = backup_dir
    else:
        # If relative path, join with project root
        final_backup_dir = os.path.join(project_root, backup_dir)

    logger.info(f"Starting database backup to {final_backup_dir} (retention: {retention_days} days, encrypted: {bool(encrypt)})")

    passphrase = None
    if encrypt:
        passphrase, _source = backup_service.load_passphrase()
        if not passphrase:
            logger.error("Backups are set to be encrypted but no passphrase is available "
                         "(BUBLEX_BACKUP_PASSPHRASE or the key file). No backup was written; existing backups are kept.")
            return (None, None)

    # Backup SQLite
    extra = (passphrase,) if passphrase else ()  # plain backups keep the original 3-argument call
    sqlite_backup = backup_database(sqlite_path, final_backup_dir, "notes", *extra)

    # Backup Milvus (best effort); left out quietly while search by meaning is off (#114)
    if include_vectors is None:
        include_vectors = vector_store_in_use()
    if include_vectors:
        milvus_backup = backup_vector_store(milvus_path, final_backup_dir, "milvus_lite", *extra)
    else:
        milvus_backup = None
        logger.info("Search by meaning is off: the vector store is not part of this backup")

    # Attachments kept in a folder are part of the backup (zip next to the database copy)
    if sqlite_backup:
        files_backup = backup_attachment_files(sqlite_path, final_backup_dir, passphrase)
        if files_backup:
            cleanup_old_backups(final_backup_dir, retention_days, "files")

    # Cleanup old backups, but never after a failed backup of that database
    if sqlite_backup:
        cleanup_old_backups(final_backup_dir, retention_days, "notes")
    else:
        logger.error("SQLite backup FAILED: keeping all existing backups")
    if milvus_backup:
        cleanup_old_backups(final_backup_dir, retention_days, "milvus_lite")

    if sqlite_backup and (milvus_backup or not include_vectors):
        logger.info("Backup completed successfully")
    elif sqlite_backup:
        logger.warning("SQLite backup completed; the vector store backup was skipped (it can be rebuilt)")
    else:
        logger.error("Backup FAILED")
    return (sqlite_backup, milvus_backup)


if __name__ == "__main__":
    # Configure logging
    logging.basicConfig(
        level=logging.INFO,
        format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
    )

    import argparse

    parser = argparse.ArgumentParser(description="Back up the Bublex databases")
    parser.add_argument("--encrypt", action="store_true", help="write encrypted *.db.enc files (needs a stored passphrase)")
    args = parser.parse_args()
    sqlite_result, _ = run_backup(encrypt=args.encrypt)
    sys.exit(0 if sqlite_result else 1)
