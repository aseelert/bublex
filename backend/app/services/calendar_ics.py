"""
Calendar export (ICS)
=====================

Turns due activities and dated notes into an iCalendar (RFC 5545) file that Outlook/Exchange and
Apple Calendar (and Apple Mail's "Add to calendar") accept. Standard library only (``zoneinfo``);
the tests parse the output back with the independent ``icalendar`` package.

Interpretation of "block the day" (BL-036)
    Activities and notes only have a *date*, no time. Every event is a **timed busy block from 08:00
    to 20:00 on that date in the configured local time zone** (not an all-day event, because Exchange
    shows all-day events as "free"): ``TRANSP:OPAQUE``, ``X-MICROSOFT-CDO-BUSYSTATUS:BUSY``,
    ``X-MICROSOFT-CDO-ALLDAYEVENT:FALSE``, ``STATUS:CONFIRMED``. Change the hours with the environment
    variables ``CALENDAR_DAY_START`` / ``CALENDAR_DAY_END`` (``HH:MM``).

Time zone
    ``?tz=`` on the request, else ``CALENDAR_TIMEZONE`` (an IANA name such as ``Europe/Berlin``), else
    the computer's time zone, else UTC. There is no per-user time zone setting in Bublex. A matching
    ``VTIMEZONE`` is written; UTC uses ``Z`` times without ``VTIMEZONE``.

Updates replace the event
    ``UID`` is stable (``activity-<id>@synaptik.local``), ``LAST-MODIFIED``/``DTSTAMP`` come from the
    record's ``updated_at`` and ``SEQUENCE`` grows with it (minutes since 2020-01-01), so re-importing or
    refreshing a subscription replaces the event instead of duplicating it. ``METHOD:PUBLISH`` and no
    ``ORGANIZER``: importing never sends mail or asks for replies.

Content
    SUMMARY = title. DESCRIPTION = the description as plain text, owners, the text of the linked notes
    (**sensitive notes: title only**) and a link back; capped at ``DESCRIPTION_MAX`` characters.
    LOCATION = the linked note's address, else a customer contact's address, else the account's.
    ``ATTENDEE`` lines for assigned customer contacts that have an e-mail address (people have no e-mail
    address in Bublex, so they appear in the description only).
"""
from __future__ import annotations

import html
import os
import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from app import branding
from app.services.note_redaction import is_sensitive

CRLF = "\r\n"
PRODID = "-//Bublex//Notes Assistant//EN"
DESCRIPTION_MAX = 4000
NOTE_EXCERPT_MAX = 1500
MAX_LINKED_NOTES = 3
DEFAULT_EVENT_MINUTES = 30  # length of an activity that has a start time but no end time
UID_DOMAIN = os.getenv("CALENDAR_UID_DOMAIN", "").strip() or "synaptik.local"
_EPOCH_2020 = datetime(2020, 1, 1, tzinfo=timezone.utc)


# ----------------------------------------------------------------------------- configuration


def public_url() -> str:
    return (branding.env("PUBLIC_URL", "").strip() or "http://localhost:5173").rstrip("/")


def _hhmm(name: str, default: time) -> time:
    raw = os.getenv(name, "").strip()
    try:
        hour, minute = raw.split(":")
        return time(int(hour), int(minute))
    except (ValueError, AttributeError):
        return default


def day_window() -> Tuple[time, time]:
    """(start, end) of the busy block; falls back to 08:00-20:00 when unset or not ending after the start."""
    start, end = _hhmm("CALENDAR_DAY_START", time(8, 0)), _hhmm("CALENDAR_DAY_END", time(20, 0))
    return (time(8, 0), time(20, 0)) if end <= start else (start, end)


