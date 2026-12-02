"""
Add is_archived field to notes table
=====================================

This script adds the is_archived boolean field to the notes table.
This field allows notes to be archived (hidden from main view but still accessible).

Usage:
    python -m backend.scripts.add_is_archived_to_notes

Related Files:
    - backend/app/models/note.py: Note model with is_archived field
    - backend/app/api/notes.py: API endpoints for archive/unarchive
"""

import sys
from pathlib import Path

# Add parent directory to path for imports
sys.path.insert(0, str(Path(__file__).parent.parent.parent))

from sqlalchemy import text
from backend.app.database import engine


def add_is_archived_field():
    """Add is_archived field to notes table."""
    
    with engine.connect() as conn:
        # Check if column already exists
        result = conn.execute(text("PRAGMA table_info(notes)"))
        columns = [row[1] for row in result]
        
        if 'is_archived' in columns:
            print("✓ Column 'is_archived' already exists in notes table")
            return
        
        # Add the column with default value False
        print("Adding 'is_archived' column to notes table...")
        conn.execute(text("""
            ALTER TABLE notes 
            ADD COLUMN is_archived BOOLEAN DEFAULT 0 NOT NULL
        """))
        
        # Create index for better query performance
        print("Creating index on is_archived column...")
        conn.execute(text("""
            CREATE INDEX IF NOT EXISTS ix_notes_is_archived 
            ON notes(is_archived)
        """))
        
        conn.commit()
        print("✓ Successfully added 'is_archived' field to notes table")


if __name__ == "__main__":
    print("=" * 60)
    print("Adding is_archived field to notes table")
    print("=" * 60)
    
    try:
        add_is_archived_field()
        print("\n✓ Migration completed successfully!")
    except Exception as e:
        print(f"\n✗ Migration failed: {e}")
        sys.exit(1)