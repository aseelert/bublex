"""Calendar ICS (BL-036): format helpers, export (activity / note / feed), import and MCP.

The format tests need only the standard library. Parse-back and import tests use the independent
``icalendar`` package (requirements.txt) and are skipped when it is not installed yet. Real
Outlook/Exchange/Apple Calendar import is NOT exercised: the output is validated against the RFC 5545
rules we know the clients enforce (CRLF, 75-octet folding, escaping, VTIMEZONE, stable UID/SEQUENCE).
"""
import base64
import importlib.util
import os
import sys
import tempfile
from datetime import date, datetime, time, timedelta, timezone

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_calendar_ics.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import calendar_ics  # noqa: E402

FIXTURES = os.path.join(os.path.dirname(__file__), "fixtures", "ics")
needs_icalendar = pytest.mark.skipif(importlib.util.find_spec("icalendar") is None, reason="icalendar is not installed (run ./scripts/bublex.sh setup)")

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


@pytest.fixture(autouse=True)
def berlin(monkeypatch):
    monkeypatch.setenv("CALENDAR_TIMEZONE", "Europe/Berlin")
    monkeypatch.setenv("BUBLEX_PUBLIC_URL", "http://localhost:5173")


def _fixture(name):
    with open(os.path.join(FIXTURES, name), "rb") as handle:
        return handle.read()


def _unfold(text):
    return text.replace("\r\n ", "")


def _post(path, body):
    response = client.post(path, json=body)
    assert response.status_code in (200, 201), response.text
    return response.json()


def _calendar(text):
    import icalendar

    return icalendar.Calendar.from_ical(text)


def _events(text):
    return list(_calendar(text).walk("VEVENT"))


# ------------------------------------------------------------------ format helpers (stdlib only)


def test_text_is_escaped_per_rfc5545():
    assert calendar_ics.escape_text("a,b;c\\d\nline2\r\nline3") == "a\\,b\;c\\\\d\\nline2\\nline3"
    assert calendar_ics.escape_text("tab\there\x00") == "tab\there"
    assert calendar_ics.quote_param("Meyer, Anna") == '"Meyer, Anna"'
    assert calendar_ics.quote_param('Say "hi"') == "Say 'hi'"
    assert calendar_ics.quote_param("Anna") == "Anna"


@pytest.mark.parametrize("text", ["x" * 300, "Größe, schön " * 30, "日本語のテキスト" * 20, "emoji 😀 " * 40, "a" * 74 + "ü" + "b" * 80])
def test_lines_fold_at_75_octets_without_splitting_characters(text):
    line = "DESCRIPTION:" + text
    folded = calendar_ics.fold_line(line)
    physical = folded.split("\r\n")
    assert all(len(p.encode("utf-8")) <= 75 for p in physical), [len(p.encode()) for p in physical]
    assert all(p.startswith(" ") for p in physical[1:])
    for chunk in physical:
        chunk.encode("utf-8").decode("utf-8")  # every chunk is valid UTF-8
    assert "".join([physical[0]] + [p[1:] for p in physical[1:]]) == line


def test_short_lines_are_not_folded():
    assert calendar_ics.fold_line("SUMMARY:short") == "SUMMARY:short"


def test_markdown_becomes_plain_text():
    md = "# Title\n\n**Bold** and [a link](https://example.com/x) ![pic](/api/images/1) `code`\n\n---\n<b>html</b> &lt;escaped&gt;\n\n\n\nEnd"
    assert calendar_ics.plain_text(md) == "Title\n\nBold and a link (https://example.com/x) [pic] code\n\nhtml <escaped>\n\nEnd"
    assert calendar_ics.plain_text(None) == ""
    assert "alert" not in calendar_ics.plain_text("hi<script>alert(1)</script>there")


def test_timezone_resolution_order(monkeypatch):
    assert calendar_ics.resolve_timezone("America/New_York")[0] == "America/New_York"
    assert calendar_ics.resolve_timezone(None)[0] == "Europe/Berlin"  # CALENDAR_TIMEZONE
    monkeypatch.delenv("CALENDAR_TIMEZONE")
    assert calendar_ics.resolve_timezone(None)[0]  # system zone, UTC at worst
    with pytest.raises(ValueError):
        calendar_ics.resolve_timezone("Mars/Olympus")


