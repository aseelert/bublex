"""
Week in review
==============

"Where did my time go?" for one week (or up to four): computed live from notes, activities, opportunities and
files; nothing is stored (no database change). It is the starting point of the manager report.

Endpoints:
    GET /api/review/week - the review of one period

Query parameters:
    - start: any date (YYYY-MM-DD); it is moved back to the Monday of its week. Default: the Monday of the current
      week, minus (weeks - 1) weeks, so the period always ends with the current week.
    - weeks: 1-4 (default 1), length of the period
    - include_private: also count personal accounts (left out by default, like archived accounts)
    - summary: 1 asks the model (feature "week_review") for a short "my week" paragraph in the language of most
      notes. Without it (default) no model is called. If the model fails the facts are still returned (``summary_error``).

Response: ``period`` (start, end, weeks), ``previous_period``, ``totals`` (notes, meetings by meeting type,
activities created / completed, overdue_now, opportunities checked / updated, files), ``previous_totals``,
``deltas`` (totals minus the previous period), ``accounts`` (per account: notes, meetings by type, activities_done,
activities_open, share_pct by notes + completed activities; sorted by share), ``topics`` (top note tags and
product names), ``highlights`` (note titles with date, customer/partner/on-site first) and ``summary`` /
``summary_error`` when asked for.

What counts: a note belongs to the week of its date (``due_date``, else the day it was created); archived notes are
left out. Activities: created = created in the period, completed = ``completed_at`` in the period, overdue_now =
open or in progress and due before today (not limited to the period). Opportunities: checked = ``last_checked`` in
the period; updated = changed in the period (a stage change cannot be told from other edits). Files = attachments
(not images) added in the period.

Sensitive notes: counted, but only their title is returned and neither their text nor their tags reach topics or the
model prompt (the title is left out of the prompt too).

Related Files:
    - app/api/mcp_manage.py: bublex_get_week_review
    - frontend/src/components/week-review/, frontend/src/services/api/week-review.api.ts
"""
import logging
import re
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, Query
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.account import Account
from app.models.action_item import ActionItem, ActionItemStatus
from app.models.note import Note, NoteTag
from app.models.note_image import NoteImage
from app.models.opportunity import Opportunity
from app.models.product_highlight import ProductHighlight
from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts
from app.services.note_redaction import is_sensitive

logger = logging.getLogger(__name__)
router = APIRouter()

FEATURE = "week_review"  # its own model choice (Settings → AI → Models per feature)
MEETING_TYPES = ["customer", "partner", "onsite", "internal", "email", "generic"]
HIGHLIGHT_ORDER = {"customer": 0, "onsite": 0, "partner": 1, "email": 2, "internal": 3, "generic": 4}
MAX_HIGHLIGHTS = 8
MAX_TOPICS = 8
TOTAL_KEYS = [
    "notes", "customer_meetings", "internal_meetings", "partner_meetings", "onsite_meetings",
    "activities_created", "activities_completed", "overdue_now", "opportunities_checked", "opportunities_updated", "files",
]


def monday_of(day: date) -> date:
    return day - timedelta(days=day.weekday())


def resolve_period(start: Optional[date], weeks: int, today: Optional[date] = None) -> Tuple[date, date]:
    today = today or date.today()
    weeks = max(1, min(4, weeks))
    first = monday_of(start) if start else monday_of(today) - timedelta(weeks=weeks - 1)
    return first, first + timedelta(weeks=weeks) - timedelta(days=1)


def _bounds(first: date, last: date) -> Tuple[datetime, datetime]:
    return datetime.combine(first, datetime.min.time()), datetime.combine(last + timedelta(days=1), datetime.min.time())


def _note_day(note: Note) -> Optional[date]:
    if note.due_date:
        return note.due_date
    return note.created_at.date() if note.created_at else None


def _period_notes(db: Session, first: date, last: date, include_private: bool = False) -> List[Note]:
    lo, hi = _bounds(first, last)
    return (
        exclude_personal_accounts(exclude_archived_accounts(db.query(Note), Note.account_id), Note.account_id, include_private)
        .filter(Note.is_archived.is_(False))
        .filter(or_(
            and_(Note.due_date.isnot(None), Note.due_date >= first, Note.due_date <= last),
            and_(Note.due_date.is_(None), Note.created_at >= lo, Note.created_at < hi),
        ))
        .all()
    )


def _count(query) -> int:
    return int(query.scalar() or 0)


