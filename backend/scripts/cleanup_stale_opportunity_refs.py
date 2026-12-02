#!/usr/bin/env python3
"""
Cleanup Stale Opportunity References
=====================================

Opportunity <-> note / activity links live in the join tables ``opportunity_notes`` and
``opportunity_action_items`` (foreign keys, removed when a note or activity is deleted).
On a database that does not enforce foreign keys, a delete made outside the app could
still leave a dangling row; this script removes such rows.

Usage:
    python backend/scripts/cleanup_stale_opportunity_refs.py
"""

import sys
import os
import logging

# Add parent directory to path to import app modules
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from sqlalchemy import create_engine, text
from app.config import settings

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# (join table, referenced column, referenced table)
JOINS = (
    ("opportunity_notes", "note_id", "notes"),
    ("opportunity_action_items", "action_item_id", "action_items"),
)


def cleanup_stale_references():
    """Delete join rows whose note or activity no longer exists."""
    engine = create_engine(settings.DATABASE_URL)
    with engine.begin() as conn:
        for table, column, target in JOINS:
            result = conn.execute(text(
                f"DELETE FROM {table} WHERE {column} NOT IN (SELECT id FROM {target})"
            ))
            logger.info(f"{table}: {result.rowcount} stale reference(s) removed")


if __name__ == "__main__":
    cleanup_stale_references()
