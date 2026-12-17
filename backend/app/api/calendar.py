"""
Calendar API Endpoints (ICS)
============================

Download due activities and dated notes as ``.ics``, subscribe to a feed of open activities, and import
an ``.ics`` event as a meeting note (BL-036). Feature flag ``calendar_ics`` (default on, Settings -> Admin);
requests return ``403`` while it is off. See ``services/calendar_ics.py`` for the exact format.

Every event is a timed **busy block 08:00-20:00 on the due date** (an activity with ``due_time`` starts at that time and ends at
``due_end_time``, else 30 minutes later) in the local time zone (``tz`` query
parameter, else ``CALENDAR_TIMEZONE``, else the computer's zone, else UTC), ``METHOD:PUBLISH``, no organizer.

Endpoints:
    GET  /api/calendar/activities/{id}.ics   - One activity (needs a due date and "Show in my calendar" on, else 422). ``tz`` optional.
    GET  /api/calendar/notes/{id}.ics        - One note with a date (``due_date``, else 422). ``tz`` optional.
    GET  /api/calendar/feed.ics              - (``HEAD`` works too: calendar apps probe a subscription with it.)
                                               Subscribable feed of OPEN activities (open / in progress, not
                                               archived) that have a due date and "Show in my calendar" on
                                               (``include_in_calendar``, default on), at most 500, soonest first.
                                               Filters: ``account_id``, ``person_id`` (one person) and ``person_ids``
                                               (comma separated; activities assigned to ANY of them, union with
                                               ``person_id``, empty entries ignored, non-integers answer 422),
                                               ``customer_id``, ``overdue=true`` (only activities due before
                                               today), ``include_private=true`` (also activities of personal
                                               accounts; left out by default unless ``account_id`` is given), ``tz``.
    GET  /api/calendar/info                  - Feed URL (https and webcal), time zone, hours, and flag state for Settings.
    POST /api/calendar/import/preview        - Multipart ``file`` (.ics) or ``raw_text``: every event with duplicate
                                               state (by UID) and contact suggestions. Writes nothing.
    POST /api/calendar/import                - Create a meeting note from one event (``uid`` or ``index``, default 0).
                                               Also ``account_id`` (default account when omitted), ``person_ids`` /
                                               ``customer_ids`` (JSON list or comma separated; nothing is assigned
                                               unless given), ``is_sensitive``, ``allow_duplicate``.

Sensitive notes contribute their title only to descriptions. People have no e-mail address in Bublex, so
only customer contacts with an e-mail become ``ATTENDEE``s.

Related Files:
    - app/services/calendar_ics.py: format and event building
    - app/services/calendar_import.py: parsing and note creation
    - app/api/mcp_manage.py: bublex_export_ics, bublex_import_ics
    - frontend/src/components/settings/sections/CalendarSection.tsx
"""
import json
import os
from datetime import date
from typing import List, Optional, Union

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.features import is_enabled
from app.models.action_item import ActionItem, ActionItemNote, ActionItemPerson, ActionItemStatus
from app.models.note import Note as NoteModel
from app.services import calendar_ics, calendar_import
from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts
from app.services.person_filter import PERSON_IDS_DESCRIPTION, person_ids_or_422
from app.services.calendar_import import CalendarImportError

router = APIRouter(prefix="/calendar")

FEED_LIMIT = 500
ICS_MEDIA_TYPE = "text/calendar; charset=utf-8"


def _require_enabled(db: Session) -> None:
    if not is_enabled(db, "calendar_ics"):
        raise HTTPException(status_code=403, detail="Calendar export/import is switched off (Settings → Admin → Features).")


def _tz(tz: Optional[str]) -> Optional[str]:
    try:
        return calendar_ics.resolve_timezone(tz)[0]
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


def _ics_response(text: str, filename: str, attachment: bool = True) -> Response:
    headers = {"Content-Disposition": f'{"attachment" if attachment else "inline"}; filename="{filename}"', "Cache-Control": "no-cache"}
    return Response(content=text.encode("utf-8"), media_type=ICS_MEDIA_TYPE, headers=headers)


