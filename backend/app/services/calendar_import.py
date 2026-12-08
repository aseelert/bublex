"""
Calendar import (ICS)
=====================

Reads an ``.ics`` file (an invitation saved from Outlook/Exchange/Apple Mail, a calendar export) with
the ``icalendar`` package and pre-creates a **meeting note** from one of its events.

* The note gets the event title, the start date (converted to the configured local time zone, see
  ``services/calendar_ics.py``), the location (note type *onsite* when the location is a place,
  *customer* when it is empty or a link such as a Teams URL), and a text block with when / where /
  organizer / attendees / description. Text is stored escaped (``<`` -> ``&lt;``) because notes render
  Markdown and raw HTML.
* Attendees are **suggestions only**: customer contacts are matched by e-mail address, people by name.
  Nobody is created or assigned unless the caller passes ``person_ids`` / ``customer_ids``.
* The event ``UID`` is remembered (``calendar_imports``); importing it again returns the existing note
  unless ``allow_duplicate``. A recurring event imports only its first date (stated in the result).
* Limits: 5 MB per file and 200 events per file.
"""
from __future__ import annotations

from app.services.entity_history import as_source
import hashlib
import logging
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.calendar_import import CalendarImport
from app.models.note import Note as NoteModel
from app.services import calendar_ics
from app.services.email_capture import escape_body, match_addresses

logger = logging.getLogger(__name__)

MAX_ICS_BYTES = 5 * 1024 * 1024
MAX_EVENTS = 200
SOURCES = ("upload", "paste", "mcp")


class CalendarImportError(ValueError):
    """The file cannot be used (empty, too large, not an iCalendar file, unknown event)."""


@dataclass
class ParsedEvent:
    index: int
    uid: str
    summary: str
    day: Optional[date]
    start: Optional[str]  # local wall clock, "YYYY-MM-DD HH:MM" or "YYYY-MM-DD" for all-day events
    end: Optional[str]
    all_day: bool
    timezone: str
    location: str
    description: str
    organizer: Optional[Dict[str, str]]
    attendees: List[Dict[str, str]]
    status: Optional[str]
    recurring: bool
    method: Optional[str] = None
    extra: Dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> Dict[str, Any]:
        return {
            "index": self.index, "uid": self.uid, "summary": self.summary, "date": self.day.isoformat() if self.day else None,
            "start": self.start, "end": self.end, "all_day": self.all_day, "timezone": self.timezone, "location": self.location,
            "description": self.description, "organizer": self.organizer, "attendees": self.attendees, "status": self.status,
            "recurring": self.recurring,
        }


def _icalendar():
    try:
        import icalendar  # noqa: WPS433 - optional until `./scripts/bublex.sh setup` ran
    except ImportError as exc:  # pragma: no cover - depends on the environment
        raise CalendarImportError(
            "The 'icalendar' package is not installed. Run ./scripts/bublex.sh setup (it is listed in backend/requirements.txt) and restart the backend."
        ) from exc
    return icalendar


def _person(value: Any) -> Optional[Dict[str, str]]:
    """{'name', 'email'} from an ATTENDEE / ORGANIZER value (mailto: URI with an optional CN)."""
    if value is None:
        return None
    text = str(value).strip()
    email = text[7:] if text.lower().startswith("mailto:") else text
    email = email.strip()
    params = getattr(value, "params", {}) or {}
    name = str(params.get("CN", "")).strip().strip('"')
    if not email and not name:
        return None
    return {"name": name or email, "email": email if "@" in email else ""}


def _text(component: Any, key: str) -> str:
    value = component.get(key)
    return str(value).strip() if value is not None else ""


def _local(value: Any, tz) -> Tuple[Optional[datetime], Optional[date], bool]:
    """(local datetime, date, all_day) for a DTSTART/DTEND value; floating times are taken as local."""
    if isinstance(value, datetime):
        local = value.astimezone(tz) if value.tzinfo else value.replace(tzinfo=tz)
        return local, local.date(), False
    if isinstance(value, date):
        return None, value, True
    return None, None, False


