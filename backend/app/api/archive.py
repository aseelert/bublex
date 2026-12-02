"""
Archive overview API
====================

    GET /api/archive - everything that is archived: accounts (with note/activity/opportunity counts), people,
                       customers and clusters (with their accounts). Restore with POST /api/<kind>/{id}/restore.

Archived rows are hidden from the default lists and cross-account views (see app/services/archive_filter.py).
"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.archive_service import archive_overview

router = APIRouter()


@router.get("/archive")
def get_archive(db: Session = Depends(get_db)):
    """Archived accounts, people, customers and clusters."""
    return archive_overview(db)