def test_day_window_defaults_and_overrides(monkeypatch):
    assert calendar_ics.day_window() == (time(8, 0), time(20, 0))
    monkeypatch.setenv("CALENDAR_DAY_START", "09:30")
    monkeypatch.setenv("CALENDAR_DAY_END", "17:00")
    assert calendar_ics.day_window() == (time(9, 30), time(17, 0))
    monkeypatch.setenv("CALENDAR_DAY_END", "08:00")  # not after the start: back to the default
    assert calendar_ics.day_window() == (time(8, 0), time(20, 0))


def _event(**kw):
    base = dict(uid="activity-1@synaptik.local", summary="Prepare proposal, v2; final", day=date(2026, 7, 14),
                description="Line one\nLine two, with; punctuation and Umlaute äöü", location="Musterstraße 5, München",
                attendees=[("Hagel, Olga", "olga.h@calendar-customer.example")], last_modified=datetime(2026, 10, 1, 9, 30, tzinfo=timezone.utc))
    base.update(kw)
    return calendar_ics.CalendarEvent(**base)


def test_calendar_text_follows_the_format_rules():
    text = calendar_ics.build_calendar([_event()])
    assert text.endswith("\r\n") and "\n" not in text.replace("\r\n", "")
    lines = _unfold(text).split("\r\n")[:-1]
    assert lines[0] == "BEGIN:VCALENDAR" and lines[-1] == "END:VCALENDAR"
    for needed in ("VERSION:2.0", "METHOD:PUBLISH", "CALSCALE:GREGORIAN", "UID:activity-1@synaptik.local", "TRANSP:OPAQUE", "STATUS:CONFIRMED",
                   "X-MICROSOFT-CDO-BUSYSTATUS:BUSY", "X-MICROSOFT-CDO-ALLDAYEVENT:FALSE",
                   "DTSTART;TZID=Europe/Berlin:20260714T080000", "DTEND;TZID=Europe/Berlin:20260714T200000", "TZID:Europe/Berlin"):
        assert needed in lines, needed
    assert not any(line.startswith(("ORGANIZER", "METHOD:REQUEST")) for line in lines)
    assert "SUMMARY:Prepare proposal\\, v2\; final" in lines
    assert "DESCRIPTION:Line one\\nLine two\\, with\; punctuation and Umlaute äöü" in lines
    assert 'ATTENDEE;CN="Hagel, Olga";CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:olga.h@calendar-customer.example' in lines
    assert max(len(p.encode()) for p in text.split("\r\n")) <= 75


def test_sequence_and_last_modified_grow_with_updates_and_uid_is_stable():
    first = calendar_ics.build_calendar([_event()])
    later = calendar_ics.build_calendar([_event(last_modified=datetime(2026, 10, 2, 9, 30, tzinfo=timezone.utc))])
    seq = lambda t: int(next(l for l in _unfold(t).split("\r\n") if l.startswith("SEQUENCE:"))[9:])  # noqa: E731
    assert seq(later) - seq(first) == 24 * 60
    for t in (first, later):
        assert "UID:activity-1@synaptik.local" in t
    assert "LAST-MODIFIED:20261002T093000Z" in later and "DTSTAMP:20261002T093000Z" in later


def test_vtimezone_lists_the_dst_changes_around_the_events():
    text = _unfold(calendar_ics.build_calendar([_event(day=date(2026, 7, 14)), _event(uid="b@x", day=date(2027, 1, 20))]))
    block = text[text.index("BEGIN:VTIMEZONE"): text.index("END:VTIMEZONE")]
    assert "DTSTART:20260329T020000" in block and "TZOFFSETFROM:+0100" in block and "TZOFFSETTO:+0200" in block  # spring forward at 02:00 CET
    assert "DTSTART:20261025T030000" in block and "TZOFFSETTO:+0100" in block  # fall back at 03:00 CEST
    assert "BEGIN:DAYLIGHT" in block and "BEGIN:STANDARD" in block and "TZNAME:CEST" in block


def test_utc_uses_z_times_without_vtimezone():
    text = _unfold(calendar_ics.build_calendar([_event()], "UTC"))
    assert "VTIMEZONE" not in text and "DTSTART:20260714T080000Z" in text and "DTEND:20260714T200000Z" in text


