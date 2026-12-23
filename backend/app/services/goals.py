"""
Yearly goals and their achievements
===================================

The data rules behind the Goals page, the REST API (``app/api/goals.py``) and the MCP tools (``app/api/mcp_goals.py``):

* A goal belongs to a year and has a status: ``active`` (matched against notes), ``achieved`` or ``dropped``.
* Achievements are ``confirmed`` (they count), ``suggested`` (a possible match waiting for the user) or ``dismissed``
  (kept so the same note is not suggested again). Lists show confirmed ones; suggestions are listed apart.
* Archive and restore for goals and achievements; delete removes for good (a goal takes its achievements along).
* Sensitive notes are never matched; an achievement from a sensitive note (added by hand) shows no note title.

Year-end export: :func:`export_markdown` writes every goal of a year with its confirmed achievements (the texts only,
without a pointer to the note they came from: the reader has no access to the notes).
An achievement lists its ``sources`` (every note and activity it rests on; entries merged in the year review have
several, see ``goal_review``), the ``people`` (colleagues) and the ``customers`` (customer contacts) on them.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.goal import Goal, GoalAchievement, GoalGroup
from app.models.note import Note

GOAL_STATUSES = ("active", "overachieved", "achieved", "not_achieved", "dropped")
STATUS_LABELS = {"active": "In progress", "overachieved": "Overachieved", "achieved": "Achieved", "not_achieved": "Not achieved", "dropped": "Dropped"}
DEFAULT_GROUPS = ("Business Outcomes", "Skills", "Behaviors")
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

def excerpt(text: Optional[str], limit: int = 280) -> Optional[str]:
    """The start of a note or activity as plain text (markdown marks and links removed), for the review."""
    import re

    plain = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text or "")
    # line breaks become a separator, so lines do not run into each other
    plain = " · ".join(line.strip() for line in plain.splitlines() if line.strip())
    plain = re.sub(r"(^|\s)[#>*_`|~-]+\s?", " ", plain)
    plain = re.sub(r"[*_`]+", "", plain)
    plain = " ".join(plain.split())
    if not plain:
        return None
    return plain if len(plain) <= limit else plain[:limit].rsplit(" ", 1)[0] + " …"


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
        "activity_id": row.action_item_id,
        "activity_title": None,
        "account_id": None,
        "account_name": None,
        "is_personal": False,
        # where it comes from, for the review: the people on the note or activity, its date and the start of its text
        "people": [],
        "customers": [],
        "sources": [],
        "source_date": None,
        "source_excerpt": None,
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
        out["people"] = [a.person.name for a in (note.assignments or []) if getattr(a, "person", None) is not None][:6]
        out["source_date"] = _iso(note.due_date or (note.created_at.date() if note.created_at else None))
        if not note.is_sensitive:
            out["source_excerpt"] = excerpt(note.content)
    if row.action_item_id:
        from app.models.action_item import ActionItem

        act = db.get(ActionItem, row.action_item_id)
        if act is not None:
            out["activity_title"] = act.title
            out["people"] = [a.person.name for a in (act.person_assignments or []) if getattr(a, "person", None) is not None][:6]
            done = act.completed_at.date() if act.completed_at else None
            out["source_date"] = _iso(done or act.due_date)
            out["source_excerpt"] = excerpt(act.description)
            if out["account_id"] is None:
                out["account_id"] = act.account_id
                account = act.account if hasattr(act, "account") else None
                out["account_name"] = account.name if account else None
                out["is_personal"] = bool(getattr(account, "is_personal", False))
    # every note and activity the entry rests on (merged entries have several), with the colleagues and customer
    # contacts on them; sensitive notes are left out
    from app.services import goal_review

    out["sources"] = goal_review.source_list(db, row)
    if out["sources"]:  # the author of the notes is not listed: the texts say "I" for that person
        who = goal_review.people_of(db, row)
        out["people"] = [p["name"] for p in who["people"]][:10]
        out["customers"] = [c["name"] for c in who["customers"]][:10]
    if goal is not None:
        out["goal_title"] = goal.title
        out["goal_year"] = goal.year
    return out


def _source(db: Session, row: GoalAchievement) -> Dict[str, Any]:
    """A small link to the note or activity an achievement came from (sensitive notes without their title)."""
    data = achievement_dict(db, row)
    kind = "note" if row.note_id else "activity"
    return {"kind": kind, "id": row.note_id or row.action_item_id, "achievement_id": row.id,
            "title": data.get("note_title") if kind == "note" else data.get("activity_title"),
            "account_id": data.get("account_id"), "is_personal": data.get("is_personal", False),
            "achieved_on": data.get("achieved_on")}


def goal_dict(db: Session, goal: Goal, *, with_achievements: bool = False, include_archived: bool = False) -> Dict[str, Any]:
    rows = [a for a in goal.achievements if a.state != "dismissed"]
    confirmed = [a for a in rows if a.state == "confirmed" and not a.is_archived]
    suggested = [a for a in rows if a.state == "suggested" and not a.is_archived]
    last = max((a.achieved_on or (a.created_at.date() if a.created_at else None) for a in confirmed), default=None, key=lambda d: d or date.min)
    note_ids = {a.note_id for a in confirmed if a.note_id}
    shown_notes = {i for (i,) in db.query(Note.id).filter(Note.id.in_(note_ids))} if note_ids else set()  # not the deleted ones
    linked = sorted((a for a in confirmed if a.note_id in shown_notes or a.action_item_id),
                    key=lambda a: (a.achieved_on or date.min, a.id), reverse=True)
    out: Dict[str, Any] = {
        "id": goal.id,
        "title": goal.title,
        "goal_text": goal.goal_text,
        "year": goal.year,
        "status": goal.status,
        "group_id": goal.group_id,
        "group": goal.group.name if goal.group is not None else None,
        "position": goal.position,
        "is_archived": bool(goal.is_archived),
        "archived_at": _iso(goal.archived_at),
        "achievement_count": len(confirmed),
        "suggestion_count": len(suggested),
        "last_achieved_on": _iso(last),
        # the notes and activities it counts from: count, and the newest three for small links on the goal card
        "source_count": len(linked),
        "sources": [_source(db, a) for a in linked[:3]],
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


# ---------------------------------------------------------------- groups (per year)

def _group_name(value) -> str:
    return " ".join(str(value or "").split())[:60]


def group_dict(db: Session, group: GoalGroup) -> Dict[str, Any]:
    count = db.query(Goal).filter(Goal.group_id == group.id, Goal.is_archived.is_(False)).count()
    return {"id": group.id, "year": group.year, "name": group.name, "position": group.position, "goal_count": count}


def list_groups(db: Session, year: int) -> List[GoalGroup]:
    return db.query(GoalGroup).filter(GoalGroup.year == year).order_by(GoalGroup.position, GoalGroup.id).all()


def get_group(db: Session, group_id: int) -> GoalGroup:
    group = db.get(GoalGroup, group_id)
    if group is None:
        raise GoalError(f"Group {group_id} not found", 404)
    return group


def create_group(db: Session, year: int, name: str, position: Optional[int] = None) -> GoalGroup:
    name = _group_name(name)
    if not name:
        raise GoalError("Give the group a name")
    if db.query(GoalGroup).filter(GoalGroup.year == year, GoalGroup.name == name).first():
        raise GoalError(f'There is already a group "{name}" in {year}')
    if position is None:
        position = db.query(GoalGroup).filter(GoalGroup.year == year).count()
    group = GoalGroup(year=int(year), name=name, position=int(position))
    db.add(group)
    db.commit()
    db.refresh(group)
    return group


def update_group(db: Session, group_id: int, changes: Dict[str, Any]) -> GoalGroup:
    group = get_group(db, group_id)
    if changes.get("name") is not None:
        name = _group_name(changes["name"])
        if not name:
            raise GoalError("The group name cannot be empty")
        clash = db.query(GoalGroup).filter(GoalGroup.year == group.year, GoalGroup.name == name, GoalGroup.id != group.id).first()
        if clash:
            raise GoalError(f'There is already a group "{name}" in {group.year}')
        group.name = name
    if changes.get("position") is not None:
        # move to the new place and renumber the year's groups 0..n-1
        rows = [g for g in list_groups(db, group.year) if g.id != group.id]
        rows.insert(max(0, min(int(changes["position"]), len(rows))), group)
        for i, g in enumerate(rows):
            g.position = i
    db.commit()
    db.refresh(group)
    return group


def delete_group(db: Session, group_id: int) -> Dict[str, Any]:
    """Delete a group; its goals stay and show without a group."""
    group = get_group(db, group_id)
    moved = db.query(Goal).filter(Goal.group_id == group.id).update({Goal.group_id: None}, synchronize_session=False)
    db.delete(group)
    db.commit()
    return {"deleted": True, "group_id": group_id, "goals_without_group": moved}


def add_default_groups(db: Session, year: int) -> List[GoalGroup]:
    """Business Outcomes, Skills and Behaviors for a year (the ones that exist already are kept)."""
    have = {g.name for g in list_groups(db, year)}
    for name in DEFAULT_GROUPS:
        if name not in have:
            create_group(db, year, name)
    return list_groups(db, year)


def _resolve_group(db: Session, year: int, group_id: Optional[int] = None, group_name: Optional[str] = None) -> Optional[int]:
    """The group id for a goal of ``year``: an id of that year, or a name (found or created in that year)."""
    if group_id:
        group = get_group(db, int(group_id))
        if group.year != year:
            raise GoalError(f'The group "{group.name}" belongs to {group.year}, the goal to {year}')
        return group.id
    name = _group_name(group_name)
    if not name:
        return None
    found = db.query(GoalGroup).filter(GoalGroup.year == year, GoalGroup.name == name).first()
    return found.id if found else create_group(db, year, name).id


def create_goal(db: Session, *, title: str, goal_text: Optional[str] = None, year: Optional[int] = None,
                status: str = "active", group_id: Optional[int] = None, group: Optional[str] = None) -> Goal:
    title = (title or "").strip()
    if not title:
        raise GoalError("title is required")
    _check_status(status)
    year = int(year or date.today().year)
    position = (db.query(Goal).filter(Goal.year == year).count())
    goal = Goal(title=title[:200], goal_text=(goal_text or "").strip() or None, year=year, status=status, position=position,
                group_id=_resolve_group(db, year, group_id, group))
    db.add(goal)
    db.commit()
    db.refresh(goal)
    return goal


def copy_goals(db: Session, from_year: int, to_year: int, goal_ids: Optional[List[int]] = None) -> Dict[str, Any]:
    """Copy the goals of ``from_year`` into ``to_year``: title, text and group (by name, created if missing), in the
    same order, with the status "in progress" and without achievements. Archived and dropped goals are left out unless
    named in ``goal_ids``. A goal with the same title and text that is already in ``to_year`` is skipped, so copying
    twice adds nothing."""
    from_year, to_year = int(from_year), int(to_year)
    if from_year == to_year:
        raise GoalError("Pick two different years.")
    q = db.query(Goal).filter(Goal.year == from_year)
    if goal_ids:
        q = q.filter(Goal.id.in_([int(i) for i in goal_ids]))
    else:
        q = q.filter(Goal.is_archived.is_(False), Goal.status != "dropped")
    sources = sorted(q.all(), key=lambda g: (g.group is None, g.group.position if g.group is not None else 0, g.position, g.id))
    if not sources:
        raise GoalError(f"There are no goals to copy from {from_year}.", 404)
    have = {(g.title, g.goal_text or "") for g in db.query(Goal).filter(Goal.year == to_year).all()}
    created: List[Goal] = []
    skipped = 0
    for source in sources:
        if (source.title, source.goal_text or "") in have:
            skipped += 1
            continue
        created.append(create_goal(db, title=source.title, goal_text=source.goal_text, year=to_year,
                                   group=source.group.name if source.group is not None else None))
        have.add((source.title, source.goal_text or ""))
    return {"from_year": from_year, "to_year": to_year, "created": [goal_dict(db, g) for g in created], "skipped": skipped}


def update_goal(db: Session, goal_id: int, changes: Dict[str, Any]) -> Goal:
    goal = get_goal(db, goal_id)
    if "title" in changes:
        title = (changes["title"] or "").strip()
        if not title:
            raise GoalError("title cannot be empty")
        goal.title = title[:200]
    if "goal_text" in changes:
        goal.goal_text = (changes["goal_text"] or "").strip() or None
    if "year" in changes and changes["year"] is not None and int(changes["year"]) != goal.year:
        old_group = goal.group.name if goal.group is not None else None
        goal.year = int(changes["year"])
        if "group_id" not in changes and "group" not in changes:  # keep the group by name in the new year
            goal.group_id = _resolve_group(db, goal.year, None, old_group)
    if "status" in changes and changes["status"] is not None:
        _check_status(changes["status"])
        goal.status = changes["status"]
    if "position" in changes and changes["position"] is not None:
        goal.position = int(changes["position"])
    if "group_id" in changes:
        goal.group_id = _resolve_group(db, goal.year, changes["group_id"] or None, None)
    elif "group" in changes:
        goal.group_id = _resolve_group(db, goal.year, None, changes["group"])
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
                       achieved_on=None, note_id: Optional[int] = None, action_item_id: Optional[int] = None,
                       source: str = "manual") -> GoalAchievement:
    """Add an achievement; ``note_id`` or ``action_item_id`` links the note or activity it came from (one row per goal and source)."""
    get_goal(db, goal_id)
    title = (title or "").strip()
    note = db.get(Note, note_id) if note_id else None
    if note_id and note is None:
        raise GoalError(f"Note {note_id} not found", 404)
    activity = None
    if action_item_id:
        from app.models.action_item import ActionItem

        activity = db.get(ActionItem, action_item_id)
        if activity is None:
            raise GoalError(f"Activity {action_item_id} not found", 404)
    if not title and note is not None:
        title = "Sensitive note" if note.is_sensitive else note.title
    if not title and activity is not None:
        title = activity.title
    if not title:
        raise GoalError("title is required")
    if note is not None or activity is not None:
        link = GoalAchievement.note_id == note.id if note is not None else GoalAchievement.action_item_id == activity.id
        existing = db.query(GoalAchievement).filter(GoalAchievement.goal_id == goal_id, link).first()
        if existing is not None:  # one row per goal and note: adding it again confirms it
            existing.state = "confirmed"
            existing.is_archived = False
            existing.archived_at = None
            db.commit()
            db.refresh(existing)
            return existing
    activity_day = None
    if activity is not None:
        activity_day = (activity.completed_at.date() if activity.completed_at else None) or activity.due_date
    on = (_parse_date(achieved_on) or (note.due_date if note is not None and note.due_date else None) or activity_day
          or date.today())
    row = GoalAchievement(goal_id=goal_id, title=title[:500], description=(description or "").strip() or None,
                          achieved_on=on, note_id=note.id if note is not None else None,
                          action_item_id=activity.id if activity is not None else None, state="confirmed",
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
    if (row.note_id or row.action_item_id) and row.source == "auto":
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


def for_activity(db: Session, activity_id: int) -> List[Dict[str, Any]]:
    """Confirmed and suggested achievements found in an activity, with their goal."""
    rows = (db.query(GoalAchievement, Goal).join(Goal, Goal.id == GoalAchievement.goal_id)
            .filter(GoalAchievement.action_item_id == activity_id, GoalAchievement.state.in_(("confirmed", "suggested")),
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
    goals.sort(key=lambda g: (g.group is None, g.group.position if g.group is not None else 0, g.group_id or 0, g.position, g.id))
    grouped = any(g.group_id for g in goals)
    lines = [f"# Goals {year}", ""]
    if not goals:
        lines.append("No goals for this year yet.")
    current = object()
    for goal in goals:
        if goal.group_id != current:
            current = goal.group_id
            if grouped:
                lines += [f"## {goal.group.name if goal.group is not None else 'Other goals'}", ""]
        data = goal_dict(db, goal, with_achievements=True, include_archived=include_archived)
        status = "" if goal.status == "active" else f" ({STATUS_LABELS.get(goal.status, goal.status).lower()})"
        heading = "###" if grouped else "##"
        lines.append(f"{heading} {goal.title}{status}")
        if goal.goal_text:
            lines += ["", goal.goal_text]
        lines += ["", f"{data['achievement_count']} achievement{'s' if data['achievement_count'] != 1 else ''}", ""]
        for a in data["achievements"]:
            day = date.fromisoformat(a["achieved_on"]).strftime("%d.%m.%Y") if a["achieved_on"] else ""
            # no pointer to the note: the reader of the review has no access to the notes
            lines.append(f"- {day} {a['title']}".replace("-  ", "- "))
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
    """The saved link, read only: a missing preferences row is not created here. Creating it on a read took SQLite's
    write lock for the rest of the request and was rolled back at its end, so it happened again on every read."""
    from app.models.user_preference import UserPreference

    row = db.query(UserPreference).filter(UserPreference.id == 1).first()
    if row is None:
        return {"tool_url": None, "tool_label": None}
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


# ---------------------------------------------------------------- the model for goals

def model_route() -> Dict[str, Optional[str]]:
    """The provider and model that check notes against goals and write the achievement text (AI feature goal_match)."""
    from app.services import agent_providers

    route = agent_providers.get_feature_models().get("goal_match") or {}
    return {"provider_id": route.get("provider_id"), "model": route.get("model")}


def set_model_route(provider_id: Optional[str], model: Optional[str]) -> Dict[str, Optional[str]]:
    """Choose the provider and model for goal matching and writing (empty = the default model). Unknown provider: error."""
    from app.services import agent_providers

    provider_id = (provider_id or "").strip() or None
    model = (model or "").strip() or None
    known = {p["id"] for p in agent_providers.list_providers()} | {agent_providers.OLLAMA_ID, agent_providers.LOCAL_ID}
    if provider_id and provider_id not in known:
        raise GoalError(f"Unknown AI provider: {provider_id}")
    if provider_id == agent_providers.LOCAL_ID:
        provider_id = agent_providers.OLLAMA_ID
    routes = dict(agent_providers.get_feature_models())
    if provider_id or model:
        routes["goal_match"] = {"provider_id": provider_id, "model": model}
    else:
        routes.pop("goal_match", None)
    agent_providers.set_feature_models(routes)
    return model_route()
