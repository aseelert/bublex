"""
Account health score
====================

A transparent 0-100 score per account, shown as the colour of the account bubble on Home.
No AI, no stored data: everything is computed from notes, activities, opportunities and contacts.

Points (sum 100)
    - Recency of the newest non-archived note (meeting date, else creation date): up to 55. Full points up to half of
      ``stale_account_days`` (Settings, Activities; default 30), 35 at the threshold, 10 at twice
      the threshold, 0 at three times the threshold (linear in between).
    - Overdue activities (open or in progress, due before today, not archived): 20, minus 7 each.
    - Stale open opportunities (not archived, with a stage other than closed, not checked for
      ``stale_opportunity_days``): 15, minus 5 each.
    - At least one open next step (open or in-progress activity): 5.
    - At least one customer contact known: 5.

Levels: ``good`` (75 and above), ``watch`` (50-74), ``risk`` (below 50) and ``no_data``
(no note yet; score is null, neutral grey and not red).

Each result carries up to 3 human ``reasons``, problems first.

Manual settings (accounts.health_*, migration 0029; all NULL = automatic)
    - ``health_cadence_days``: expected contact rhythm. Replaces ``stale_account_days`` for this account.
    - ``health_snooze_until``: until that date (inclusive) the level is ``snoozed`` (neutral, no risk colour);
      score and reasons are kept for information, the first reason says "Snoozed until DD.MM.YYYY".
    - ``health_override_level`` (good | watch | risk) + ``health_override_until`` (NULL = until removed) +
      ``health_note``: a manual level; the first reason is "Set by you: <note>". It expires by itself.
      An active override wins over a snooze.
    The payload adds ``auto_level`` (the level without any manual setting) and ``manual``
    ``{cadence_days, snooze_until, override_level, override_until, note}`` (ISO dates, null when unset).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, date
from typing import Any, Dict, Iterable, List, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem as ActionItemModel, ActionItemStatus
from app.models.customer import customer_accounts
from app.models.note import Note as NoteModel
from app.models.opportunity import Opportunity as OpportunityModel

GOOD_MIN = 75
WATCH_MIN = 50
MAX_REASONS = 3
_RECENCY_POINTS = [(0.0, 55.0), (0.5, 55.0), (1.0, 35.0), (2.0, 10.0), (3.0, 0.0)]


@dataclass
class HealthInputs:
    """What the score needs per account (all plain numbers, so the rules are testable without a database)."""

    days_since_note: Optional[int]  # None = the account has no note
    overdue_activities: int = 0
    stale_opportunities: int = 0
    open_activities: int = 0
    customer_contacts: int = 0


def _recency_points(days: int, stale_days: int) -> float:
    ratio = max(days, 0) / max(stale_days, 1)
    for (x0, y0), (x1, y1) in zip(_RECENCY_POINTS, _RECENCY_POINTS[1:]):
        if ratio <= x1:
            return y0 + (y1 - y0) * (ratio - x0) / (x1 - x0)
    return 0.0


OVERRIDE_LEVELS = ("good", "watch", "risk")
CADENCE_MIN, CADENCE_MAX = 7, 730
NOTE_MAX = 500


def _de(d: date) -> str:
    return d.strftime("%d.%m.%Y")


@dataclass
class ManualHealth:
    """The manual settings of one account (plain values, so the rules are testable without a database)."""

    cadence_days: Optional[int] = None
    snooze_until: Optional[date] = None
    override_level: Optional[str] = None
    override_until: Optional[date] = None
    note: Optional[str] = None

    def snoozed(self, today: date) -> bool:
        return self.snooze_until is not None and today <= self.snooze_until

    def override_active(self, today: date) -> bool:
        return self.override_level in OVERRIDE_LEVELS and (self.override_until is None or today <= self.override_until)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "cadence_days": self.cadence_days,
            "snooze_until": self.snooze_until.isoformat() if self.snooze_until else None,
            "override_level": self.override_level,
            "override_until": self.override_until.isoformat() if self.override_until else None,
            "note": self.note,
        }


def effective_stale_days(cadence_days: Optional[int], stale_account_days: int) -> int:
    return cadence_days if cadence_days else stale_account_days


def apply_manual(auto: Dict[str, Any], manual: ManualHealth, today: date) -> Dict[str, Any]:
    """Layer the manual settings over an automatic result (see the module docstring)."""
    result = dict(auto)
    result["auto_level"] = auto["level"]
    result["manual"] = manual.to_dict()
    reasons = list(auto["reasons"])
    if manual.override_active(today):
        result["level"] = manual.override_level
        label = f"Set by you: {manual.note.strip()}" if manual.note and manual.note.strip() else "Set by you"
        if manual.override_until:
            label += f" (until {_de(manual.override_until)})"
        reasons = [label] + reasons
    elif manual.snoozed(today):
        result["level"] = "snoozed"
        reasons = [f"Snoozed until {_de(manual.snooze_until)}"] + reasons
    result["reasons"] = reasons[:MAX_REASONS]
    return result


def _plural(count: int, word: str) -> str:
    return f"{count} {word}" if count == 1 else f"{count} {word}s"


def level_for(score: int) -> str:
    return "good" if score >= GOOD_MIN else "watch" if score >= WATCH_MIN else "risk"


def compute_health(inputs: HealthInputs, stale_account_days: int = 30, stale_opportunity_days: int = 14) -> Dict[str, Any]:
    """Pure scoring: ``{score, level, reasons}``. ``score`` is None for ``no_data``."""
    if inputs.days_since_note is None:
        return {"score": None, "level": "no_data", "reasons": ["No notes yet"]}

    days = inputs.days_since_note
    score = _recency_points(days, stale_account_days)
    score += max(0, 20 - 7 * inputs.overdue_activities)
    score += max(0, 15 - 5 * inputs.stale_opportunities)
    score += 5 if inputs.open_activities > 0 else 0
    score += 5 if inputs.customer_contacts > 0 else 0
    score_int = max(0, min(100, round(score)))

    problems: List[str] = []
    if days > stale_account_days:
        # Counted from the last note, note edit, activity or opportunity change (bulk changes ignored, see last_activity_ages)
        problems.append(f"No activity for {_plural(days, 'day')}")
    if inputs.overdue_activities:
        n = inputs.overdue_activities
        problems.append("1 overdue activity" if n == 1 else f"{n} overdue activities")
    if inputs.stale_opportunities:
        noun = "opportunity" if inputs.stale_opportunities == 1 else "opportunities"
        problems.append(f"{inputs.stale_opportunities} {noun} not checked for {stale_opportunity_days} days")
    if inputs.customer_contacts == 0:
        problems.append("No customer contact known")
    if inputs.open_activities == 0:
        problems.append("No open next step")

    positives: List[str] = []
    if days <= stale_account_days:
        positives.append("Last note today" if days == 0 else f"Last note {_plural(days, 'day')} ago")
    if inputs.open_activities > 0:
        positives.append(f"{_plural(inputs.open_activities, 'open next step')}")
    if inputs.customer_contacts > 0:
        positives.append(f"{_plural(inputs.customer_contacts, 'customer contact')} known")

    reasons = (problems + positives)[:MAX_REASONS]
    return {"score": score_int, "level": level_for(score_int), "reasons": reasons}


# Changes that touched this many rows of one kind within the same minute are a bulk change (a tidy-up
# of all notes through MCP, an import, a re-index, auto-archive), not activity on an account.
BULK_EDIT_NOTES = 10

ACTIVITY_LABELS = {"meeting": "new note", "edit": "note update", "activity": "activity", "opportunity": "opportunity"}


def _bulk_seconds(db: Session, column) -> set:
    second = func.strftime("%Y-%m-%d %H:%M", column)
    rows = db.query(second, func.count()).filter(column.isnot(None)).group_by(second).having(func.count() >= BULK_EDIT_NOTES).all()
    return {row[0] for row in rows if row[0]}


def _as_date(value: Any) -> Optional[date]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _stamp(value: Any) -> str:
    return value.strftime("%Y-%m-%d %H:%M") if isinstance(value, datetime) else str(value)[:16].replace("T", " ")


def last_activity_ages(db: Session, ids: Optional[Iterable[int]] = None, today: Optional[date] = None) -> Dict[int, Dict[str, Any]]:
    """``{account_id: {"date", "days", "kind"}}``: when anything last happened on each account.

    Counted: a note's meeting date (else its creation day) and its last edit; an activity created,
    changed or completed; an opportunity created, changed or checked. Archived notes and activities do
    not count, and bulk changes (``BULK_EDIT_NOTES`` or more rows of one kind changed within the same minute)
    are ignored. ``kind`` is meeting | edit | activity | opportunity. Shared by the health score and the
    Today "quiet account" entries, so both agree.
    """
    today = today or date.today()
    wanted = set(ids) if ids is not None else None
    out: Dict[int, Dict[str, Any]] = {}

    def offer(account_id: Optional[int], value: Any, kind: str, bulk: Optional[set] = None) -> None:
        if account_id is None or (wanted is not None and account_id not in wanted):
            return
        if bulk is not None and value is not None and _stamp(value) in bulk:
            return
        day = _as_date(value)
        if day is None:
            return
        day = min(day, today) if kind != "meeting" else day
        current = out.get(account_id)
        if current is None or day > current["date"]:
            out[account_id] = {"date": day, "days": max((today - day).days, 0), "kind": kind}

    def scoped(query, column):
        return query.filter(column.in_(wanted)) if wanted is not None and len(wanted) < 900 else query

    note_bulk = _bulk_seconds(db, NoteModel.updated_at)
    q = scoped(db.query(NoteModel.account_id, NoteModel.due_date, NoteModel.created_at, NoteModel.updated_at).filter(NoteModel.is_archived.is_(False)), NoteModel.account_id)
    for account_id, due, created, updated in q:
        offer(account_id, due or created, "meeting")
        offer(account_id, updated, "edit", note_bulk)

    act_bulk = _bulk_seconds(db, ActionItemModel.updated_at)
    act_created_bulk = _bulk_seconds(db, ActionItemModel.created_at)
    q = scoped(db.query(ActionItemModel.account_id, ActionItemModel.created_at, ActionItemModel.updated_at, ActionItemModel.completed_at).filter(ActionItemModel.is_archived.is_(False)), ActionItemModel.account_id)
    for account_id, created, updated, completed in q:
        offer(account_id, created, "activity", act_created_bulk)
        offer(account_id, updated, "activity", act_bulk)
        offer(account_id, completed, "activity")

    opp_bulk = _bulk_seconds(db, OpportunityModel.updated_at)
    opp_created_bulk = _bulk_seconds(db, OpportunityModel.created_at)
    q = scoped(db.query(OpportunityModel.account_id, OpportunityModel.created_at, OpportunityModel.updated_at, OpportunityModel.last_checked).filter(OpportunityModel.archived.is_(False)), OpportunityModel.account_id)
    for account_id, created, updated, checked in q:
        offer(account_id, created, "opportunity", opp_created_bulk)
        offer(account_id, updated, "opportunity", opp_bulk)
        offer(account_id, checked, "opportunity")
    return out


# Older name, kept for callers and tests
newest_note_ages = last_activity_ages


def manual_for_accounts(db: Session, ids: Optional[Iterable[int]] = None) -> Dict[int, ManualHealth]:
    q = db.query(
        AccountModel.id, AccountModel.health_cadence_days, AccountModel.health_snooze_until,
        AccountModel.health_override_level, AccountModel.health_override_until, AccountModel.health_note,
    )
    wanted = set(ids) if ids is not None else None
    if wanted is not None and len(wanted) < 900:
        q = q.filter(AccountModel.id.in_(wanted))
    return {
        row[0]: ManualHealth(row[1], row[2], row[3], row[4], row[5])
        for row in q
        if wanted is None or row[0] in wanted
    }


def health_for_accounts(
    db: Session,
    account_ids: Optional[Iterable[int]] = None,
    today: Optional[date] = None,
    thresholds: Optional[Dict[str, int]] = None,
) -> Dict[int, Dict[str, Any]]:
    """Health per account id with five grouped queries (no per-account queries). All accounts when ids is None.

    Personal accounts always get ``level: no_data`` with ``personal: true`` (no health colour)."""
    from app.api.opportunities import is_stale
    from app.services import notifications

    today = today or date.today()
    limits = thresholds or notifications.get_thresholds(db)
    stale_account = limits["stale_account_days"]
    stale_opp = limits["stale_opportunity_days"]

    ids = list(account_ids) if account_ids is not None else [row[0] for row in db.query(AccountModel.id).filter(AccountModel.archived_at.is_(None)).all()]
    if not ids:
        return {}
    wanted = set(ids)

    def scoped(query, column):
        return query.filter(column.in_(ids)) if len(ids) < 900 else query

    last_note = {account_id: info["days"] for account_id, info in newest_note_ages(db, ids, today).items()}
    manual = manual_for_accounts(db, ids)

    overdue: Dict[int, int] = {}
    open_count: Dict[int, int] = {}
    q = (
        db.query(ActionItemModel.account_id, ActionItemModel.due_date)
        .filter(
            ActionItemModel.is_archived.is_(False),
            ActionItemModel.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]),
        )
    )
    for account_id, due in scoped(q, ActionItemModel.account_id):
        if account_id not in wanted:
            continue
        open_count[account_id] = open_count.get(account_id, 0) + 1
        if due is not None and due < today:
            overdue[account_id] = overdue.get(account_id, 0) + 1

    stale_opps: Dict[int, int] = {}
    q = db.query(OpportunityModel.account_id, OpportunityModel.last_checked).filter(
        OpportunityModel.archived.is_(False),
        OpportunityModel.stage.isnot(None),
        OpportunityModel.stage != "closed",
    )
    for account_id, checked in scoped(q, OpportunityModel.account_id):
        if account_id in wanted and is_stale({"last_checked": checked.isoformat() if checked else None}, stale_opp):
            stale_opps[account_id] = stale_opps.get(account_id, 0) + 1

    contacts: Dict[int, int] = {}
    q = db.query(customer_accounts.c.account_id, func.count(customer_accounts.c.customer_id)).group_by(customer_accounts.c.account_id)
    for account_id, total in scoped(q, customer_accounts.c.account_id):
        contacts[account_id] = total

    personal = {row[0] for row in db.query(AccountModel.id).filter(AccountModel.is_personal.is_(True)).all()}
    out: Dict[int, Dict[str, Any]] = {}
    for account_id in ids:
        if account_id in personal:  # a private space has no health colour (no score, no reasons)
            out[account_id] = {"score": None, "level": "no_data", "reasons": [], "auto_level": "no_data",
                               "manual": ManualHealth().to_dict(), "personal": True}
            continue
        inputs = HealthInputs(
            days_since_note=last_note.get(account_id),
            overdue_activities=overdue.get(account_id, 0),
            stale_opportunities=stale_opps.get(account_id, 0),
            open_activities=open_count.get(account_id, 0),
            customer_contacts=contacts.get(account_id, 0),
        )
        settings = manual.get(account_id) or ManualHealth()
        auto = compute_health(inputs, stale_account, stale_opp)
        if settings.cadence_days:
            shown = compute_health(inputs, settings.cadence_days, stale_opp)
        else:
            shown = auto
        result = apply_manual(shown, settings, today)
        result["auto_level"] = auto["level"]
        out[account_id] = result
    return out


def validate_settings(fields: Dict[str, Any], today: Optional[date] = None) -> Dict[str, Any]:
    """Validate and normalise the keys of a health-settings update (only keys present are returned). Raises ValueError."""
    today = today or date.today()
    clean: Dict[str, Any] = {}
    if "cadence_days" in fields:
        v = fields["cadence_days"]
        if v is not None:
            if isinstance(v, bool) or not isinstance(v, int) or not CADENCE_MIN <= v <= CADENCE_MAX:
                raise ValueError(f"cadence_days must be a whole number of days between {CADENCE_MIN} and {CADENCE_MAX}")
        clean["cadence_days"] = v
    for key in ("snooze_until", "override_until"):
        if key in fields:
            v = fields[key]
            if isinstance(v, str):
                try:
                    v = date.fromisoformat(v[:10])
                except ValueError:
                    raise ValueError(f"{key} must be a date YYYY-MM-DD")
            if v is not None and v < today:
                raise ValueError(f"{key} cannot be in the past")
            if v is not None and (v - today).days > 3650:
                raise ValueError(f"{key} is too far in the future")
            clean[key] = v
    if "override_level" in fields:
        v = fields["override_level"]
        if v is not None and v not in OVERRIDE_LEVELS:
            raise ValueError("override_level must be good, watch or risk")
        clean["override_level"] = v
    if "note" in fields:
        v = fields["note"]
        if v is not None:
            v = str(v).strip()[:NOTE_MAX] or None
        clean["note"] = v
    return clean


def apply_settings(db: Session, account: AccountModel, fields: Dict[str, Any], today: Optional[date] = None) -> Dict[str, Any]:
    """Store a validated health-settings update on ``account`` and return its new health. Clearing the level clears its date and note."""
    clean = validate_settings(fields, today)
    mapping = {
        "cadence_days": "health_cadence_days", "snooze_until": "health_snooze_until",
        "override_level": "health_override_level", "override_until": "health_override_until", "note": "health_note",
    }
    for key, value in clean.items():
        setattr(account, mapping[key], value)
    if account.health_override_level is None:
        account.health_override_until = None
        if "note" not in clean:
            account.health_note = None
    db.commit()
    db.refresh(account)
    return health_for_accounts(db, [account.id], today)[account.id]