def test_empty_calendar_is_valid():
    text = calendar_ics.build_calendar([])
    assert text.startswith("BEGIN:VCALENDAR") and "BEGIN:VEVENT" not in text and text.endswith("END:VCALENDAR\r\n")


def test_description_is_capped_and_keeps_the_link():
    class Item:  # minimal ActionItem stand-in
        id = 7
        title = "Big"
        description = "word " * 5000
        due_date = date(2026, 10, 12)
        status = "open"
        account = None
        note_assignments, person_assignments, assigned_customers = [], [], []
        updated_at = created_at = datetime(2026, 10, 1, tzinfo=timezone.utc)

    event = calendar_ics.activity_event(Item)
    assert len(event.description) <= calendar_ics.DESCRIPTION_MAX
    assert event.description.endswith("Open in Bublex: http://localhost:5173/activity?edit=7")


# ------------------------------------------------------------------ parse back with icalendar


@needs_icalendar
def test_parse_back_gives_the_same_event():
    text = calendar_ics.build_calendar([_event(), _event(uid="b@x", day=date(2026, 12, 3), summary="Winter ä" * 20)])
    summer, winter = _events(text)
    assert str(summer["UID"]) == "activity-1@synaptik.local" and str(summer["SUMMARY"]) == "Prepare proposal, v2; final"
    assert str(summer["DESCRIPTION"]) == "Line one\nLine two, with; punctuation and Umlaute äöü"
    assert str(summer["LOCATION"]) == "Musterstraße 5, München"
    start, end = summer.decoded("DTSTART"), summer.decoded("DTEND")
    assert (start.hour, start.minute, end.hour, end.minute) == (8, 0, 20, 0)
    assert start.utcoffset() == timedelta(hours=2) and end.utcoffset() == timedelta(hours=2)  # CEST in July
    assert winter.decoded("DTSTART").utcoffset() == timedelta(hours=1)  # CET in December
    assert str(winter["SUMMARY"]) == "Winter ä" * 20
    attendee = summer["ATTENDEE"]
    assert str(attendee) == "mailto:olga.h@calendar-customer.example" and attendee.params["CN"] == "Hagel, Olga" and attendee.params["PARTSTAT"] == "NEEDS-ACTION"
    assert str(summer["TRANSP"]) == "OPAQUE" and str(summer["X-MICROSOFT-CDO-BUSYSTATUS"]) == "BUSY" and str(summer["STATUS"]) == "CONFIRMED"
    assert "ORGANIZER" not in summer and str(_calendar(text)["METHOD"]) == "PUBLISH"


@needs_icalendar
def test_the_written_vtimezone_is_readable_and_correct():
    import icalendar

    cal = _calendar(calendar_ics.build_calendar([_event()]))
    zone = next(c for c in cal.walk("VTIMEZONE"))
    assert str(zone["TZID"]) == "Europe/Berlin"
    observances = sorted(((o.decoded("DTSTART"), o.decoded("TZOFFSETTO"), type(o).__name__) for o in zone.subcomponents), key=lambda t: t[0])
    assert observances[0][0] == datetime(1970, 1, 1)
    in_force = lambda moment: [o for o in observances if o[0] <= moment][-1]  # noqa: E731
    assert in_force(datetime(2026, 7, 14, 8))[1] == timedelta(hours=2) and in_force(datetime(2026, 12, 3, 8))[1] == timedelta(hours=1)
    assert icalendar.Timezone is not None


# ------------------------------------------------------------------ REST export