def feed_query(db: Session, account_id: Optional[int] = None, person_id: Optional[int] = None, customer_id: Optional[int] = None, overdue: bool = False, person_ids: Union[str, List[int], None] = None, include_private: bool = False):
    """Open, non-archived activities with a due date (the feed and the MCP export share this).

    ``person_id`` and ``person_ids`` are combined (any of them matches).
    """
    query = (
        db.query(ActionItem)
        .options(
            selectinload(ActionItem.account),
            selectinload(ActionItem.assigned_customers),
            selectinload(ActionItem.person_assignments).selectinload(ActionItemPerson.person),
            selectinload(ActionItem.note_assignments).selectinload(ActionItemNote.note),
        )
        .filter(ActionItem.due_date.isnot(None), ActionItem.is_archived.is_(False), ActionItem.include_in_calendar.is_(True))
        .filter(ActionItem.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]))
    )
    if account_id is not None:
        query = query.filter(ActionItem.account_id == account_id)
    else:  # activities of archived accounts stay out of the feeds
        query = exclude_personal_accounts(exclude_archived_accounts(query, ActionItem.account_id), ActionItem.account_id, include_private)
    wanted_people = person_ids_or_422(person_id, person_ids)
    if wanted_people:
        query = query.filter(ActionItem.person_assignments.any(ActionItemPerson.person_id.in_(wanted_people)))
    if customer_id is not None:
        from app.models.customer import Customer

        query = query.filter(ActionItem.assigned_customers.any(Customer.id == customer_id))
    if overdue:
        query = query.filter(ActionItem.due_date < date.today())
    return query.order_by(ActionItem.due_date, ActionItem.id).limit(FEED_LIMIT)


