"""
Database Migration: Add Note Links Table
=========================================

Creates the note_links table for bi-directional note relationships.

Usage:
    python -m scripts.add_note_links_table

This script:
    1. Creates note_links table with source_note_id, target_note_id, link_type
    2. Adds indexes for efficient querying
    3. Adds unique constraint to prevent duplicate links
"""
import sys
import os

# Add parent directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from sqlalchemy import text
from app.database import engine, SessionLocal
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def add_note_links_table():
    """Create note_links table."""
    with engine.begin() as conn:
        # Check if table already exists
        result = conn.execute(text(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='note_links'"
        ))
        if result.fetchone():
            logger.info("note_links table already exists, skipping creation")
            return
        
        logger.info("Creating note_links table...")
        
        # Create note_links table
        conn.execute(text("""
            CREATE TABLE note_links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_note_id INTEGER NOT NULL,
                target_note_id INTEGER NOT NULL,
                link_type VARCHAR NOT NULL DEFAULT 'related',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (source_note_id) REFERENCES notes(id) ON DELETE CASCADE,
                FOREIGN KEY (target_note_id) REFERENCES notes(id) ON DELETE CASCADE,
                UNIQUE (source_note_id, target_note_id, link_type)
            )
        """))
        
        # Create indexes
        conn.execute(text(
            "CREATE INDEX ix_note_links_source_note_id ON note_links(source_note_id)"
        ))
        conn.execute(text(
            "CREATE INDEX ix_note_links_target_note_id ON note_links(target_note_id)"
        ))
        
        logger.info("✓ note_links table created successfully")


if __name__ == "__main__":
    try:
        add_note_links_table()
        logger.info("Migration completed successfully!")
    except Exception as e:
        logger.error(f"Migration failed: {e}", exc_info=True)
        sys.exit(1)