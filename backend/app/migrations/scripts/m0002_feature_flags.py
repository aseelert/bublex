"""
0002 — feature flags table
==========================

New table ``feature_flags`` holding admin overrides for the features declared in
``app/features.py``. Purely additive: no existing table or row is touched.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    conn.execute(text(
        """
        CREATE TABLE IF NOT EXISTS feature_flags (
            key VARCHAR(100) PRIMARY KEY,
            enabled BOOLEAN NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """
    ))


MIGRATION = Migration(
    id="0002_feature_flags",
    description="Add feature_flags table for admin feature toggles (new table, no existing data touched)",
    up=up,
)
