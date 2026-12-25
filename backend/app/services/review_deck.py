"""
Customer review deck (#274)
===========================

A PowerPoint file (.pptx) for a customer review, built from the data of one account: conversations, what was done,
what is next, opportunities and people. No AI and nothing leaves this computer: every line is a stored title, date or
name, so the preview shows exactly what the file will say.

What can never get in: sensitive notes, deleted, archived and draft-only data, note text, activity descriptions.
What gets in only when it is asked for (``INCLUDE``): internal notes, achieved goals, opportunity stages, amounts.

``build_content`` returns the sections with one stable id per line (``note:12``, ``activity:7``). ``render`` takes the
ids to keep, so a line that appeared after the preview was shown is not in the file.
"""
from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, FrozenSet, Iterable, List, Optional

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.action_item import ActionItem, ActionItemNote, ActionItemStatus
from app.models.goal import Goal, GoalAchievement
from app.models.note import Note
from app.models.opportunity import Opportunity

FLAG = "review_deck"
INCLUDE = {
    "internal_notes": "Internal notes",
    "goals": "Achieved goals",
    "stages": "Stages of opportunities",
    "amounts": "Amounts of opportunities",
}
SECTIONS = {
    "conversations": "What we talked about",
    "done": "What we got done",
    "next": "What is next",
    "opportunities": "Topics we are working on",
    "goals": "Goals reached",
    "people": "Who is involved",
}
DEFAULT_DAYS = 90
MAX_DAYS = 3 * 366
MAX_LINES = 60  # per section; the preview says when more exist
LINE_CHARS = 180
CUSTOMER_FACING = ("customer", "onsite", "email")
MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"


class DeckError(ValueError):
    """The request cannot be used; the text is written for people."""


@dataclass(frozen=True)
class DeckRequest:
    since: date
    until: date
    include: FrozenSet[str] = field(default_factory=frozenset)


def parse_request(since: Optional[date], until: Optional[date], include: Optional[Iterable[str]], today: Optional[date] = None) -> DeckRequest:
    until = until or today or date.today()
    since = since or until - timedelta(days=DEFAULT_DAYS)
    if since > until:
        raise DeckError("The start date is after the end date.")
    if (until - since).days > MAX_DAYS:
        raise DeckError("The period is longer than three years.")
    chosen = frozenset(include or ())
    unknown = sorted(chosen - set(INCLUDE))
    if unknown:
        raise DeckError(f"Unknown include: {', '.join(unknown)}. Possible: {', '.join(INCLUDE)}.")
    return DeckRequest(since=since, until=until, include=chosen)


def _clean(text: Any) -> str:
    out = " ".join("".join(c if c.isprintable() else " " for c in str(text or "")).split())
    return out if len(out) <= LINE_CHARS else out[: LINE_CHARS - 1].rstrip() + "…"


def _day(value: Any) -> str:
    return value.strftime("%d.%m.%Y") if value else ""


def _utc_bounds(req: DeckRequest):
    """The period in naive UTC, as the timestamps are stored. The days are the user's local days."""
    def bound(day: date) -> datetime:
        return datetime.combine(day, time.min).astimezone().astimezone(timezone.utc).replace(tzinfo=None)

    return bound(req.since), bound(req.until + timedelta(days=1))


def _section(key: str, rows: List[Dict[str, str]]) -> Dict[str, Any]:
    return {"key": key, "title": SECTIONS[key], "lines": rows[:MAX_LINES], "left_out": max(0, len(rows) - MAX_LINES)}


def _conversations(db: Session, account_id: int, req: DeckRequest) -> List[Dict[str, str]]:
    kinds = CUSTOMER_FACING + (("internal", "partner", "generic") if "internal_notes" in req.include else ())
    day = func.coalesce(Note.due_date, func.date(Note.created_at))
    rows = (
        db.query(Note)
        .filter(Note.account_id == account_id, Note.is_sensitive.is_(False), Note.is_archived.is_(False),
                Note.meeting_type.in_(kinds), day >= req.since.isoformat(), day <= req.until.isoformat())
        .order_by(day, Note.id).all()
    )
    return [{"id": f"note:{n.id}", "text": _clean(f"{_day(n.due_date or n.created_at)}: {n.title}")} for n in rows]


