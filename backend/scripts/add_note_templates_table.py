"""
Database Migration: Add Note Templates Table
=============================================

Creates the note_templates table and initializes system templates.

Usage:
    python -m scripts.add_note_templates_table

This script:
    1. Creates note_templates table
    2. Initializes system templates (kickoff, status update, etc.)
"""
import sys
import os

# Add parent directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from sqlalchemy import text
from app.database import engine, SessionLocal
from app.models.note_template import SYSTEM_TEMPLATES
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def add_note_templates_table():
    """Create note_templates table and initialize system templates."""
    with engine.begin() as conn:
        # Check if table already exists
        result = conn.execute(text(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='note_templates'"
        ))
        if result.fetchone():
            logger.info("note_templates table already exists, skipping creation")
        else:
            logger.info("Creating note_templates table...")
            
            # Create note_templates table
            conn.execute(text("""
                CREATE TABLE note_templates (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name VARCHAR NOT NULL UNIQUE,
                    description TEXT,
                    content_template TEXT NOT NULL,
                    meeting_type VARCHAR NOT NULL DEFAULT 'internal',
                    default_tags JSON,
                    is_system BOOLEAN NOT NULL DEFAULT 0,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            """))
            
            logger.info("✓ note_templates table created successfully")
    
    # Initialize system templates
    logger.info("Initializing system templates...")
    db = SessionLocal()
    try:
        from app.models.note_template import NoteTemplate
        
        created_count = 0
        for template_data in SYSTEM_TEMPLATES:
            # Check if template already exists
            existing = db.query(NoteTemplate).filter(
                NoteTemplate.name == template_data["name"],
                NoteTemplate.is_system == True
            ).first()
            
            if not existing:
                template = NoteTemplate(
                    name=template_data["name"],
                    description=template_data["description"],
                    content_template=template_data["content_template"],
                    meeting_type=template_data["meeting_type"],
                    default_tags=template_data["default_tags"],
                    is_system=True
                )
                db.add(template)
                created_count += 1
        
        db.commit()
        logger.info(f"✓ Initialized {created_count} system templates")
    finally:
        db.close()


if __name__ == "__main__":
    try:
        add_note_templates_table()
        logger.info("Migration completed successfully!")
    except Exception as e:
        logger.error(f"Migration failed: {e}", exc_info=True)
        sys.exit(1)