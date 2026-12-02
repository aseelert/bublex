"""
Database Migration: Add recurring_action_items table
====================================================

This script adds the recurring_action_items table to the database.

Usage:
    python -m backend.scripts.add_recurring_action_items_table
"""
import sys
import logging
from pathlib import Path

# Add parent directory to path
sys.path.insert(0, str(Path(__file__).parent.parent.parent))

from sqlalchemy import text
from app.database import engine, SessionLocal
from app.models.recurring_action_item import RecurringActionItem

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def add_recurring_action_items_table():
    """Add recurring_action_items table to database."""
    
    # Create table using SQLAlchemy model
    logger.info("Creating recurring_action_items table...")
    RecurringActionItem.__table__.create(engine, checkfirst=True)
    logger.info("✓ recurring_action_items table created")
    
    # Verify table was created
    db = SessionLocal()
    try:
        result = db.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='recurring_action_items'"))
        if result.fetchone():
            logger.info("✓ Verified recurring_action_items table exists")
        else:
            logger.error("✗ Table creation verification failed")
            return False
    finally:
        db.close()
    
    return True


if __name__ == "__main__":
    logger.info("Starting database migration: Add recurring_action_items table")
    success = add_recurring_action_items_table()
    if success:
        logger.info("✓ Migration completed successfully")
    else:
        logger.error("✗ Migration failed")
        sys.exit(1)