def _totals(db: Session, notes: List[Note], first: date, last: date, include_private: bool = False) -> Dict[str, int]:
    lo, hi = _bounds(first, last)
    by_type = Counter((n.meeting_type or "internal") for n in notes)
    open_states = [ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]

    def visible(query, column):
        return exclude_personal_accounts(exclude_archived_accounts(query, column), column, include_private)

    return {
        "notes": len(notes),
        "customer_meetings": by_type["customer"],
        "internal_meetings": by_type["internal"],
        "partner_meetings": by_type["partner"],
        "onsite_meetings": by_type["onsite"],
        "activities_created": _count(visible(db.query(func.count(ActionItem.id)), ActionItem.account_id).filter(ActionItem.created_at >= lo, ActionItem.created_at < hi)),
        "activities_completed": _count(visible(db.query(func.count(ActionItem.id)), ActionItem.account_id).filter(
            ActionItem.status == ActionItemStatus.COMPLETED, ActionItem.completed_at >= lo, ActionItem.completed_at < hi)),
        # "now" is always now: the open backlog does not depend on the week that is shown
        "overdue_now": _count(visible(db.query(func.count(ActionItem.id)), ActionItem.account_id).filter(
            ActionItem.status.in_(open_states), ActionItem.is_archived.is_(False),
            ActionItem.due_date.isnot(None), ActionItem.due_date < date.today())),
        "opportunities_checked": _count(visible(db.query(func.count(Opportunity.id)), Opportunity.account_id).filter(
            Opportunity.archived.is_(False), Opportunity.last_checked >= first, Opportunity.last_checked <= last)),
        "opportunities_updated": _count(visible(db.query(func.count(Opportunity.id)), Opportunity.account_id).filter(
            Opportunity.archived.is_(False), Opportunity.updated_at >= lo, Opportunity.updated_at < hi)),
        "files": _count(db.query(func.count(NoteImage.id)).join(Note, Note.id == NoteImage.note_id).filter(
            Note.account_id.notin_(select(Account.id).where(Account.archived_at.isnot(None))),
            *([] if include_private else [Note.account_id.notin_(select(Account.id).where(Account.is_personal.is_(True)))]),
            NoteImage.kind == "file", NoteImage.created_at >= lo, NoteImage.created_at < hi)),
    }


def _account_rows(db: Session, notes: List[Note], first: date, last: date, include_private: bool = False) -> List[Dict[str, Any]]:
    lo, hi = _bounds(first, last)
    rows: Dict[int, Dict[str, Any]] = {}

    def row(account_id: int) -> Dict[str, Any]:
        return rows.setdefault(account_id, {"account_id": account_id, "notes": 0, "meetings": defaultdict(int), "activities_done": 0, "activities_open": 0})

    for note in notes:
        r = row(note.account_id)
        r["notes"] += 1
        r["meetings"][note.meeting_type or "internal"] += 1
    done = (
        db.query(ActionItem.account_id, func.count(ActionItem.id))
        .filter(ActionItem.status == ActionItemStatus.COMPLETED, ActionItem.completed_at >= lo, ActionItem.completed_at < hi)
        .group_by(ActionItem.account_id).all()
    )
    for account_id, n in done:
        row(account_id)["activities_done"] = n
    open_now = (
        db.query(ActionItem.account_id, func.count(ActionItem.id))
        .filter(ActionItem.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]), ActionItem.is_archived.is_(False))
        .filter(ActionItem.account_id.in_(list(rows)) if rows else False)
        .group_by(ActionItem.account_id).all()
    )
    for account_id, n in open_now:
        if account_id in rows:
            rows[account_id]["activities_open"] = n
    account_query = db.query(Account).filter(Account.id.in_(list(rows)), Account.archived_at.is_(None))
    if not include_private:
        account_query = account_query.filter(Account.is_personal.is_(False))
    accounts = {a.id: a for a in account_query.all()} if rows else {}
    rows = {k: v for k, v in rows.items() if k in accounts}  # archived accounts are not part of the review
    weight_total = sum(r["notes"] + r["activities_done"] for r in rows.values()) or 1
    result = []
    for account_id, r in rows.items():
        account = accounts.get(account_id)
        if account is None:
            continue
        clusters = sorted(c.name for c in account.clusters)
        weight = r["notes"] + r["activities_done"]
        result.append({
            "account_id": account_id, "account_name": account.name, "cluster": clusters[0] if clusters else None,
            "notes": r["notes"], "meetings": dict(r["meetings"]), "activities_done": r["activities_done"],
            "activities_open": r["activities_open"], "share_pct": round(100.0 * weight / weight_total, 1),
        })
    result.sort(key=lambda x: (-x["share_pct"], x["account_name"].lower()))
    return result


def _topics(db: Session, notes: List[Note]) -> List[Dict[str, Any]]:
    """Most used tags and product names of the (non-sensitive) notes of the period."""
    open_notes = [n for n in notes if not is_sensitive(n)]
    if not open_notes:
        return []
    counts: Counter = Counter()
    ids = [n.id for n in open_notes]
    for (tag,) in db.query(NoteTag.tag_name).filter(NoteTag.note_id.in_(ids)).all():
        counts[("tag", tag)] += 1
    products = [p.product_name for p in db.query(ProductHighlight).all() if p.product_name and len(p.product_name) >= 3]
    for note in open_notes:
        text = f"{note.title or ''}\n{note.content or ''}".lower()
        for name in products:
            if re.search(r"(?<!\w)" + re.escape(name.lower()) + r"(?!\w)", text):
                counts[("product", name)] += 1
    merged: Dict[str, Tuple[str, str, int]] = {}  # a tag and a product with the same name are one topic (the larger count wins)
    for (kind, name), n in counts.items():
        key = name.lower()
        if key not in merged or n > merged[key][2] or (n == merged[key][2] and kind == "product"):
            merged[key] = (kind, name, n)
    ranked = sorted(merged.values(), key=lambda v: (-v[2], v[1].lower()))[:MAX_TOPICS]
    return [{"name": name, "kind": kind, "count": n} for kind, name, n in ranked]