def parse_ics(raw: bytes) -> Tuple[List[ParsedEvent], str]:
    """All events of the file (at most MAX_EVENTS) and the time-zone name used for display."""
    if not raw or not raw.strip():
        raise CalendarImportError("The calendar file is empty.")
    if len(raw) > MAX_ICS_BYTES:
        raise CalendarImportError(f"The calendar file is larger than {MAX_ICS_BYTES // (1024 * 1024)} MB.")
    icalendar = _icalendar()
    try:
        calendar = icalendar.Calendar.from_ical(raw)
    except Exception as exc:  # noqa: BLE001 - icalendar raises several types for malformed input
        raise CalendarImportError(f"This is not a readable iCalendar (.ics) file: {exc}") from exc
    tz_name, tz = calendar_ics.resolve_timezone(None)
    method = _text(calendar, "METHOD") or None

    events: List[ParsedEvent] = []
    for component in calendar.walk("VEVENT"):
        if len(events) >= MAX_EVENTS:
            break
        start_prop, end_prop = component.get("DTSTART"), component.get("DTEND")
        start_local, day, all_day = _local(start_prop.dt if start_prop is not None else None, tz)
        end_local, _end_day, _ = _local(end_prop.dt if end_prop is not None else None, tz)
        summary = _text(component, "SUMMARY") or "(no title)"
        uid = _text(component, "UID") or "noid:" + hashlib.sha256(f"{summary}|{day}|{start_local}".encode()).hexdigest()
        attendees_raw = component.get("ATTENDEE")
        if attendees_raw is None:
            attendees_raw = []
        elif not isinstance(attendees_raw, list):
            attendees_raw = [attendees_raw]
        attendees = [p for p in (_person(a) for a in attendees_raw) if p]
        if all_day:
            start_text, end_text = day.isoformat() if day else None, None
        else:
            start_text = start_local.strftime("%Y-%m-%d %H:%M") if start_local else None
            end_text = end_local.strftime("%Y-%m-%d %H:%M") if end_local else None
        events.append(ParsedEvent(
            index=len(events), uid=uid, summary=summary[:500], day=day, start=start_text, end=end_text, all_day=all_day, timezone=tz_name,
            location=_text(component, "LOCATION")[:500], description=calendar_ics.plain_text(_text(component, "DESCRIPTION")),
            organizer=_person(component.get("ORGANIZER")), attendees=attendees, status=_text(component, "STATUS") or None,
            recurring=component.get("RRULE") is not None, method=method,
        ))
    if not events:
        raise CalendarImportError("The file contains no events.")
    return events, tz_name


def _select(events: List[ParsedEvent], uid: Optional[str], index: Optional[int]) -> ParsedEvent:
    if uid:
        for event in events:
            if event.uid == uid:
                return event
        raise CalendarImportError(f"No event with UID '{uid}' in the file.")
    position = 0 if index is None else index
    if not 0 <= position < len(events):
        raise CalendarImportError(f"Event index {position} is out of range (the file has {len(events)} events).")
    return events[position]


def _existing(db: Session, uid: str) -> Optional[Dict[str, Any]]:
    row = db.query(CalendarImport).filter(CalendarImport.uid == uid, CalendarImport.note_id.isnot(None)).order_by(CalendarImport.id.desc()).first()
    note = db.query(NoteModel).filter(NoteModel.id == row.note_id).first() if row else None
    return {"note_id": note.id, "title": note.title, "account_id": note.account_id} if note else None


def _pairs(event: ParsedEvent) -> List[Tuple[str, str, str]]:
    pairs = []
    if event.organizer and event.organizer["email"]:
        pairs.append(("organizer", event.organizer["name"], event.organizer["email"]))
    pairs += [("attendee", a["name"], a["email"]) for a in event.attendees if a["email"]]
    return pairs


def preview_ics(db: Session, raw: bytes) -> Dict[str, Any]:
    """Every event with its duplicate state and contact suggestions. Writes nothing."""
    events, tz_name = parse_ics(raw)
    out = []
    for event in events:
        item = event.as_dict()
        item["duplicate"] = _existing(db, event.uid)
        item["suggestions"] = match_addresses(db, _pairs(event))
        out.append(item)
    return {"timezone": tz_name, "method": events[0].method, "events": out}