@pytest.fixture(scope="module")
def data():
    account = _post("/api/accounts", {"name": "Calendar Account", "location_city": "Hamburg"})
    other = _post("/api/accounts", {"name": "Other Calendar Account"})
    customer = _post("/api/customers", {"name": "Hagel, Olga", "email": "olga.h@calendar-customer.example", "address": "Kundenweg 1, 20095 Hamburg"})
    no_mail = _post("/api/customers", {"name": "No Mail"})
    person = _post("/api/persons", {"name": "Quentin Calendarperson"})
    note = _post(f"/api/accounts/{account['id']}/notes", {
        "title": "Kickoff meeting", "content": "# Agenda\n\n**Sizing**, budget; next steps\n\nSee [the deck](https://example.com/deck).",
        "due_date": "2026-10-13", "meeting_type": "onsite", "location_address": "Hauptstrasse 9", "location_city": "Berlin",
        "customer_ids": [customer["id"], no_mail["id"]],
    })
    secret = _post(f"/api/accounts/{account['id']}/notes", {"title": "Secret negotiation", "content": "price is 4711 EUR", "is_sensitive": True, "due_date": "2026-10-15"})
    activity = _post("/api/action-items", {
        "account_id": account["id"], "title": "Send offer, then call", "description": "Prepare the *offer*.\n\nSecond paragraph.", "due_date": "2026-10-14",
        "note_ids": [note["id"], secret["id"]], "assigned_person_ids": [person["id"]], "customer_ids": [customer["id"], no_mail["id"]],
    })
    return {"account": account, "other": other, "customer": customer, "person": person, "note": note, "secret": secret, "activity": activity}


@needs_icalendar
def test_activity_download_has_everything_the_clients_need(data):
    response = client.get(f"/api/calendar/activities/{data['activity']['id']}.ics")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/calendar") and "attachment" in response.headers["content-disposition"]
    event = _events(response.text)[0]
    assert str(event["SUMMARY"]) == "Send offer, then call"
    assert str(event["UID"]) == f"activity-{data['activity']['id']}@synaptik.local"
    description = str(event["DESCRIPTION"])
    assert description.startswith("Prepare the offer.\n\nSecond paragraph.")
    assert "Account: Calendar Account" in description and "Owners: Quentin Calendarperson" in description
    assert "Note: Kickoff meeting\nAgenda" in description and "Sizing, budget; next steps" in description and "the deck (https://example.com/deck)" in description
    assert f"Open in Bublex: http://localhost:5173/activity?edit={data['activity']['id']}" in description
    assert str(event["LOCATION"]) == "Hauptstrasse 9, Berlin"  # the linked note's address wins
    attendees = event["ATTENDEE"] if isinstance(event["ATTENDEE"], list) else [event["ATTENDEE"]]
    assert [str(a) for a in attendees] == ["mailto:olga.h@calendar-customer.example"]  # only contacts with an e-mail address
    start = event.decoded("DTSTART")
    assert start.date() == date(2026, 10, 14) and start.hour == 8 and event.decoded("DTEND").hour == 20


@needs_icalendar
def test_sensitive_notes_contribute_their_title_only(data):
    text = client.get(f"/api/calendar/activities/{data['activity']['id']}.ics").text
    assert "Secret negotiation" in _unfold(text) and "4711" not in _unfold(text)
    note_text = client.get(f"/api/calendar/notes/{data['secret']['id']}.ics").text
    event = _events(note_text)[0]
    assert str(event["SUMMARY"]) == "Secret negotiation" and "4711" not in note_text and str(event["CLASS"]) == "PRIVATE"
    assert "text is not included" in str(event["DESCRIPTION"])


@needs_icalendar
def test_location_falls_back_to_customer_then_account_address(data):
    plain = _post("/api/action-items", {"account_id": data["account"]["id"], "title": "Customer address", "due_date": "2026-11-02", "customer_ids": [data["customer"]["id"]]})
    assert str(_events(client.get(f"/api/calendar/activities/{plain['id']}.ics").text)[0]["LOCATION"]) == "Kundenweg 1, 20095 Hamburg"
    bare = _post("/api/action-items", {"account_id": data["account"]["id"], "title": "Account address", "due_date": "2026-11-03"})
    assert str(_events(client.get(f"/api/calendar/activities/{bare['id']}.ics").text)[0]["LOCATION"]) == "Hamburg"


@needs_icalendar
def test_note_download(data):
    response = client.get(f"/api/calendar/notes/{data['note']['id']}.ics")
    event = _events(response.text)[0]
    assert str(event["UID"]) == f"note-{data['note']['id']}@synaptik.local" and str(event["SUMMARY"]) == "Kickoff meeting"
    assert str(event["LOCATION"]) == "Hauptstrasse 9, Berlin" and event.decoded("DTSTART").date() == date(2026, 10, 13)
    assert f"/?account={data['account']['id']}&note={data['note']['id']}" in str(event["DESCRIPTION"])