def _highlights(notes: List[Note], names: Dict[int, str]) -> List[Dict[str, Any]]:
    ordered = sorted(notes, key=lambda n: (HIGHLIGHT_ORDER.get(n.meeting_type or "internal", 5), -(_note_day(n) or date.min).toordinal()))
    return [
        {"note_id": n.id, "title": n.title, "date": _note_day(n).isoformat() if _note_day(n) else None,
         "account_id": n.account_id, "account_name": names.get(n.account_id), "meeting_type": n.meeting_type or "internal",
         "is_sensitive": bool(n.is_sensitive)}
        for n in ordered[:MAX_HIGHLIGHTS]
    ]


def _de(iso: str) -> str:
    try:
        return date.fromisoformat(str(iso)[:10]).strftime("%d.%m.%Y")
    except ValueError:
        return str(iso)


def build_prompt(review: Dict[str, Any], notes: List[Note]) -> str:
    t = review["totals"]
    accounts = ", ".join(f"{a['account_name']} ({a['share_pct']:.0f}%)" for a in review["accounts"][:6]) or "none"
    titles = "\n".join(f"- {n.title}" for n in notes if not is_sensitive(n))[:1500]
    topics = ", ".join(x["name"] for x in review["topics"]) or "none"
    return (
        "Write a short 'my week' paragraph of at most 4 sentences for my manager report, in the first person. "
        "Write it in the language most of the note titles below are written in (German or English). "
        "Use only the facts given, no invention, no bullet points, no headings.\n\n"
        f"Period (the week to write about, not today's week): {_de(review['period']['start'])} to {_de(review['period']['end'])}. "
        "Write about this period only; write dates as DD.MM.YYYY.\n"
        f"Notes: {t['notes']} (customer {t['customer_meetings']}, partner {t['partner_meetings']}, on-site {t['onsite_meetings']}, internal {t['internal_meetings']})\n"
        f"Activities: {t['activities_created']} created, {t['activities_completed']} completed, {t['overdue_now']} overdue now\n"
        f"Opportunities checked: {t['opportunities_checked']}\n"
        f"Time by account: {accounts}\nTopics: {topics}\nNote titles:\n{titles}\n"
    )


def _default_generate(prompt: str) -> str:
    from app.services import text_generation

    return text_generation.complete(prompt, feature=FEATURE)


def build_week_review(db: Session, start: Optional[date] = None, weeks: int = 1, summary: bool = False,
                      today: Optional[date] = None, generate=None, include_private: bool = False) -> Dict[str, Any]:
    first, last = resolve_period(start, weeks, today)
    span = (last - first).days + 1
    prev_first, prev_last = first - timedelta(days=span), first - timedelta(days=1)
    notes = _period_notes(db, first, last, include_private)
    totals = _totals(db, notes, first, last, include_private)
    previous = _totals(db, _period_notes(db, prev_first, prev_last, include_private), prev_first, prev_last, include_private)
    accounts = _account_rows(db, notes, first, last, include_private)
    names = {a["account_id"]: a["account_name"] for a in accounts}
    review: Dict[str, Any] = {
        "period": {"start": first.isoformat(), "end": last.isoformat(), "weeks": span // 7},
        "previous_period": {"start": prev_first.isoformat(), "end": prev_last.isoformat()},
        "totals": totals,
        "previous_totals": previous,
        "deltas": {k: totals[k] - previous[k] for k in TOTAL_KEYS},
        "meetings_by_type": dict(Counter(n.meeting_type or "internal" for n in notes)),
        "accounts": accounts,
        "topics": _topics(db, notes),
        "highlights": _highlights(notes, names),
    }
    if summary:
        review["summary"], review["summary_error"] = None, None
        from app.services.ai_switch import ai_enabled

        if not notes:
            review["summary_error"] = "No notes in this period, nothing to summarise."
        elif not ai_enabled():  # AI switched off (#94): the facts without the paragraph
            review["summary_error"] = "AI is switched off, so there is no summary paragraph."
        else:
            try:
                review["summary"] = ((generate or _default_generate)(build_prompt(review, notes)) or "").strip() or None
            except Exception as exc:  # model down or provider failure: the facts are still worth showing
                logger.info("week review: model failed: %s", exc)
                review["summary_error"] = f"The model could not write the summary: {str(exc)[:200]}"
    return review


@router.get("/review/week")
def get_week_review(
    start: Optional[date] = Query(None, description="Any date; moved back to its Monday"),
    weeks: int = Query(1, ge=1, le=4),
    summary: bool = Query(False, description="Ask the model for a short 'my week' paragraph"),
    include_private: bool = Query(False, description="Also count personal accounts (left out by default)"),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return build_week_review(db, start=start, weeks=weeks, summary=summary, include_private=include_private)
