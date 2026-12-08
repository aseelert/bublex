"""
History API
===========

The append-only change log behind the History popovers (account, activity, opportunity) and the MCP tool
``bublex_get_history``. Rows are written by one hook (``app/services/entity_history.py``) whenever an account,
activity, opportunity, person or customer contact is created, changed, archived, restored or deleted, and when a note
is created, archived, restored or deleted (note text is never copied here: notes have their own versions, and a
sensitive note is stored as ``(sensitive note)``).

Endpoint:
    GET /api/history - Events, newest first

Query parameters:
    - entity_type: ``account`` | ``activity`` | ``opportunity`` | ``person`` | ``customer`` | ``note`` | ``history``
      (``action_item`` is accepted for ``activity``; ``history`` rows say how many old rows a sweep removed)
    - entity_id: one record (use with entity_type)
    - account_id: the account's own events and those of its activities, opportunities and notes
    - since: ISO date or timestamp (UTC when it has no offset); only newer events
    - action: ``create`` | ``update`` | ``archive`` | ``restore`` | ``delete``
    - source: ``ui`` | ``mcp`` | ``assistant`` | ``import`` | ``system``
    - include_private: without ``account_id``, also events of personal accounts (left out by default)
    - limit: 1-500, default 50

Response: ``{total, count, events: [{id, entity_type, entity_id, account_id, label, action, changed_fields,
source, created_at}]}``; ``changed_fields`` is ``{field: [old, new]}`` (long text is cut).

Retention: 365 days (``BUBLEX_HISTORY_DAYS``). A daily sweep removes older rows, logs the count and leaves one
``history`` row saying so. Switch the writer off with the feature flag ``entity_history``.

Related Files:
    - app/models/entity_event.py, app/services/entity_history.py
    - app/api/mcp.py: bublex_get_history
    - frontend/src/services/api/history.api.ts, components/common/HistoryPopover.tsx
"""
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import entity_history

router = APIRouter()


@router.get("/history")
def get_history(
    entity_type: Optional[str] = Query(None),
    entity_id: Optional[int] = Query(None, ge=1),
    account_id: Optional[int] = Query(None, ge=1),
    since: Optional[str] = Query(None),
    action: Optional[str] = Query(None),
    source: Optional[str] = Query(None),
    include_private: bool = Query(False),
    limit: int = Query(50, ge=1, le=500),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        return entity_history.list_events(db, entity_type, entity_id, account_id, since, limit, action, source, include_private)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
