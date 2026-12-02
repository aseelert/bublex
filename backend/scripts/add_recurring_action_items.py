"""
Migration Script: Add Recurring Action Items
============================================

This script adds the recurring_action_items table and updates the action_items
table to include a parent_recurring_id foreign key.

Tables Created:
    - recurring_action_items: Template for recurring tasks

Columns Added:
    - action_items.parent_recurring_id: Link to recurring template

Run with:
    cd backend
    source venv/bin/activate
    python -m scripts.add_recurring_action_items
"""
import sys
import logging
from pathlib import Path

# Add parent directory to path
sys.path.insert(0, str(Path(__file__).parent.parent))

from sqlalchemy import text, inspect
from app.database import engine, SessionLocal
from app.models.recurring_action_item import RecurringActionItem
from app.models.action_item import ActionItem

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def table_exists(table_name: str) -> bool:
    """Check if a table exists in the database."""
    inspector = inspect(engine)
    return table_name in inspector.get_table_names()


def column_exists(table_name: str, column_name: str) -> bool:
    """Check if a column exists in a table."""
    inspector = inspect(engine)
    columns = [col['name'] for col in inspector.get_columns(table_name)]
    return column_name in columns


def main():
    """Run the migration."""
    logger.info("Starting recurring action items migration...")
    
    db = SessionLocal()
    
    try:
        # Check if recurring_action_items table exists
        if table_exists('recurring_action_items'):
            logger.info("recurring_action_items table already exists, skipping creation")
        else:
            logger.info("Creating recurring_action_items table...")
            
            # Create the table
            RecurringActionItem.__table__.create(engine)
            
            logger.info("✓ recurring_action_items table created successfully")
        
        # Check if parent_recurring_id column exists in action_items
        if column_exists('action_items', 'parent_recurring_id'):
            logger.info("parent_recurring_id column already exists in action_items, skipping")
        else:
            logger.info("Adding parent_recurring_id column to action_items table...")
            
            # Add the column
            db.execute(text("""
                ALTER TABLE action_items
                ADD COLUMN parent_recurring_id INTEGER
                REFERENCES recurring_action_items(id) ON DELETE SET NULL
            """))
            
            # Create index
            db.execute(text("""
                CREATE INDEX IF NOT EXISTS idx_action_items_parent_recurring_id
                ON action_items(parent_recurring_id)
            """))
            
            db.commit()
            
            logger.info("✓ parent_recurring_id column added successfully")
        
        # Update Account model relationship (done in code, not migration)
        logger.info("Note: Update Account model to add recurring_action_items relationship")
        
        logger.info("Migration completed successfully!")
        
    except Exception as e:
        logger.error(f"Migration failed: {e}")
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()