"""
Yearly goals and their achievements
===================================

The data rules behind the Goals page, the REST API (``app/api/goals.py``) and the MCP tools (``app/api/mcp_goals.py``):

* A goal belongs to a year and has a status: ``active`` (matched against notes), ``achieved`` or ``dropped``.
* Achievements are ``confirmed`` (they count), ``suggested`` (a possible match waiting for the user) or ``dismissed``
  (kept so the same note is not suggested again). Lists show confirmed ones; suggestions are listed apart.
* Archive and restore for goals and achievements; delete removes for good (a goal takes its achievements along).
* Sensitive notes are never matched; an achievement from a sensitive note (added by hand) shows no note title.

Year-end export: :func:`export_markdown` writes every goal of a year with its confirmed achievements.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.goal import Goal, GoalAchievement
from app.models.note import Note

GOAL_STATUSES = ("active", "overachieved", "achieved", "not_achieved", "dropped")
STATUS_LABELS = {"active": "In progress", "overachieved": "Overachieved", "achieved": "Achieved", "not_achieved": "Not achieved", "dropped": "Dropped"}
DEFAULT_CATEGORIES = ("Business Outcomes", "Skills", "Behaviors")
STATES = ("confirmed", "suggested", "dismissed")
SOURCES = ("manual", "auto", "mcp")


class GoalError(ValueError):
    """A request that cannot be done (unknown record, bad value). ``status`` is the HTTP status to answer with."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _now() -> datetime:
    return datetime.utcnow()


def _iso(value) -> Optional[str]:
    return value.isoformat() if value else None


# ---------------------------------------------------------------- serialize

def achievement_dict(db: Session, row: GoalAchievement, goal: Optional[Goal] = None) -> Dict[str, Any]:
    note = db.get(Note, row.note_id) if row.note_id else None
    out: Dict[str, Any] = {
        "id": row.id,
        "goal_id": row.goal_id,
        "title": row.title,
        "description": row.description,
        "achieved_on": _iso(row.achieved_on),
        "note_id": row.note_id,
        "note_title": None,
        "account_id": None,
        "account_name": None,
        "is_personal": False,
        "state": row.state,
        "source": row.source,
        "score": round(row.score, 3) if row.score is not None else None,
        "is_archived": bool(row.is_archived),
        "archived_at": _iso(row.archived_at),
        "created_at": _iso(row.created_at),
        "updated_at": _iso(row.updated_at),
    }
    if note is not None:
        out["note_title"] = "Sensitive note" if note.is_sensitive else note.title
        out["account_id"] = note.account_id
        account = note.account
        out["account_name"] = account.name if account else None
        out["is_personal"] = bool(getattr(account, "is_personal", False))
    if goal is not None:
        out["goal_title"] = goal.title
        out["goal_year"] = goal.year
    return out


def goal_dict(db: Session, goal: Goal, *, with_achievements: bool = False, include_archived: bool = False) -> Dict[str, Any]:
    rows = [a for a in goal.achievements if a.state != "dismissed"]
    confirmed = [a for a in rows if a.state == "confirmed" and not a.is_archived]
    suggested = [a for a in rows if a.state == "suggested" and not a.is_archived]
    last = max((a.achieved_on or (a.created_at.date() if a.created_at else None) for a in confirmed), default=None, key=lambda d: d or date.min)
    out: Dict[str, Any] = {
        "id": goal.id,
        "title": goal.title,
        "goal_text": goal.goal_text,
        "year": goal.year,
        "status": goal.status,
        "category": goal.category,
        "position": goal.position,
        "is_archived": bool(goal.is_archived),
        "archived_at": _iso(goal.archived_at),
        "achievement_count": len(confirmed),
        "suggestion_count": len(suggested),
        "last_achieved_on": _iso(last),
        "created_at": _iso(goal.created_at),
        "updated_at": _iso(goal.updated_at),
    }
    if with_achievements:
        listed = [a for a in rows if a.state == "confirmed" and (include_archived or not a.is_archived)]
        listed.sort(key=lambda a: (a.achieved_on or date.min, a.id), reverse=True)
        out["achievements"] = [achievement_dict(db, a) for a in listed]
        out["suggestions"] = [achievement_dict(db, a) for a in sorted(suggested, key=lambda a: -(a.score or 0))]
    return out