def system_timezone_name() -> str:
    """IANA name of this computer's time zone, or UTC when it cannot be determined."""
    candidates: List[str] = []
    tz_env = os.environ.get("TZ", "").lstrip(":").strip()
    if tz_env:
        candidates.append(tz_env)
    try:
        real = os.path.realpath("/etc/localtime")
        if "zoneinfo/" in real:
            candidates.append(real.split("zoneinfo/", 1)[1].removeprefix("posix/").removeprefix("right/"))
    except OSError:
        pass
    try:
        candidates.append(Path("/etc/timezone").read_text().strip())
    except OSError:
        pass
    for name in candidates:
        try:
            ZoneInfo(name)
            return name
        except (ZoneInfoNotFoundError, ValueError, OSError):
            continue
    return "UTC"


def resolve_timezone(name: Optional[str] = None) -> Tuple[str, ZoneInfo]:
    """Requested zone, else CALENDAR_TIMEZONE, else the system zone. Raises ValueError for an unknown name."""
    for source, candidate in (("tz", name), ("CALENDAR_TIMEZONE", os.getenv("CALENDAR_TIMEZONE"))):
        candidate = (candidate or "").strip()
        if candidate:
            try:
                return candidate, ZoneInfo(candidate)
            except (ZoneInfoNotFoundError, ValueError, OSError) as exc:
                if source == "tz":
                    raise ValueError(f"Unknown time zone '{candidate}' (use an IANA name such as Europe/Berlin)") from exc
    system = system_timezone_name()
    return system, ZoneInfo(system)


# ----------------------------------------------------------------------------- text helpers


def escape_text(value: str) -> str:
    """RFC 5545 TEXT escaping: backslash, semicolon, comma and line breaks."""
    value = value.replace("\r\n", "\n").replace("\r", "\n")
    value = "".join(ch for ch in value if ch == "\n" or ch == "\t" or ord(ch) >= 32)
    return value.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def quote_param(value: str) -> str:
    """A parameter value: double quotes when it contains : ; or , (a double quote itself is replaced)."""
    value = "".join(ch for ch in value if ord(ch) >= 32).replace('"', "'")
    return f'"{value}"' if re.search(r"[:;,]", value) else value


def fold_line(line: str) -> str:
    """Fold at 75 octets (RFC 5545 3.1) without splitting a UTF-8 character; continuation lines start with a space."""
    out: List[str] = []
    current: List[str] = []
    size = 0
    limit = 75
    for ch in line:
        width = len(ch.encode("utf-8"))
        if size + width > limit:
            out.append("".join(current))
            current, size, limit = [], 1, 75  # the leading space of the next line counts as one octet
        current.append(ch)
        size += width
    out.append("".join(current))
    return (CRLF + " ").join(out)


_TAG = re.compile(r"<[^>]+>")
_IMAGE = re.compile(r"!\[([^\]]*)\]\([^)]*\)")
_LINK = re.compile(r"\[([^\]]+)\]\(([^)\s]+)[^)]*\)")


def plain_text(text: Optional[str]) -> str:
    """Markdown/HTML to readable plain text for a calendar description."""
    if not text:
        return ""
    text = re.sub(r"(?is)<(script|style)\b.*?</\1>", "", text)
    text = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</li>", "\n", text)
    text = _TAG.sub("", text)
    text = html.unescape(text)
    text = _IMAGE.sub(lambda m: f"[{m.group(1)}]" if m.group(1) else "", text)
    text = _LINK.sub(lambda m: m.group(1) if m.group(1) == m.group(2) else f"{m.group(1)} ({m.group(2)})", text)
    text = re.sub(r"```[a-zA-Z0-9]*\n?", "", text)
    text = re.sub(r"(\*\*|__)(.+?)\1", r"\2", text)
    text = re.sub(r"(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])", r"\1", text)
    text = re.sub(r"(?<![\w])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w])", r"\1", text)
    text = text.replace("`", "")
    text = re.sub(r"(?m)^\s{0,3}#{1,6}\s*", "", text)
    text = re.sub(r"(?m)^\s*([-*_])\1{2,}\s*$", "", text)
    text = text.replace("\r\n", "\n").replace("\xa0", " ").replace("\\[", "[")
    text = re.sub(r"[ \t]+\n", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def cap(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: max(0, limit - 1)].rstrip() + "…"


# ----------------------------------------------------------------------------- events


@dataclass
class CalendarEvent:
    uid: str
    summary: str
    day: date
    start_time: Optional[time] = None  # with it the event is timed from start_time (else the day window)
    end_time: Optional[time] = None  # default start_time + DEFAULT_EVENT_MINUTES
    description: str = ""
    location: str = ""
    attendees: List[Tuple[str, str]] = field(default_factory=list)  # (name, email)
    status: str = "CONFIRMED"  # CONFIRMED | CANCELLED
    private: bool = False
    last_modified: Optional[datetime] = None  # timezone-aware UTC
    created: Optional[datetime] = None
    categories: List[str] = field(default_factory=list)
    url: str = ""


def _utc(value: Optional[datetime]) -> datetime:
    if value is None:
        return datetime.now(timezone.utc).replace(microsecond=0)
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)  # SQLite returns naive UTC
    return value.astimezone(timezone.utc).replace(microsecond=0)