def _sensitive_only(db: Session, account_id: int) -> set:
    """Activities that belong to a sensitive note: their title may repeat what the note says."""
    rows = (
        db.query(ActionItemNote.action_item_id).join(Note, Note.id == ActionItemNote.note_id)
        .join(ActionItem, ActionItem.id == ActionItemNote.action_item_id)
        .filter(ActionItem.account_id == account_id, Note.is_sensitive.is_(True)).all()
    )
    return {r[0] for r in rows}


def _activities(db: Session, account_id: int, req: DeckRequest):
    hidden = _sensitive_only(db, account_id)
    start, end = _utc_bounds(req)
    base = db.query(ActionItem).filter(ActionItem.account_id == account_id)
    finished_at = ActionItem.completed_at
    # Completed activities are archived automatically after a while, so archived ones count as done here.
    done = base.filter(ActionItem.status == ActionItemStatus.COMPLETED, finished_at >= start, finished_at < end).order_by(finished_at, ActionItem.id).all()
    todo = (
        base.filter(ActionItem.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]), ActionItem.is_archived.is_(False))
        .order_by(ActionItem.due_date.is_(None), ActionItem.due_date, ActionItem.id).all()
    )
    return (
        [{"id": f"activity:{a.id}", "text": _clean(a.title)} for a in done if a.id not in hidden],
        [{"id": f"activity:{a.id}", "text": _clean(a.title) + (f" (by {_day(a.due_date)})" if a.due_date else "")} for a in todo if a.id not in hidden],
    )


def _opportunities(db: Session, account_id: int, req: DeckRequest) -> List[Dict[str, str]]:
    rows = (
        db.query(Opportunity)
        .filter(Opportunity.account_id == account_id, Opportunity.archived.is_(False), or_(Opportunity.stage.is_(None), Opportunity.stage != "closed"))
        .order_by(Opportunity.position, Opportunity.id).all()
    )
    out = []
    for o in rows:
        extra = []
        if "stages" in req.include and o.stage:
            extra.append(str(o.stage))
        if "amounts" in req.include and o.amount is not None:
            extra.append(f"{o.amount:,.0f} {o.currency or ''}".strip())
        out.append({"id": f"opportunity:{o.id}", "text": _clean(o.title) + (f" ({', '.join(extra)})" if extra else "")})
    return out


def _goals(db: Session, account_id: int, req: DeckRequest) -> List[Dict[str, str]]:
    hidden = _sensitive_only(db, account_id)
    rows = (
        db.query(GoalAchievement, Note, ActionItem).join(Goal, Goal.id == GoalAchievement.goal_id)
        .outerjoin(Note, Note.id == GoalAchievement.note_id).outerjoin(ActionItem, ActionItem.id == GoalAchievement.action_item_id)
        .filter(GoalAchievement.state == "confirmed", GoalAchievement.is_archived.is_(False), Goal.is_archived.is_(False),
                or_(Note.account_id == account_id, ActionItem.account_id == account_id),
                and_(GoalAchievement.achieved_on >= req.since, GoalAchievement.achieved_on <= req.until))
        .order_by(GoalAchievement.achieved_on, GoalAchievement.id).all()
    )
    return [
        {"id": f"goal:{a.id}", "text": _clean(f"{_day(a.achieved_on)}: {a.title}")}
        for a, note, item in rows
        if not (note is not None and note.is_sensitive) and not (item is not None and item.id in hidden)
    ]


def _people(account: Account) -> List[Dict[str, str]]:
    out = []
    for kind, rows in (("customer", account.assigned_customers), ("person", account.assigned_persons)):
        for p in sorted(rows, key=lambda r: (r.name or "").casefold()):
            if getattr(p, "archived_at", None) is not None:
                continue
            role = p.title if kind == "customer" else (p.role.name if getattr(p, "role", None) else None)
            out.append({"id": f"{kind}:{p.id}", "text": _clean(p.name) + (f", {_clean(role)}" if role else "")})
    return out


def get_account(db: Session, account_id: int) -> Account:
    account = db.get(Account, account_id)
    if account is None:
        raise LookupError(f"Account {account_id} not found")
    return account


def build_content(db: Session, account_id: int, req: DeckRequest) -> Dict[str, Any]:
    """Every line the deck would have. Reads only."""
    account = get_account(db, account_id)
    done, todo = _activities(db, account_id, req)
    sections = [
        _section("conversations", _conversations(db, account_id, req)),
        _section("done", done),
        _section("next", todo),
        _section("opportunities", _opportunities(db, account_id, req)),
    ]
    if "goals" in req.include:
        sections.append(_section("goals", _goals(db, account_id, req)))
    sections.append(_section("people", _people(account)))
    return {
        "account": {"id": account.id, "name": account.name},
        "title": f"{account.name}: review",
        "subtitle": f"{_day(req.since)} to {_day(req.until)}",
        "since": req.since.isoformat(),
        "until": req.until.isoformat(),
        "include": sorted(req.include),
        "sections": [s for s in sections if s["lines"]],
        "filename": filename(account.name, req.until),
    }