# ---------------------------------------------------------------- goals

def get_goal(db: Session, goal_id: int) -> Goal:
    goal = db.get(Goal, goal_id)
    if goal is None:
        raise GoalError(f"Goal {goal_id} not found", 404)
    return goal


def list_goals(db: Session, *, year: Optional[int] = None, include_archived: bool = False, status: Optional[str] = None) -> List[Goal]:
    q = db.query(Goal)
    if year is not None:
        q = q.filter(Goal.year == year)
    if not include_archived:
        q = q.filter(Goal.is_archived.is_(False))
    if status:
        q = q.filter(Goal.status == status)
    return q.order_by(Goal.year.desc(), Goal.position, Goal.id).all()


def years(db: Session) -> List[int]:
    found = {y for (y,) in db.query(Goal.year).distinct().all()}
    found.add(date.today().year)
    return sorted(found, reverse=True)


def _check_status(status: Optional[str]) -> None:
    if status is not None and status not in GOAL_STATUSES:
        raise GoalError(f"status must be one of {', '.join(GOAL_STATUSES)}")


def _category(value) -> Optional[str]:
    text = " ".join(str(value or "").split())[:60]
    return text or None


def categories(db: Session) -> List[str]:
    """The groups to offer: the defaults first, then every other one in use."""
    used = sorted({c for (c,) in db.query(Goal.category).distinct().all() if c} - set(DEFAULT_CATEGORIES), key=str.lower)
    return [*DEFAULT_CATEGORIES, *used]


def create_goal(db: Session, *, title: str, goal_text: Optional[str] = None, year: Optional[int] = None,
                status: str = "active", category: Optional[str] = None) -> Goal:
    title = (title or "").strip()
    if not title:
        raise GoalError("title is required")
    _check_status(status)
    year = int(year or date.today().year)
    position = (db.query(Goal).filter(Goal.year == year).count())
    goal = Goal(title=title[:200], goal_text=(goal_text or "").strip() or None, year=year, status=status, position=position,
                category=_category(category))
    db.add(goal)
    db.commit()
    db.refresh(goal)
    return goal


def update_goal(db: Session, goal_id: int, changes: Dict[str, Any]) -> Goal:
    goal = get_goal(db, goal_id)
    if "title" in changes:
        title = (changes["title"] or "").strip()
        if not title:
            raise GoalError("title cannot be empty")
        goal.title = title[:200]
    if "goal_text" in changes:
        goal.goal_text = (changes["goal_text"] or "").strip() or None
    if "year" in changes and changes["year"] is not None:
        goal.year = int(changes["year"])
    if "status" in changes and changes["status"] is not None:
        _check_status(changes["status"])
        goal.status = changes["status"]
    if "position" in changes and changes["position"] is not None:
        goal.position = int(changes["position"])
    if "category" in changes:
        goal.category = _category(changes["category"])
    if "is_archived" in changes and changes["is_archived"] is not None:
        set_goal_archived(db, goal, bool(changes["is_archived"]), commit=False)
    db.commit()
    db.refresh(goal)
    return goal


def set_goal_archived(db: Session, goal: Goal, archived: bool, *, commit: bool = True) -> Goal:
    goal.is_archived = archived
    goal.archived_at = _now() if archived else None
    if commit:
        db.commit()
        db.refresh(goal)
    return goal


def delete_goal(db: Session, goal_id: int) -> Dict[str, Any]:
    goal = get_goal(db, goal_id)
    count = len(goal.achievements)
    db.delete(goal)
    db.commit()
    return {"deleted": True, "goal_id": goal_id, "achievements_deleted": count}