def test_errors_and_flag(data):
    undated = _post("/api/action-items", {"account_id": data["account"]["id"], "title": "No date"})
    assert client.get(f"/api/calendar/activities/{undated['id']}.ics").status_code == 422
    assert client.get("/api/calendar/activities/999999.ics").status_code == 404
    assert client.get("/api/calendar/notes/999999.ics").status_code == 404
    assert client.get(f"/api/calendar/activities/{data['activity']['id']}.ics?tz=Mars/Olympus").status_code == 422
    assert client.get(f"/api/calendar/activities/{data['activity']['id']}.ics?tz=UTC").status_code == 200
    client.put("/api/admin/features/calendar_ics", json={"enabled": False})
    try:
        assert client.get(f"/api/calendar/activities/{data['activity']['id']}.ics").status_code == 403
        assert client.get("/api/calendar/feed.ics").status_code == 403
        assert client.post("/api/calendar/import/preview", data={"raw_text": "x"}).status_code == 403
        assert client.get("/api/calendar/info").json()["enabled"] is False
    finally:
        client.put("/api/admin/features/calendar_ics", json={"enabled": True})


@needs_icalendar
def test_feed_lists_open_activities_with_filters(data):
    other = _post("/api/action-items", {"account_id": data["other"]["id"], "title": "Overdue elsewhere", "due_date": "2020-01-15"})
    done = _post("/api/action-items", {"account_id": data["other"]["id"], "title": "Already done", "due_date": "2026-10-20"})
    client.put(f"/api/action-items/{done['id']}", json={"status": "completed"})
    archived = _post("/api/action-items", {"account_id": data["other"]["id"], "title": "Archived one", "due_date": "2026-10-21"})
    client.put(f"/api/action-items/{archived['id']}", json={"is_archived": True})
    # relative date: the fixture's fixed 2026-10-14 date is overdue from that day on, so it cannot prove "not overdue"
    upcoming = _post("/api/action-items", {"account_id": data["account"]["id"], "title": "Due next month", "due_date": (date.today() + timedelta(days=30)).isoformat()})

    response = client.get("/api/calendar/feed.ics")
    assert response.status_code == 200 and "attachment" not in response.headers.get("content-disposition", "")
    titles = {str(e["SUMMARY"]) for e in _events(response.text)}
    assert {"Send offer, then call", "Overdue elsewhere"} <= titles and not {"Already done", "Archived one", "No date"} & titles
    assert "REFRESH-INTERVAL;VALUE=DURATION:PT1H" in response.text

    assert {str(e["SUMMARY"]) for e in _events(client.get(f"/api/calendar/feed.ics?account_id={data['other']['id']}").text)} == {"Overdue elsewhere"}
    assert {str(e["SUMMARY"]) for e in _events(client.get(f"/api/calendar/feed.ics?person_id={data['person']['id']}").text)} == {"Send offer, then call"}
    assert {str(e["SUMMARY"]) for e in _events(client.get(f"/api/calendar/feed.ics?customer_id={data['customer']['id']}").text)} >= {"Send offer, then call"}
    overdue = {str(e["SUMMARY"]) for e in _events(client.get("/api/calendar/feed.ics?overdue=true").text)}  # other test modules share this database
    assert "Overdue elsewhere" in overdue and upcoming["title"] not in overdue
    assert _events(client.get(f"/api/calendar/feed.ics?account_id=999999").text) == []


def test_info_for_settings(data):
    info = client.get("/api/calendar/info").json()
    assert info["enabled"] is True and info["timezone"] == "Europe/Berlin" and info["timezone_from"] == "CALENDAR_TIMEZONE"
    assert (info["day_start"], info["day_end"]) == ("08:00", "20:00")
    assert info["feed_url"].endswith("/api/calendar/feed.ics") and info["webcal_url"].startswith("webcal://")


# ------------------------------------------------------------------ import


def _import_data(name, **fields):
    return client.post("/api/calendar/import", files={"file": (name, _fixture(name), "text/calendar")}, data={k: str(v) for k, v in fields.items()})