def sequence_for(modified: datetime) -> int:
    """Grows with every change: minutes since 2020-01-01 UTC."""
    return max(0, int((_utc(modified) - _EPOCH_2020).total_seconds() // 60))


def _fmt_utc(value: datetime) -> str:
    return _utc(value).strftime("%Y%m%dT%H%M%SZ")


def _fmt_offset(delta: timedelta) -> str:
    total = int(delta.total_seconds())
    sign = "+" if total >= 0 else "-"
    total = abs(total)
    return f"{sign}{total // 3600:02d}{(total % 3600) // 60:02d}"


def _transitions(tz: ZoneInfo, start: date, end: date) -> List[Tuple[datetime, timedelta, timedelta]]:
    """(instant UTC, offset before, offset after) for every UTC-offset change between two dates."""
    out = []
    day = start
    prev_noon = datetime.combine(day, time(12), tzinfo=timezone.utc)
    prev_offset = prev_noon.astimezone(tz).utcoffset()
    while day < end:
        day += timedelta(days=1)
        noon = datetime.combine(day, time(12), tzinfo=timezone.utc)
        offset = noon.astimezone(tz).utcoffset()
        if offset != prev_offset:
            lo, hi = prev_noon, noon  # offset at lo is prev_offset, at hi is offset
            while (hi - lo).total_seconds() > 1:
                mid = lo + (hi - lo) / 2
                if mid.astimezone(tz).utcoffset() == prev_offset:
                    lo = mid
                else:
                    hi = mid
            out.append((hi.replace(microsecond=0), prev_offset, offset))
        prev_noon, prev_offset = noon, offset
    return out


def vtimezone(name: str, tz: ZoneInfo, first: date, last: date) -> List[str]:
    """VTIMEZONE lines covering ``first - 1 year`` .. ``last + 1 year`` (explicit observances, no RRULE)."""
    start = date(first.year - 1, 1, 1)
    end = date(last.year + 1, 12, 31)
    initial = datetime.combine(start, time(12), tzinfo=timezone.utc).astimezone(tz)
    lines = ["BEGIN:VTIMEZONE", f"TZID:{name}"]

    def observance(dtstart: datetime, offset_from: timedelta, at: datetime) -> None:
        daylight = bool(at.dst())
        kind = "DAYLIGHT" if daylight else "STANDARD"
        lines.extend([
            f"BEGIN:{kind}",
            f"DTSTART:{dtstart.strftime('%Y%m%dT%H%M%S')}",
            f"TZOFFSETFROM:{_fmt_offset(offset_from)}",
            f"TZOFFSETTO:{_fmt_offset(at.utcoffset())}",
            f"TZNAME:{escape_text(at.tzname() or name)}",
            f"END:{kind}",
        ])

    observance(datetime(1970, 1, 1), initial.utcoffset(), initial)
    for instant, before, after in _transitions(tz, start, end):
        local_from = (instant + before).replace(tzinfo=None)  # wall clock in the old offset
        observance(local_from, before, instant.astimezone(tz))
    lines.append("END:VTIMEZONE")
    return lines


def _event_lines(event: CalendarEvent, tzid: Optional[str], tz: ZoneInfo, window: Tuple[time, time]) -> List[str]:
    if event.start_time is not None:
        start_local = datetime.combine(event.day, event.start_time)
        end_local = datetime.combine(event.day, event.end_time) if event.end_time else start_local + timedelta(minutes=DEFAULT_EVENT_MINUTES)
    else:
        start_local = datetime.combine(event.day, window[0])
        end_local = datetime.combine(event.day, window[1])
    modified = _utc(event.last_modified)
    if tzid:
        dtstart = f"DTSTART;TZID={quote_param(tzid)}:{start_local.strftime('%Y%m%dT%H%M%S')}"
        dtend = f"DTEND;TZID={quote_param(tzid)}:{end_local.strftime('%Y%m%dT%H%M%S')}"
    else:
        dtstart = f"DTSTART:{start_local.strftime('%Y%m%dT%H%M%S')}Z"
        dtend = f"DTEND:{end_local.strftime('%Y%m%dT%H%M%S')}Z"
    lines = [
        "BEGIN:VEVENT",
        f"UID:{event.uid}",
        f"DTSTAMP:{_fmt_utc(modified)}",
        f"CREATED:{_fmt_utc(event.created or modified)}",
        f"LAST-MODIFIED:{_fmt_utc(modified)}",
        f"SEQUENCE:{sequence_for(modified)}",
        dtstart,
        dtend,
        f"SUMMARY:{escape_text(event.summary)}",
    ]
    if event.description:
        lines.append(f"DESCRIPTION:{escape_text(event.description)}")
    if event.location:
        lines.append(f"LOCATION:{escape_text(event.location)}")
    if event.url:
        lines.append(f"URL:{event.url}")
    if event.categories:
        lines.append("CATEGORIES:" + ",".join(escape_text(c) for c in event.categories))
    lines += [
        f"STATUS:{event.status}",
        "TRANSP:OPAQUE",
        "X-MICROSOFT-CDO-BUSYSTATUS:BUSY",
        "X-MICROSOFT-CDO-INTENDEDSTATUS:BUSY",
        "X-MICROSOFT-CDO-ALLDAYEVENT:FALSE",
        "X-MICROSOFT-DISALLOW-COUNTER:TRUE",
    ]
    if event.private:
        lines.append("CLASS:PRIVATE")
    for name, email in event.attendees:
        lines.append(
            f"ATTENDEE;CN={quote_param(name)};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:{email}"
        )
    lines.append("END:VEVENT")
    return lines


def build_calendar(events: Sequence[CalendarEvent], tz_name: Optional[str] = None, calendar_name: str = "Bublex", refresh_hours: Optional[int] = None) -> str:
    """The complete .ics text (CRLF line endings, folded). An empty list gives a valid empty calendar."""
    name, tz = resolve_timezone(tz_name)
    window = day_window()
    utc = name.upper() in ("UTC", "ETC/UTC", "Z")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        f"PRODID:{PRODID}",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{escape_text(calendar_name)}",
    ]
    if not utc:
        lines.append(f"X-WR-TIMEZONE:{name}")
    if refresh_hours:
        lines += [f"REFRESH-INTERVAL;VALUE=DURATION:PT{refresh_hours}H", f"X-PUBLISHED-TTL:PT{refresh_hours}H"]
    if events and not utc:
        days = [e.day for e in events]
        lines += vtimezone(name, tz, min(days), max(days))
    for event in events:
        lines += _event_lines(event, None if utc else name, tz, window)
    lines.append("END:VCALENDAR")
    return CRLF.join(fold_line(line) for line in lines) + CRLF


# ----------------------------------------------------------------------------- from Bublex records


def _join_location(*parts: Optional[str]) -> str:
    return ", ".join(p.strip() for p in parts if p and p.strip())


def _attendees(customers: Iterable) -> List[Tuple[str, str]]:
    seen, out = set(), []
    for customer in customers:
        email = (getattr(customer, "email", None) or "").strip()
        if email and "@" in email and " " not in email and email.lower() not in seen:
            seen.add(email.lower())
            out.append((customer.name, email))
    return out


def _note_location(note) -> str:
    return _join_location(note.location_address, note.location_city)


def _customer_location(customers: Iterable) -> str:
    for customer in customers:
        if (getattr(customer, "address", None) or "").strip():
            return customer.address.strip()
    return ""


def _account_location(account) -> str:
    return _join_location(getattr(account, "location_address", None), getattr(account, "location_city", None)) if account else ""


def _note_block(note) -> str:
    """Title plus text of a linked note; a sensitive note contributes its title only."""
    if is_sensitive(note):
        return f"Note: {note.title} (sensitive, text not included)"
    body = cap(plain_text(note.content), NOTE_EXCERPT_MAX)
    return f"Note: {note.title}" + (f"\n{body}" if body else "")


def _finish_description(parts: List[str], link: str) -> str:
    text = "\n\n".join(p for p in parts if p)
    suffix = f"\n\nOpen in Bublex: {link}"
    return cap(text, DESCRIPTION_MAX - len(suffix)) + suffix if text else f"Open in Bublex: {link}"


def activity_event(item) -> CalendarEvent:
    """Event for an ActionItem with a due date (relationships must be loadable)."""
    status = getattr(item.status, "value", item.status)
    notes = [a.note for a in item.note_assignments if a.note is not None][:MAX_LINKED_NOTES]
    customers = list(item.assigned_customers)
    people = [a.person.name for a in item.person_assignments if a.person is not None]
    link = f"{public_url()}/activity?edit={item.id}"
    header = [f"Account: {item.account.name}"] if item.account else []
    if people:
        header.append("Owners: " + ", ".join(people))
    if status and status != "open":
        header.append(f"Status: {status.replace('_', ' ')}")
    parts = [plain_text(item.description), "\n".join(header)] + [_note_block(n) for n in notes]
    location = next((_note_location(n) for n in notes if not is_sensitive(n) and _note_location(n)), "") or _customer_location(customers) or _account_location(item.account)
    return CalendarEvent(
        uid=f"activity-{item.id}@{UID_DOMAIN}", summary=item.title, day=item.due_date, start_time=getattr(item, "due_time", None), end_time=getattr(item, "due_end_time", None),
        description=_finish_description(parts, link),
        location=location, attendees=_attendees(customers), status="CANCELLED" if status == "cancelled" else "CONFIRMED",
        last_modified=item.updated_at or item.created_at, created=item.created_at, url=link,
        categories=["Bublex activity"],
    )


def note_event(note) -> CalendarEvent:
    """Event for a Note with a date (``due_date``)."""
    link = f"{public_url()}/?account={note.account_id}&note={note.id}"
    customers = list(note.assigned_customers)
    header = [f"Account: {note.account.name}"] if note.account else []
    people = [a.person.name for a in note.assignments if a.person is not None]
    if people:
        header.append("Team: " + ", ".join(people))
    parts = ["\n".join(header)]
    if note.is_sensitive:
        parts.append("Sensitive note: the text is not included in the calendar.")
    else:
        parts.append(cap(plain_text(note.content), DESCRIPTION_MAX - 400))
    location = "" if note.is_sensitive else _note_location(note)
    location = location or ("" if note.is_sensitive else _customer_location(customers) or _account_location(note.account))
    return CalendarEvent(
        uid=f"note-{note.id}@{UID_DOMAIN}", summary=note.title, day=note.due_date, description=_finish_description(parts, link),
        location=location, attendees=_attendees(customers), private=bool(note.is_sensitive),
        last_modified=note.updated_at or note.created_at, created=note.created_at, url=link, categories=["Bublex note"],
    )