# ---------------------------------------------------------------- achievements

def get_achievement(db: Session, achievement_id: int) -> GoalAchievement:
    row = db.get(GoalAchievement, achievement_id)
    if row is None:
        raise GoalError(f"Achievement {achievement_id} not found", 404)
    return row


def _parse_date(value) -> Optional[date]:
    if value in (None, ""):
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError as exc:
        raise GoalError("achieved_on must be a date (YYYY-MM-DD)") from exc


def create_achievement(db: Session, goal_id: int, *, title: str, description: Optional[str] = None,
                       achieved_on=None, note_id: Optional[int] = None, source: str = "manual") -> GoalAchievement:
    get_goal(db, goal_id)
    title = (title or "").strip()
    note = db.get(Note, note_id) if note_id else None
    if note_id and note is None:
        raise GoalError(f"Note {note_id} not found", 404)
    if not title and note is not None:
        title = "Sensitive note" if note.is_sensitive else note.title
    if not title:
        raise GoalError("title is required")
    if note is not None:
        existing = db.query(GoalAchievement).filter(GoalAchievement.goal_id == goal_id, GoalAchievement.note_id == note.id).first()
        if existing is not None:  # one row per goal and note: adding it again confirms it
            existing.state = "confirmed"
            existing.is_archived = False
            existing.archived_at = None
            db.commit()
            db.refresh(existing)
            return existing
    on = _parse_date(achieved_on) or (note.due_date if note is not None and note.due_date else None) or date.today()
    row = GoalAchievement(goal_id=goal_id, title=title[:500], description=(description or "").strip() or None,
                          achieved_on=on, note_id=note.id if note is not None else None, state="confirmed",
                          source=source if source in SOURCES else "manual")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def update_achievement(db: Session, achievement_id: int, changes: Dict[str, Any]) -> GoalAchievement:
    row = get_achievement(db, achievement_id)
    if "title" in changes and changes["title"] is not None:
        title = changes["title"].strip()
        if not title:
            raise GoalError("title cannot be empty")
        row.title = title[:500]
    if "description" in changes:
        row.description = (changes["description"] or "").strip() or None
    if "achieved_on" in changes:
        row.achieved_on = _parse_date(changes["achieved_on"])
    if "goal_id" in changes and changes["goal_id"] is not None and changes["goal_id"] != row.goal_id:
        get_goal(db, int(changes["goal_id"]))
        if row.note_id and db.query(GoalAchievement).filter(GoalAchievement.goal_id == changes["goal_id"],
                                                               GoalAchievement.note_id == row.note_id).first():
            raise GoalError("That goal already has this note as an achievement")
        row.goal_id = int(changes["goal_id"])
    if "state" in changes and changes["state"] is not None:
        if changes["state"] not in STATES:
            raise GoalError(f"state must be one of {', '.join(STATES)}")
        row.state = changes["state"]
    if "is_archived" in changes and changes["is_archived"] is not None:
        row.is_archived = bool(changes["is_archived"])
        row.archived_at = _now() if row.is_archived else None
    db.commit()
    db.refresh(row)
    return row


def delete_achievement(db: Session, achievement_id: int) -> Dict[str, Any]:
    row = get_achievement(db, achievement_id)
    if row.note_id and row.source == "auto":
        # keep a dismissed marker so the same note is not found again for this goal on its next save
        row.state = "dismissed"
        row.is_archived = False
        db.commit()
        return {"deleted": True, "achievement_id": achievement_id, "kept_as_dismissed": True}
    db.delete(row)
    db.commit()
    return {"deleted": True, "achievement_id": achievement_id}