def keep_lines(content: Dict[str, Any], keep: Optional[Iterable[str]] = None, drop: Optional[Iterable[str]] = None) -> Dict[str, Any]:
    """The content with only the chosen lines. ``keep`` None means all of them; sections without a line disappear."""
    wanted, dropped = (None if keep is None else set(keep)), set(drop or ())
    sections = []
    for s in content["sections"]:
        lines = [ln for ln in s["lines"] if (wanted is None or ln["id"] in wanted) and ln["id"] not in dropped]
        if lines:
            sections.append({**s, "lines": lines})
    return {**content, "sections": sections}


def filename(account_name: str, day: date) -> str:
    slug = re.sub(r"[^\w]+", "-", account_name, flags=re.UNICODE).strip("-_").lower()[:60] or "account"
    return f"{slug}-review-{day.isoformat()}.pptx"


# --------------------------------------------------------------------------- the file

_ROWS_PER_SLIDE = 11  # wrapped rows of 18 pt text that fit under the title
_CHARS_PER_ROW = 88


def _pages(lines: List[Dict[str, str]]) -> List[List[str]]:
    pages: List[List[str]] = [[]]
    used = 0
    for line in lines:
        rows = 1 + (len(line["text"]) - 1) // _CHARS_PER_ROW
        if pages[-1] and used + rows > _ROWS_PER_SLIDE:
            pages.append([])
            used = 0
        pages[-1].append(line["text"])
        used += rows
    return pages


def render(content: Dict[str, Any], title: Optional[str] = None, subtitle: Optional[str] = None) -> bytes:
    """The .pptx. Titles and bullets are real placeholders, so a company template can be applied in PowerPoint."""
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Inches, Pt

    ink, soft, accent = RGBColor(0x1F, 0x23, 0x33), RGBColor(0x5B, 0x62, 0x77), RGBColor(0x5B, 0x5B, 0xD6)
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)

    def place(shape, left, top, width, height):
        shape.left, shape.top, shape.width, shape.height = Inches(left), Inches(top), Inches(width), Inches(height)

    def bar(slide, top, height):
        shape = slide.shapes.add_shape(1, Inches(0.7), Inches(top), Inches(0.09), Inches(height))
        shape.fill.solid()
        shape.fill.fore_color.rgb = accent
        shape.line.fill.background()

    def write(paragraph, text, size, color, bold=False):
        run = paragraph.add_run()
        run.text = text
        run.font.size, run.font.bold, run.font.color.rgb = Pt(size), bold, color

    from pptx.enum.text import PP_ALIGN

    head = _clean(title) or content["title"]
    cover = prs.slides.add_slide(prs.slide_layouts[0])
    place(cover.shapes.title, 1.0, 2.5, 11.3, 1.4)
    place(cover.placeholders[1], 1.0, 3.95, 11.3, 0.8)
    for shape, text, size, color, bold in ((cover.shapes.title, head, 40, ink, True), (cover.placeholders[1], _clean(subtitle) or content["subtitle"], 20, soft, False)):
        p = shape.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.LEFT
        write(p, text, size, color, bold)
    bar(cover, 2.6, 2.0)

    for section in content["sections"]:
        pages = _pages(section["lines"])
        for number, page in enumerate(pages, 1):
            slide = prs.slides.add_slide(prs.slide_layouts[1])
            place(slide.shapes.title, 1.0, 0.45, 11.3, 0.9)
            place(slide.placeholders[1], 1.0, 1.6, 11.3, 5.3)
            p = slide.shapes.title.text_frame.paragraphs[0]
            p.alignment = PP_ALIGN.LEFT
            write(p, section["title"] + (f" ({number} of {len(pages)})" if len(pages) > 1 else ""), 28, ink, True)
            bar(slide, 0.55, 0.7)
            frame = slide.placeholders[1].text_frame
            frame.word_wrap = True
            for i, text in enumerate(page):
                para = frame.paragraphs[0] if i == 0 else frame.add_paragraph()
                para.space_after = Pt(6)
                write(para, text, 18, ink)
    prs.core_properties.title = head
    prs.core_properties.author = ""
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()