def _fmt_who(person: Dict[str, str]) -> str:
    return f"{person['name']} ({person['email']})" if person["email"] and person["email"] != person["name"] else person["name"]


def build_content(event: ParsedEvent) -> str:
    when = event.start or "date unknown"
    if event.end and not event.all_day:
        when += f" – {event.end[11:]}" if event.end[:10] == (event.start or "")[:10] else f" – {event.end}"
    lines = [f"**When:** {when}" + ("" if event.all_day else f" ({event.timezone})")]
    if event.location:
        lines.append(f"**Where:** {event.location}")
    if event.organizer:
        lines.append(f"**Organizer:** {_fmt_who(event.organizer)}")
    if event.attendees:
        lines.append("**Attendees:** " + ", ".join(_fmt_who(a) for a in event.attendees))
    if event.status and event.status.upper() == "CANCELLED":
        lines.append("**Status:** cancelled")
    if event.recurring:
        lines.append("**Note:** this is a recurring event; only its first date was imported.")
    header = "  \n".join(line.replace("<", "&lt;").replace("![", "!\\[") for line in lines)
    body = escape_body(event.description) if event.description else ""
    return header + ("\n\n---\n\n" + body if body else "")


def _is_place(location: str) -> bool:
    return bool(location) and not location.lower().startswith(("http://", "https://", "microsoft teams", "zoom"))


@as_source("import")
def import_ics(
    db: Session,
    raw: bytes,
    *,
    uid: Optional[str] = None,
    index: Optional[int] = None,
    account_id: Optional[int] = None,
    person_ids: Optional[List[int]] = None,
    customer_ids: Optional[List[int]] = None,
    is_sensitive: bool = False,
    allow_duplicate: bool = False,
    source: str = "upload",
) -> Dict[str, Any]:
    """Create a meeting note from one event; a known UID returns the existing note instead."""
    from app.api.notes import create_note
    from app.schemas.note import NoteCreate
    from app.services.default_account import get_or_create_default_account

    events, _tz = parse_ics(raw)
    event = _select(events, uid, index)
    suggestions = match_addresses(db, _pairs(event))

    account = None
    if account_id is not None:
        account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
        if not account:
            raise CalendarImportError(f"Account {account_id} not found")

    existing = None if allow_duplicate else _existing(db, event.uid)
    if existing:
        return {"created": False, "duplicate": True, "note": existing, "event": event.as_dict(), "suggestions": suggestions}

    if account is None:
        account = get_or_create_default_account(db)
        db.commit()

    payload = NoteCreate(
        title=event.summary, content=build_content(event), due_date=event.day, meeting_type="onsite" if _is_place(event.location) else "customer",
        is_sensitive=bool(is_sensitive), location_address=event.location or None, location_visited=_is_place(event.location),
        assigned_person_ids=list(person_ids or []), customer_ids=list(customer_ids or []) or None,
    )
    note = create_note(account.id, payload, db)
    db.add(CalendarImport(uid=event.uid, note_id=note["id"], summary=event.summary[:500], source=source if source in SOURCES else "upload"))
    db.commit()

    assigned_customers = {c.id for c in (note.get("assigned_customers") or [])}
    assigned_people = {p.id for p in (note.get("assigned_persons") or [])}
    return {
        "created": True,
        "duplicate": False,
        "note": {"note_id": note["id"], "title": note["title"], "account_id": account.id, "account_name": account.name,
                 "due_date": event.day.isoformat() if event.day else None, "meeting_type": note["meeting_type"], "is_sensitive": bool(is_sensitive)},
        "event": event.as_dict(),
        "suggestions": {
            "customers": [c for c in suggestions["customers"] if c["id"] not in assigned_customers],
            "people": [p for p in suggestions["people"] if p["id"] not in assigned_people],
            "account_ids": suggestions["account_ids"],
        },
    }