def activity_ics(db: Session, activity_id: int, tz: Optional[str] = None) -> str:
    item = (
        db.query(ActionItem)
        .options(
            selectinload(ActionItem.account),
            selectinload(ActionItem.assigned_customers),
            selectinload(ActionItem.person_assignments).selectinload(ActionItemPerson.person),
            selectinload(ActionItem.note_assignments).selectinload(ActionItemNote.note),
        )
        .filter(ActionItem.id == activity_id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Activity not found")
    if item.due_date is None:
        raise HTTPException(status_code=422, detail="This activity has no due date, so it cannot be put into a calendar.")
    if item.include_in_calendar is False:
        raise HTTPException(status_code=422, detail="This activity is set to stay out of the calendar (Show in my calendar is off).")
    return calendar_ics.build_calendar([calendar_ics.activity_event(item)], tz)


def note_ics(db: Session, note_id: int, tz: Optional[str] = None) -> str:
    note = (
        db.query(NoteModel)
        .options(selectinload(NoteModel.account), selectinload(NoteModel.assigned_customers))
        .filter(NoteModel.id == note_id)
        .first()
    )
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    if note.due_date is None:
        raise HTTPException(status_code=422, detail="This note has no date, so it cannot be put into a calendar.")
    return calendar_ics.build_calendar([calendar_ics.note_event(note)], tz)


def feed_ics(db: Session, **filters) -> tuple:
    tz = filters.pop("tz", None)
    items = feed_query(db, **filters).all()
    events = [calendar_ics.activity_event(i) for i in items]
    return calendar_ics.build_calendar(events, tz, calendar_name="Bublex activities", refresh_hours=1), len(events)


@router.get("/activities/{activity_id}.ics")
def download_activity_ics(activity_id: int, tz: Optional[str] = None, db: Session = Depends(get_db)):
    """One activity as an .ics file."""
    _require_enabled(db)
    _tz(tz)
    return _ics_response(activity_ics(db, activity_id, tz), f"bublex-activity-{activity_id}.ics")


@router.get("/notes/{note_id}.ics")
def download_note_ics(note_id: int, tz: Optional[str] = None, db: Session = Depends(get_db)):
    """One dated note (meeting) as an .ics file."""
    _require_enabled(db)
    _tz(tz)
    return _ics_response(note_ics(db, note_id, tz), f"bublex-note-{note_id}.ics")


@router.api_route("/feed.ics", methods=["GET", "HEAD"])
def calendar_feed(
    account_id: Optional[int] = None,
    person_id: Optional[int] = None,
    person_ids: Optional[str] = Query(default=None, description=PERSON_IDS_DESCRIPTION),
    customer_id: Optional[int] = None,
    overdue: bool = False,
    include_private: bool = Query(default=False, description="Also activities of personal accounts when no account_id is given"),
    tz: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """Subscribable calendar of open activities with a due date (one person, or any of several with ``person_ids``)."""
    _require_enabled(db)
    _tz(tz)
    text, _count = feed_ics(db, account_id=account_id, person_id=person_id, person_ids=person_ids, customer_id=customer_id, overdue=overdue, include_private=include_private, tz=tz)
    return _ics_response(text, "bublex-activities.ics", attachment=False)


@router.get("/info")
def calendar_info(request: Request, db: Session = Depends(get_db)):
    """What Settings -> Calendar shows: flag, time zone, hours and the feed URL."""
    name, _zone = calendar_ics.resolve_timezone(None)
    start, end = calendar_ics.day_window()
    base = str(request.base_url).rstrip("/").replace("127.0.0.1", "localhost")
    feed = f"{base}/api/calendar/feed.ics"
    # With a login a calendar app cannot log in: the address then carries its own token (Settings -> Security renews it).
    from app.services import auth_service

    login_feed = auth_service.env_mode() != "off" and (auth_service.password_set() or auth_service.required_for(request.client.host if request.client else None, request.headers)[0])
    return {
        "enabled": is_enabled(db, "calendar_ics"),
        "timezone": name,
        "timezone_from": "CALENDAR_TIMEZONE" if os.getenv("CALENDAR_TIMEZONE", "").strip() else "this computer",
        "day_start": start.strftime("%H:%M"),
        "day_end": end.strftime("%H:%M"),
        "feed_url": feed,
        # Append it as ``token=...`` to the subscription address (the web interface does); None without a login.
        "feed_token": auth_service.feed_token() if login_feed else None,
        "webcal_url": feed.replace("https://", "webcal://", 1).replace("http://", "webcal://", 1),
        "public_url": calendar_ics.public_url(),
        "feed_limit": FEED_LIMIT,
    }


def _ids(value: Optional[str]) -> List[int]:
    if not value or not value.strip():
        return []
    try:
        data = json.loads(value) if value.strip().startswith("[") else [v for v in value.split(",") if v.strip()]
        return [int(v) for v in data]
    except (ValueError, TypeError):
        raise HTTPException(status_code=422, detail="Ids must be a JSON list or comma separated integers.")


async def _read_input(file: Optional[UploadFile], raw_text: Optional[str]) -> bytes:
    if file is not None:
        return await file.read(calendar_import.MAX_ICS_BYTES + 1)
    if raw_text and raw_text.strip():
        return raw_text.encode("utf-8")
    raise HTTPException(status_code=422, detail="Send an .ics file or the pasted calendar text.")


@router.post("/import/preview")
async def preview_import(file: Optional[UploadFile] = File(None), raw_text: Optional[str] = Form(None), db: Session = Depends(get_db)):
    """Parse an .ics file; shows events, duplicates (by UID) and contact suggestions. Writes nothing."""
    _require_enabled(db)
    data = await _read_input(file, raw_text)
    try:
        return calendar_import.preview_ics(db, data)
    except CalendarImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.post("/import")
async def import_event(
    file: Optional[UploadFile] = File(None),
    raw_text: Optional[str] = Form(None),
    uid: Optional[str] = Form(None),
    index: Optional[int] = Form(None),
    account_id: Optional[int] = Form(None),
    person_ids: Optional[str] = Form(None),
    customer_ids: Optional[str] = Form(None),
    is_sensitive: bool = Form(False),
    allow_duplicate: bool = Form(False),
    db: Session = Depends(get_db),
):
    """Create a meeting note from one calendar event; a known UID returns the existing note (``duplicate: true``)."""
    _require_enabled(db)
    data = await _read_input(file, raw_text)
    try:
        return calendar_import.import_ics(
            db, data, uid=uid, index=index, account_id=account_id, person_ids=_ids(person_ids), customer_ids=_ids(customer_ids),
            is_sensitive=is_sensitive, allow_duplicate=allow_duplicate, source="upload" if file is not None else "paste",
        )
    except CalendarImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
