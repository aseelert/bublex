"""
Add show_in_main_filter column to persons table.

This migration adds a boolean column to track which DataTechsales persons
should be shown in the main page filter dropdown.
"""
import sqlite3
import sys
from pathlib import Path

# Add parent directory to path to import app modules
sys.path.insert(0, str(Path(__file__).parent.parent))

from app.config import DATABASE_URL


def migrate():
    """Add show_in_main_filter column to persons table."""
    db_path = DATABASE_URL.replace("sqlite:///", "")
    
    print(f"Connecting to database: {db_path}")
    conn = sqlite3.connect(db_path)
    cursor = conn.cursor()
    
    try:
        # Check if column already exists
        cursor.execute("PRAGMA table_info(persons)")
        columns = [row[1] for row in cursor.fetchall()]
        
        if "show_in_main_filter" in columns:
            print("Column 'show_in_main_filter' already exists in persons table")
            return
        
        # Add the new column
        print("Adding 'show_in_main_filter' column to persons table...")
        cursor.execute("""
            ALTER TABLE persons 
            ADD COLUMN show_in_main_filter BOOLEAN DEFAULT 0 NOT NULL
        """)
        
        # Create index for better query performance
        print("Creating index on show_in_main_filter column...")
        cursor.execute("""
            CREATE INDEX IF NOT EXISTS idx_persons_show_in_main_filter 
            ON persons(show_in_main_filter)
        """)
        
        # Optionally, mark specific DataTechsales persons as shown by default
        # You can customize this query based on your needs
        print("Marking DataTechsales persons for main filter...")
        cursor.execute("""
            UPDATE persons 
            SET show_in_main_filter = 1 
            WHERE role_type = 'DataTechsales'
        """)
        
        rows_updated = cursor.rowcount
        print(f"Marked {rows_updated} DataTechsales persons for main filter")
        
        conn.commit()
        print("Migration completed successfully!")
        
    except Exception as e:
        conn.rollback()
        print(f"Error during migration: {e}")
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    migrate()