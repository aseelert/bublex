"""
Backup Settings Model
=====================

SQLAlchemy ORM model for storing backup configuration.

Purpose:
    Stores backup settings that control the automated backup scheduler.
    Uses a singleton pattern (id=1) for single-user mode.

Fields:
    - id: Primary key (always 1 - singleton pattern)
    - backup_enabled: Boolean to enable/disable automated backups
    - backup_directory: Path to backup directory (can be absolute or relative)
    - backup_time: Time of day to run backup (HH:MM format, 24-hour)
    - retention_days: Number of days to keep backups before deletion
    - encrypt_backups: Encrypt new backup files (passphrase kept in a key file, not here)
    - last_backup_at: Timestamp of last successful backup
    - created_at, updated_at: Timestamps

Related Files:
    - app/api/backup_settings.py: GET/PUT endpoints for backup settings
    - backend/scripts/backup_databases.py: Backup execution script
    - app/config.py: Default backup configuration
    - frontend/src/components/SettingsPage.tsx: Backup settings UI

Singleton Pattern:
    Only one row exists (id=1). Created automatically on first access.
    All queries filter by id=1.
"""
from sqlalchemy import Column, Integer, Boolean, String, DateTime, func, text

from app.database import Base


class BackupSettings(Base):
    """Backup settings model for storing backup configuration."""

    __tablename__ = "backup_settings"

    id = Column(Integer, primary_key=True, index=True)
    backup_enabled = Column(Boolean, default=True, nullable=False)
    backup_directory = Column(String(500), default="backups", nullable=False)
    backup_time = Column(String(5), default="02:00", nullable=False)  # HH:MM format
    retention_days = Column(Integer, default=7, nullable=False)
    # Encrypt new backup files with the stored passphrase (BL-039). The passphrase itself is never in the database.
    encrypt_backups = Column(Boolean, default=False, nullable=False, server_default=text("0"))
    # Where NEW attachments are stored: 'database' (NULL counts as that) or 'folder' (see services/attachment_store.py).
    attachment_storage = Column(String, nullable=True)
    attachment_folder = Column(String, nullable=True)  # NULL = <database dir>/files
    last_backup_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<BackupSettings(id={self.id}, enabled={self.backup_enabled}, directory={self.backup_directory}, time={self.backup_time}, retention={self.retention_days})>"