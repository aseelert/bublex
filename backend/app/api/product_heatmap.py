"""
Product heatmap (accounts x products)
=====================================

Which account talks about which product: a matrix built on the fly from the notes (nothing is stored,
no database change). The product list is the one of Settings -> Product highlights; the matching rule
is the one the note view uses to highlight names: case-insensitive, whole word (``\\b``). A note counts
for a product when the product name appears in its title or content, or when one of its tags equals the
product name (case-insensitive). A note counts once per product, however often it is named.

Endpoints (tag ``statistics``):
    GET /api/statistics/products        - the matrix
    GET /api/statistics/products/notes  - the notes behind one cell (or one product / one account)

Query parameters (matrix):
    - days: only notes of the last N days (note date: the date of the note, else the day it was created);
      omit for all time
    - account_ids: comma separated account ids, only these accounts
    - include_private: also count personal accounts (left out by default; an explicit account_ids list always works)

Response (matrix): ``products`` (name, is_competitor, total_notes, accounts), ``accounts`` (id, name,
clusters, total = notes that name any product), ``cells`` (account_id, product, notes, last_mention
YYYY-MM-DD, recent = notes in the last 90 days) for non-empty cells only, ``period`` (days, from, to).
Products are sorted by total_notes, accounts by total. Archived notes are left out. Sensitive notes
count, but their content is never returned: the notes endpoint gives their title only.

Query parameters (notes): product (required), account_id (optional), days, limit (1-200, default 100).

Related Files:
    - app/api/mcp.py: bublex_get_product_heatmap
    - frontend/src/components/products/, frontend/src/utils/products/heatmap.ts
"""
import re
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.account import Account
from app.models.note import Note, NoteTag
from app.models.product_highlight import ProductHighlight
from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts

router = APIRouter()

RECENT_DAYS = 90


def _note_day(note: Note) -> Optional[date]:
    if note.due_date:
        return note.due_date
    created = note.created_at
    return created.date() if isinstance(created, datetime) else None


def _pattern(name: str) -> re.Pattern:
    return re.compile(rf"\b{re.escape(name)}\b", re.IGNORECASE)


def _parse_ids(raw: Optional[str]) -> List[int]:
    out: List[int] = []
    for part in (raw or "").split(","):
        part = part.strip()
        if part.isdigit():
            out.append(int(part))
    return out


def _mentions(db: Session, days: Optional[int], account_ids: Optional[List[int]] = None, product: Optional[str] = None, include_private: bool = False):
    """Yield (note, day, [product names]) for every non-archived note that names a product."""
    products = db.query(ProductHighlight).all()
    if product:
        products = [p for p in products if p.product_name.lower() == product.lower()]
    patterns = [(p, _pattern(p.product_name)) for p in products if p.product_name.strip()]
    query = exclude_archived_accounts(db.query(Note).filter(Note.is_archived.is_(False)), Note.account_id)
    if account_ids:  # an explicit selection also works for a personal account
        query = query.filter(Note.account_id.in_(account_ids))
    else:
        query = exclude_personal_accounts(query, Note.account_id, include_private)
    cutoff = date.today() - timedelta(days=days) if days else None
    tags: Dict[int, set] = {}
    for tag in db.query(NoteTag).all():
        tags.setdefault(tag.note_id, set()).add((tag.tag_name or "").strip().lower())
    for note in query.all():
        day = _note_day(note)
        if cutoff and (day is None or day < cutoff):
            continue
        text = f"{note.title or ''}\n{note.content or ''}"
        note_tags = tags.get(note.id, set())
        hit = [p for p, rx in patterns if rx.search(text) or p.product_name.lower() in note_tags]
        if hit:
            yield note, day, hit


def build_product_heatmap(db: Session, days: Optional[int] = None, account_ids: Optional[List[int]] = None, include_private: bool = False) -> Dict[str, Any]:
    today = date.today()
    recent_from = today - timedelta(days=RECENT_DAYS)
    cells: Dict[tuple, Dict[str, Any]] = {}
    account_notes: Dict[int, set] = {}
    product_notes: Dict[str, set] = {}
    product_accounts: Dict[str, set] = {}
    competitor: Dict[str, bool] = {p.product_name: bool(p.is_competitor) for p in db.query(ProductHighlight).all()}

    for note, day, hit in _mentions(db, days, account_ids, include_private=include_private):
        account_notes.setdefault(note.account_id, set()).add(note.id)
        for p in hit:
            name = p.product_name
            cell = cells.setdefault((note.account_id, name), {"account_id": note.account_id, "product": name, "notes": 0, "last_mention": None, "recent": 0})
            cell["notes"] += 1
            if day and (cell["last_mention"] is None or day.isoformat() > cell["last_mention"]):
                cell["last_mention"] = day.isoformat()
            if day and day >= recent_from:
                cell["recent"] += 1
            product_notes.setdefault(name, set()).add(note.id)
            product_accounts.setdefault(name, set()).add(note.account_id)

    accounts = []
    for acc in db.query(Account).filter(Account.id.in_(list(account_notes) or [0])).all():
        accounts.append({"id": acc.id, "name": acc.name, "clusters": sorted(c.name for c in acc.clusters),
                         "total": len(account_notes[acc.id])})
    accounts.sort(key=lambda a: (-a["total"], a["name"].lower()))
    products = [{"name": n, "is_competitor": competitor.get(n, False), "total_notes": len(ids), "accounts": len(product_accounts[n])}
                for n, ids in product_notes.items()]
    products.sort(key=lambda p: (-p["total_notes"], p["name"].lower()))
    return {
        "products": products,
        "accounts": accounts,
        "cells": sorted(cells.values(), key=lambda c: (c["account_id"], c["product"].lower())),
        "period": {"days": days, "from": (today - timedelta(days=days)).isoformat() if days else None, "to": today.isoformat()},
    }


@router.get("/statistics/products")
def get_product_heatmap(
    days: Optional[int] = Query(None, ge=1, le=3650),
    account_ids: Optional[str] = Query(None, description="Comma separated account ids"),
    include_private: bool = Query(False, description="Also count personal accounts when no account_ids are given (left out by default)"),
    db: Session = Depends(get_db),
):
    return build_product_heatmap(db, days, _parse_ids(account_ids) or None, include_private)


def build_product_notes(db: Session, product: str, account_id: Optional[int] = None, days: Optional[int] = None, limit: int = 100, include_private: bool = False) -> Dict[str, Any]:
    rows = []
    names = {a.id: a.name for a in db.query(Account).all()}
    for note, day, _hit in _mentions(db, days, [account_id] if account_id else None, product, include_private):
        rows.append({
            "id": note.id, "title": note.title or "", "date": day.isoformat() if day else None,
            "account_id": note.account_id, "account_name": names.get(note.account_id, ""),
            "is_sensitive": bool(note.is_sensitive),
        })
    rows.sort(key=lambda r: (r["date"] or "", r["id"]), reverse=True)
    return {"product": product, "total": len(rows), "notes": rows[:limit]}


@router.get("/statistics/products/notes")
def get_product_notes(
    product: str = Query(..., min_length=1),
    account_id: Optional[int] = None,
    days: Optional[int] = Query(None, ge=1, le=3650),
    limit: int = Query(100, ge=1, le=200),
    include_private: bool = Query(False, description="Also personal accounts when no account_id is given"),
    db: Session = Depends(get_db),
):
    return build_product_notes(db, product, account_id, days, limit, include_private)
