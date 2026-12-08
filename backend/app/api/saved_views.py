"""
Saved Views API Endpoints
=========================

Named filter presets ("saved views" / smart lists) stored on the server, so they follow the user
across browsers (BL-032). They replace the presets that lived in one browser's localStorage.

Endpoints:
    GET    /api/saved-views              - List views, optional ``scope`` filter, ordered by position
    POST   /api/saved-views              - Create a view (409 when the name is taken in that scope)
    GET    /api/saved-views/{id}         - One view
    PUT    /api/saved-views/{id}         - Rename, replace the filters or change the position
    DELETE /api/saved-views/{id}         - Delete a view (204)
    POST   /api/saved-views/import       - Idempotent bulk import (used once for old localStorage presets);
                                           views whose name already exists in the scope are skipped

Fields of a view:
    - scope: ``accounts`` | ``notes`` | ``activities``
    - name: 1-80 characters, unique per scope ignoring case
    - filters: JSON object (at most 8 KB), keys depend on the scope:
        accounts   -> person_ids (list of int), search (str), only_with_notes (bool)   [Filters menu]
        notes      -> meeting_type, tags, assigned_person_id, date_from, date_to, location_visited, search
        activities -> person_ids (list of int; -1 = Unassigned), account_ids (list of int), statuses (list of open|in_progress|completed|cancelled),
                      due (overdue|week), search (str), show_archived (bool), order_by (position|due_date|created_at),
                      group_by (none|due|status|owner|account)   [Activities page, Save view]
      The server stores the object as given; the frontend ignores keys it does not know.
      Several people: the person picker saves ``person_ids`` (a list). Views saved before that hold a single
      ``person_id`` (int); the frontend still reads it, so old views keep working without a migration.
    - position: order inside the scope, lowest first (new views go last)

Related Files:
    - app/models/saved_view.py: SavedView model
    - app/api/mcp_manage.py: bublex_list/create/update/delete_saved_view(s)
    - frontend/src/services/api/saved-views.api.ts, hooks/useSavedViews.ts, components/common/FilterMenu.tsx
"""
import json
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.saved_view import SAVED_VIEW_SCOPES, SavedView as SavedViewModel

router = APIRouter()

MAX_NAME_LENGTH = 80
MAX_FILTER_BYTES = 8 * 1024
MAX_IMPORT = 100


class SavedViewResponse(BaseModel):
    """A saved view."""
    id: int
    scope: str
    name: str
    filters: Dict[str, Any]
    position: int
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class SavedViewCreate(BaseModel):
    scope: str
    name: str
    filters: Dict[str, Any] = Field(default_factory=dict)


class SavedViewUpdate(BaseModel):
    name: Optional[str] = None
    filters: Optional[Dict[str, Any]] = None
    position: Optional[int] = Field(default=None, ge=0)


class SavedViewImport(BaseModel):
    views: List[SavedViewCreate]


class SavedViewImportResult(BaseModel):
    imported: int
    skipped: int


# --------------------------------------------------------------------------- shared helpers (REST + MCP)


def clean_scope(scope: Any) -> str:
    value = str(scope or "").strip().lower()
    if value not in SAVED_VIEW_SCOPES:
        raise ValueError(f"scope must be one of: {', '.join(SAVED_VIEW_SCOPES)}")
    return value


def clean_name(name: Any) -> str:
    value = " ".join(str(name or "").split())
    if not value:
        raise ValueError("name cannot be empty")
    if len(value) > MAX_NAME_LENGTH:
        raise ValueError(f"name is longer than {MAX_NAME_LENGTH} characters")
    return value


def clean_filters(filters: Any) -> Dict[str, Any]:
    if not isinstance(filters, dict):
        raise ValueError("filters must be an object")
    try:
        size = len(json.dumps(filters, ensure_ascii=False).encode("utf-8"))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"filters must be JSON: {exc}") from exc
    if size > MAX_FILTER_BYTES:
        raise ValueError(f"filters are larger than {MAX_FILTER_BYTES // 1024} KB")
    return filters


def find_by_name(db: Session, scope: str, name: str, exclude_id: Optional[int] = None) -> Optional[SavedViewModel]:
    """The view with this name in the scope, ignoring case."""
    query = db.query(SavedViewModel).filter(
        SavedViewModel.scope == scope, func.lower(SavedViewModel.name) == name.lower()
    )
    if exclude_id is not None:
        query = query.filter(SavedViewModel.id != exclude_id)
    return query.first()


