"""
Database Migration: Add User Activity Tables
=============================================

Creates tables for favorites and recent items tracking.

Usage:
    python -m scripts.add_user_activity_tables

This script:
    1. Creates user_favorites table
    2. Creates recent_items table
    3. Adds indexes for efficient querying
"""
import sys
import os

# Add parent directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from sqlalchemy import text
from app.database import engine
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def add_user_activity_tables():
    """Create user_favorites and recent_items tables."""
    with engine.begin() as conn:
        # Check if user_favorites table exists
        result = conn.execute(text(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='user_favorites'"
        ))
        if result.fetchone():
            logger.info("user_favorites table already exists, skipping creation")
        else:
            logger.info("Creating user_favorites table...")
            
            conn.execute(text("""
                CREATE TABLE user_favorites (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id VARCHAR NOT NULL DEFAULT 'default_user',
                    item_type VARCHAR NOT NULL,
                    item_id INTEGER NOT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE (user_id, item_type, item_id)
                )
            """))
            
            conn.execute(text(
                "CREATE INDEX ix_user_favorites_user_id ON user_favorites(user_id)"
            ))
            
            logger.info("✓ user_favorites table created successfully")
        
        # Check if recent_items table exists
        result = conn.execute(text(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='recent_items'"
        ))
        if result.fetchone():
            logger.info("recent_items table already exists, skipping creation")
        else:
            logger.info("Creating recent_items table...")
            
            conn.execute(text("""
                CREATE TABLE recent_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id VARCHAR NOT NULL DEFAULT 'default_user',
                    item_type VARCHAR NOT NULL,
                    item_id INTEGER NOT NULL,
                    accessed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE (user_id, item_type, item_id)
                )
            """))
            
            conn.execute(text(
                "CREATE INDEX ix_recent_items_user_id ON recent_items(user_id)"
            ))
            
            logger.info("✓ recent_items table created successfully")


if __name__ == "__main__":
    try:
        add_user_activity_tables()
        logger.info("Migration completed successfully!")
    except Exception as e:
        logger.error(f"Migration failed: {e}", exc_info=True)
        sys.exit(1)