@needs_icalendar
def test_preview_lists_events_with_suggestions(data):
    response = client.post("/api/calendar/import/preview", files={"file": ("outlook_invite.ics", _fixture("outlook_invite.ics"), "text/calendar")})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["timezone"] == "Europe/Berlin" and body["method"] == "REQUEST" and len(body["events"]) == 1
    event = body["events"][0]
    assert event["summary"] == "Architecture workshop, phase 2" and event["date"] == "2026-10-14"
    assert event["start"] == "2026-10-14 10:00" and event["end"] == "2026-10-14 11:30" and event["all_day"] is False
    assert event["location"] == "Musterstrasse 5, 80331 Muenchen" and event["duplicate"] is None
    assert "Sizing" in event["description"] and "Join via the link" in event["description"]
    assert [a["email"] for a in event["attendees"]] == ["alex@example.com", "quentin@example.com"]
    assert [c["id"] for c in event["suggestions"]["customers"]] == [data["customer"]["id"]]  # the organizer's address matches a contact
    assert [p["id"] for p in event["suggestions"]["people"]] == [data["person"]["id"]]  # CN "Quentin Calendarperson"


@needs_icalendar
def test_import_creates_a_meeting_note_and_detects_duplicates_by_uid(data):
    response = _import_data("outlook_invite.ics", account_id=data["account"]["id"])
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["created"] is True
    note = client.get(f"/api/notes/{result['note']['note_id']}").json()
    assert note["title"] == "Architecture workshop, phase 2" and note["due_date"] == "2026-10-14"
    assert note["meeting_type"] == "onsite" and note["location_address"] == "Musterstrasse 5, 80331 Muenchen"
    assert note["account_id"] == data["account"]["id"]
    assert note["assigned_persons"] == [] and note["assigned_customers"] == []  # suggestions are never applied
    assert "**When:** 2026-10-14 10:00 – 11:30 (Europe/Berlin)" in note["content"]
    assert "**Organizer:** Olga Hagel (olga.h@calendar-customer.example)" in note["content"]
    assert "&lt;b>Join" in note["content"] or "Join" in note["content"]
    assert "<b>" not in note["content"]
    assert result["suggestions"]["customers"][0]["id"] == data["customer"]["id"]

    again = _import_data("outlook_invite.ics", account_id=data["account"]["id"]).json()
    assert again["created"] is False and again["duplicate"] is True and again["note"]["note_id"] == result["note"]["note_id"]
    preview = client.post("/api/calendar/import/preview", files={"file": ("o.ics", _fixture("outlook_invite.ics"), "text/calendar")}).json()
    assert preview["events"][0]["duplicate"]["note_id"] == result["note"]["note_id"]
    forced = _import_data("outlook_invite.ics", account_id=data["account"]["id"], allow_duplicate="true").json()
    assert forced["created"] is True and forced["note"]["note_id"] != result["note"]["note_id"]
    assert client.delete(f"/api/notes/{forced['note']['note_id']}").status_code == 204
    assert client.delete(f"/api/notes/{result['note']['note_id']}").status_code == 204
    assert _import_data("outlook_invite.ics", account_id=data["account"]["id"]).json()["created"] is True  # deleting frees the UID


@needs_icalendar
def test_import_assigns_only_given_ids_and_handles_all_day_utc_and_recurring_events(data):
    preview = client.post("/api/calendar/import/preview", files={"file": ("a.ics", _fixture("apple_events.ics"), "text/calendar")}).json()
    all_day, late = preview["events"]
    assert all_day["all_day"] is True and all_day["date"] == "2026-10-20" and all_day["start"] == "2026-10-20"
    assert late["date"] == "2026-10-22" and late["start"] == "2026-10-22 01:30" and late["recurring"] is True  # 23:30Z -> Berlin next day

    created = _import_data("apple_events.ics", uid="APPLE-ALLDAY-1", customer_ids=f"[{data['customer']['id']}]", person_ids=str(data["person"]["id"]), is_sensitive="true").json()
    note = client.get(f"/api/notes/{created['note']['note_id']}").json()
    assert note["meeting_type"] == "customer" and note["location_address"] == "https://teams.example/meet/123"  # a link is no place
    assert note["is_sensitive"] is True and [c["id"] for c in note["assigned_customers"]] == [data["customer"]["id"]]
    assert [p["id"] for p in note["assigned_persons"]] == [data["person"]["id"]]
    assert client.get(f"/api/accounts/{note['account_id']}").json()["name"] == "General Activities"  # default account

    recurring = _import_data("apple_events.ics", index=1).json()
    assert "only its first date was imported" in client.get(f"/api/notes/{recurring['note']['note_id']}").json()["content"]