def next_position(db: Session, scope: str) -> int:
    top = db.query(func.max(SavedViewModel.position)).filter(SavedViewModel.scope == scope).scalar()
    return 0 if top is None else top + 1


def list_views(db: Session, scope: Optional[str] = None) -> List[SavedViewModel]:
    query = db.query(SavedViewModel)
    if scope:
        query = query.filter(SavedViewModel.scope == scope)
    return query.order_by(SavedViewModel.scope, SavedViewModel.position, SavedViewModel.id).all()


def serialize(view: SavedViewModel) -> Dict[str, Any]:
    return {
        "id": view.id,
        "scope": view.scope,
        "name": view.name,
        "filters": view.filters or {},
        "position": view.position,
        "created_at": view.created_at.isoformat() if view.created_at else None,
        "updated_at": view.updated_at.isoformat() if view.updated_at else None,
    }


def _bad_request(exc: ValueError) -> HTTPException:
    return HTTPException(status_code=422, detail=str(exc))


def _get_or_404(db: Session, view_id: int) -> SavedViewModel:
    view = db.query(SavedViewModel).filter(SavedViewModel.id == view_id).first()
    if not view:
        raise HTTPException(status_code=404, detail="Saved view not found")
    return view


# --------------------------------------------------------------------------- endpoints


@router.get("/saved-views", response_model=List[SavedViewResponse])
def list_saved_views(scope: Optional[str] = Query(default=None), db: Session = Depends(get_db)):
    """List saved views, optionally for one scope, ordered by position."""
    try:
        wanted = clean_scope(scope) if scope else None
    except ValueError as exc:
        raise _bad_request(exc)
    return [serialize(view) for view in list_views(db, wanted)]


@router.post("/saved-views/import", response_model=SavedViewImportResult)
def import_saved_views(payload: SavedViewImport, db: Session = Depends(get_db)):
    """Import views in bulk; names that already exist in their scope are skipped (safe to repeat)."""
    if len(payload.views) > MAX_IMPORT:
        raise HTTPException(status_code=422, detail=f"At most {MAX_IMPORT} views per import")
    imported = skipped = 0
    for item in payload.views:
        try:
            scope, name, filters = clean_scope(item.scope), clean_name(item.name), clean_filters(item.filters)
        except ValueError:
            skipped += 1
            continue
        if find_by_name(db, scope, name):
            skipped += 1
            continue
        try:
            with db.begin_nested():  # a concurrent import of the same name must not abort the others
                db.add(SavedViewModel(scope=scope, name=name, filters=filters, position=next_position(db, scope)))
        except IntegrityError:
            skipped += 1
            continue
        imported += 1
    db.commit()
    return {"imported": imported, "skipped": skipped}


@router.post("/saved-views", response_model=SavedViewResponse, status_code=201)
def create_saved_view(payload: SavedViewCreate, db: Session = Depends(get_db)):
    """Create a saved view."""
    try:
        scope, name, filters = clean_scope(payload.scope), clean_name(payload.name), clean_filters(payload.filters)
    except ValueError as exc:
        raise _bad_request(exc)
    if find_by_name(db, scope, name):
        raise HTTPException(status_code=409, detail=f"A view named '{name}' already exists")
    view = SavedViewModel(scope=scope, name=name, filters=filters, position=next_position(db, scope))
    db.add(view)
    db.commit()
    db.refresh(view)
    return serialize(view)


@router.get("/saved-views/{view_id}", response_model=SavedViewResponse)
def get_saved_view(view_id: int, db: Session = Depends(get_db)):
    return serialize(_get_or_404(db, view_id))


@router.put("/saved-views/{view_id}", response_model=SavedViewResponse)
def update_saved_view(view_id: int, payload: SavedViewUpdate, db: Session = Depends(get_db)):
    """Rename a view, replace its filters or change its position."""
    view = _get_or_404(db, view_id)
    try:
        if payload.name is not None:
            name = clean_name(payload.name)
            if find_by_name(db, view.scope, name, exclude_id=view.id):
                raise HTTPException(status_code=409, detail=f"A view named '{name}' already exists")
            view.name = name
        if payload.filters is not None:
            view.filters = clean_filters(payload.filters)
    except ValueError as exc:
        raise _bad_request(exc)
    if payload.position is not None:
        view.position = payload.position
    db.commit()
    db.refresh(view)
    return serialize(view)


@router.delete("/saved-views/{view_id}", status_code=204)
def delete_saved_view(view_id: int, db: Session = Depends(get_db)):
    view = _get_or_404(db, view_id)
    db.delete(view)
    db.commit()
    return Response(status_code=204)