def for_note(db: Session, note_id: int) -> List[Dict[str, Any]]:
    """Confirmed and suggested achievements of a note, with their goal (the "Counts for goal" chips)."""
    rows = (db.query(GoalAchievement, Goal).join(Goal, Goal.id == GoalAchievement.goal_id)
            .filter(GoalAchievement.note_id == note_id, GoalAchievement.state.in_(("confirmed", "suggested")),
                    GoalAchievement.is_archived.is_(False), Goal.is_archived.is_(False))
            .order_by(GoalAchievement.state, Goal.position).all())
    return [achievement_dict(db, a, goal) for a, goal in rows]


def suggestions(db: Session, year: Optional[int] = None) -> List[Dict[str, Any]]:
    q = (db.query(GoalAchievement, Goal).join(Goal, Goal.id == GoalAchievement.goal_id)
         .filter(GoalAchievement.state == "suggested", GoalAchievement.is_archived.is_(False), Goal.is_archived.is_(False)))
    if year is not None:
        q = q.filter(Goal.year == year)
    return [achievement_dict(db, a, goal) for a, goal in q.order_by(GoalAchievement.score.desc(), GoalAchievement.id.desc()).all()]


# ---------------------------------------------------------------- export

def export_markdown(db: Session, year: int, *, include_archived: bool = False) -> str:
    """All goals of ``year`` with their confirmed achievements, newest first, as Markdown."""
    goals = list_goals(db, year=year, include_archived=include_archived)
    order = {c: i for i, c in enumerate(DEFAULT_CATEGORIES)}
    goals.sort(key=lambda g: (g.category is None, order.get(g.category or "", 99), (g.category or "").lower(), g.position, g.id))
    lines = [f"# Goals {year}", ""]
    if not goals:
        lines.append("No goals for this year yet.")
    current = object()
    for goal in goals:
        if goal.category != current:
            current = goal.category
            if any(g.category for g in goals):
                lines += [f"## {goal.category or 'Other goals'}", ""]
        data = goal_dict(db, goal, with_achievements=True, include_archived=include_archived)
        status = "" if goal.status == "active" else f" ({STATUS_LABELS.get(goal.status, goal.status).lower()})"
        heading = "###" if any(g.category for g in goals) else "##"
        lines.append(f"{heading} {goal.title}{status}")
        if goal.goal_text:
            lines += ["", goal.goal_text]
        lines += ["", f"{data['achievement_count']} achievement{'s' if data['achievement_count'] != 1 else ''}", ""]
        for a in data["achievements"]:
            day = date.fromisoformat(a["achieved_on"]).strftime("%d.%m.%Y") if a["achieved_on"] else ""
            note = f" (note: {a['note_title']})" if a["note_title"] else ""
            lines.append(f"- {day} {a['title']}{note}".replace("-  ", "- "))
            if a["description"]:
                lines.append(f"  {a['description']}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


# ---------------------------------------------------------------- link to the company goal tool

def _prefs(db: Session):
    from app.models.user_preference import UserPreference

    row = db.query(UserPreference).filter(UserPreference.id == 1).first()
    if row is None:
        row = UserPreference(id=1)
        db.add(row)
        db.flush()
    return row


def tool_link(db: Session) -> Dict[str, Optional[str]]:
    row = _prefs(db)
    return {"tool_url": row.goal_tool_url, "tool_label": row.goal_tool_label}


def set_tool_link(db: Session, url: Optional[str], label: Optional[str]) -> Dict[str, Optional[str]]:
    """Save (or clear with empty values) the link to the company's own goal tool. Only http(s) addresses."""
    import html

    url = html.unescape((url or "").strip()) or None  # a link copied from a web page may carry &amp;
    if url and not url.lower().startswith(("http://", "https://")):
        raise GoalError("The link must start with http:// or https://")
    if url and len(url) > 2000:
        raise GoalError("The link is too long (at most 2000 characters)")
    row = _prefs(db)
    row.goal_tool_url = url
    row.goal_tool_label = ((label or "").strip()[:100] or None) if url else None
    db.commit()
    return tool_link(db)