def test_import_errors(data):
    assert client.post("/api/calendar/import", data={}).status_code == 422
    assert client.post("/api/calendar/import/preview", data={"raw_text": "this is not a calendar"}).status_code == 422
    assert client.post("/api/calendar/import/preview", data={"raw_text": "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n"}).status_code == 422
    if importlib.util.find_spec("icalendar"):
        assert _import_data("apple_events.ics", uid="nope").status_code == 422
        assert _import_data("apple_events.ics", index=9).status_code == 422
        assert _import_data("apple_events.ics", account_id=999999).status_code == 422


@needs_icalendar
def test_export_then_import_round_trip(data):
    ics = client.get(f"/api/calendar/activities/{data['activity']['id']}.ics").text
    preview = client.post("/api/calendar/import/preview", data={"raw_text": ics}).json()
    event = preview["events"][0]
    assert event["summary"] == "Send offer, then call" and event["date"] == "2026-10-14"
    assert (event["start"], event["end"]) == ("2026-10-14 08:00", "2026-10-14 20:00")
    assert event["location"] == "Hauptstrasse 9, Berlin" and event["uid"] == f"activity-{data['activity']['id']}@synaptik.local"
    assert [a["email"] for a in event["attendees"]] == ["olga.h@calendar-customer.example"]
    assert [c["id"] for c in event["suggestions"]["customers"]] == [data["customer"]["id"]]


# ------------------------------------------------------------------ MCP


def _call(name, arguments=None):
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert response.status_code == 200, response.text
    return response.json()


@needs_icalendar
def test_mcp_export_and_import_tools(data):
    exported = _call("bublex_export_ics", {"activity_id": data["activity"]["id"]})["result"]["structuredContent"]
    assert exported["event_count"] == 1 and exported["ics"].startswith("BEGIN:VCALENDAR") and exported["filename"].endswith(".ics")
    feed = _call("bublex_export_ics", {"feed": True, "account_id": data["account"]["id"]})["result"]["structuredContent"]
    assert feed["event_count"] >= 1 and "feed.ics" in feed["feed_url"]
    note = _call("bublex_export_ics", {"note_id": data["note"]["id"], "tz": "UTC"})["result"]["structuredContent"]
    assert "DTSTART:20261013T080000Z" in note["ics"]
    assert _call("bublex_export_ics", {})["result"]["isError"] is True
    assert "no due date" in _call("bublex_export_ics", {"activity_id": _post("/api/action-items", {"account_id": data["account"]["id"], "title": "Undated"})["id"]})["result"]["content"][0]["text"]

    ics_text = _fixture("outlook_invite.ics").decode()
    preview = _call("bublex_import_ics", {"ics_text": ics_text, "preview_only": True})["result"]["structuredContent"]
    assert preview["events"][0]["summary"] == "Architecture workshop, phase 2"
    created = _call("bublex_import_ics", {"ics_base64": base64.b64encode(ics_text.encode()).decode(), "account_id": data["other"]["id"], "allow_duplicate": True})["result"]["structuredContent"]
    assert created["created"] is True and created["note"]["account_id"] == data["other"]["id"]
    assert _call("bublex_import_ics", {"ics_text": ics_text})["result"]["structuredContent"]["duplicate"] is True
    assert _call("bublex_import_ics", {})["result"]["isError"] is True
    kinds = {t["name"]: t["kind"] for t in client.get("/api/mcp/status").json()["tools"]}
    assert kinds["bublex_export_ics"] == "read" and kinds["bublex_import_ics"] == "write"


def test_feed_answers_head_like_get(data):
    # Calendar apps probe a subscription with HEAD; it used to be 405.
    head = client.head("/api/calendar/feed.ics")
    assert head.status_code == 200 and head.headers["content-type"].startswith("text/calendar")
