"""
MCP tools for yearly goals and their achievements (feature flag ``goals``)
==========================================================================

* ``bublex_list_goals``            goals of a year (or all), with counts; ``include_archived``
* ``bublex_get_goal``              one goal with its achievements and open suggestions
* ``bublex_create_goal``           create; returns the existing goal of the same title and year (``allow_duplicate``)
* ``bublex_update_goal``           title, goal_text, year, status, position, is_archived (archive / restore)
* ``bublex_delete_goal``           delete with its achievements
* ``bublex_list_goal_suggestions`` possible matches from notes waiting for a decision
* ``bublex_create_goal_achievement``  add an achievement by hand (optionally from a note)
* ``bublex_update_goal_achievement``  title, description, achieved_on, goal_id, state (confirmed / suggested /
                                      dismissed: accept or dismiss a suggestion), is_archived (archive / restore)
* ``bublex_delete_goal_achievement``
* ``bublex_get_note_goals``        the goals a note counts for
* ``bublex_check_note_goals``      check a note against this year's goals now
* ``bublex_export_goals``          Markdown of a year with every goal and achievement

Sensitive notes are never matched and their titles never shown.
"""
from typing import Any, Callable, Dict, List

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.features import is_enabled
from app.models.goal import Goal
from app.services import goal_matching
from app.services import goals as svc

ENDPOINT_TOOLS: Dict[str, str] = {
    "GET /goals": "bublex_list_goals",
    "POST /goals": "bublex_create_goal",
    "GET /goals/suggestions": "bublex_list_goal_suggestions",
    "GET /goals/export": "bublex_export_goals",
    "GET /goals/settings": "bublex_list_goals",
    "GET /goal-groups": "bublex_list_goal_groups",
    "POST /goal-groups": "bublex_create_goal_group",
    "POST /goal-groups/defaults": "bublex_list_goal_groups",
    "PUT /goal-groups/{group_id}": "bublex_update_goal_group",
    "DELETE /goal-groups/{group_id}": "bublex_delete_goal_group",
    "PUT /goals/settings": "bublex_update_goal_settings",
    "GET /goals/{goal_id}": "bublex_get_goal",
    "PUT /goals/{goal_id}": "bublex_update_goal",
    "DELETE /goals/{goal_id}": "bublex_delete_goal",
    "POST /goals/{goal_id}/archive": "bublex_update_goal",
    "POST /goals/{goal_id}/restore": "bublex_update_goal",
    "POST /goals/{goal_id}/achievements": "bublex_create_goal_achievement",
    "PUT /goal-achievements/{achievement_id}": "bublex_update_goal_achievement",
    "DELETE /goal-achievements/{achievement_id}": "bublex_delete_goal_achievement",
    "POST /goal-achievements/{achievement_id}/accept": "bublex_update_goal_achievement",
    "POST /goal-achievements/{achievement_id}/dismiss": "bublex_update_goal_achievement",
    "POST /goal-achievements/{achievement_id}/archive": "bublex_update_goal_achievement",
    "POST /goal-achievements/{achievement_id}/restore": "bublex_update_goal_achievement",
    "GET /notes/{note_id}/goals": "bublex_get_note_goals",
    "POST /notes/{note_id}/goals/check": "bublex_check_note_goals",
}


def _schema(properties: Dict[str, Any], required: List[str] = None) -> Dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


def _guard(db: Session) -> None:
    if not is_enabled(db, "goals"):
        raise ValueError("Goals are switched off (Settings → Admin → Features → Goals).")


def _wrap(fn: Callable[[Session, Dict[str, Any]], Dict[str, Any]]):
    def run(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
        _guard(db)
        try:
            return fn(db, args)
        except svc.GoalError as exc:
            raise ValueError(str(exc)) from exc
        except HTTPException as exc:
            raise ValueError(exc.detail) from exc

    run.__name__ = fn.__name__
    return run


def _list(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    goals = svc.list_goals(db, year=args.get("year"), include_archived=bool(args.get("include_archived")), status=args.get("status"))
    return {"goals": [svc.goal_dict(db, g) for g in goals], "years": svc.years(db), **svc.tool_link(db)}


def _get(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    goal = svc.get_goal(db, int(args["goal_id"]))
    return svc.goal_dict(db, goal, with_achievements=True, include_archived=bool(args.get("include_archived")))


def _create(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    title = (args.get("title") or "").strip()
    year = int(args.get("year") or __import__("datetime").date.today().year)
    if not args.get("allow_duplicate"):
        existing = db.query(Goal).filter(Goal.year == year, Goal.title.ilike(title)).first() if title else None
        if existing is not None:
            return {"created": False, "goal": svc.goal_dict(db, existing), "note": "A goal with this title already exists for the year; pass allow_duplicate to add another."}
    goal = svc.create_goal(db, title=title, goal_text=args.get("goal_text"), year=year, status=args.get("status") or "active",
                           group_id=args.get("group_id"), group=args.get("group"))
    return {"created": True, "goal": svc.goal_dict(db, goal)}


def _update(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    changes = {k: args[k] for k in ("title", "goal_text", "year", "status", "group_id", "group", "position", "is_archived") if k in args}
    goal = svc.update_goal(db, int(args["goal_id"]), changes)
    return {"goal": svc.goal_dict(db, goal)}


def _delete(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return svc.delete_goal(db, int(args["goal_id"]))


def _suggestions(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return {"suggestions": svc.suggestions(db, args.get("year"))}


def _create_achievement(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    row = svc.create_achievement(db, int(args["goal_id"]), title=args.get("title") or "", description=args.get("description"),
                                 achieved_on=args.get("achieved_on"), note_id=args.get("note_id"), source="mcp")
    return {"achievement": svc.achievement_dict(db, row)}


def _update_achievement(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    changes = {k: args[k] for k in ("title", "description", "achieved_on", "goal_id", "state", "is_archived") if k in args}
    row = svc.update_achievement(db, int(args["achievement_id"]), changes)
    return {"achievement": svc.achievement_dict(db, row)}


def _delete_achievement(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return svc.delete_achievement(db, int(args["achievement_id"]))


def _note_goals(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    note_id = int(args["note_id"])
    return {"note_id": note_id, "checking": goal_matching.is_checking(note_id), "achievements": svc.for_note(db, note_id)}


def _check(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    note_id = int(args["note_id"])
    added = goal_matching.check_note(db, note_id)
    return {"note_id": note_id, "added": added, "achievements": svc.for_note(db, note_id)}


def _groups(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    year = int(args.get("year") or __import__("datetime").date.today().year)
    if args.get("add_defaults"):
        svc.add_default_groups(db, year)
    return {"year": year, "groups": [svc.group_dict(db, g) for g in svc.list_groups(db, year)]}


def _create_group(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    year = int(args.get("year") or __import__("datetime").date.today().year)
    name = svc._group_name(args.get("name"))
    existing = next((g for g in svc.list_groups(db, year) if g.name == name), None)
    if existing is not None:
        return {"created": False, "group": svc.group_dict(db, existing)}
    return {"created": True, "group": svc.group_dict(db, svc.create_group(db, year, name, args.get("position")))}


def _update_group(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    changes = {k: args[k] for k in ("name", "position") if k in args}
    return {"group": svc.group_dict(db, svc.update_group(db, int(args["group_id"]), changes))}


def _delete_group(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return svc.delete_group(db, int(args["group_id"]))


def _settings(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return svc.set_tool_link(db, args.get("tool_url"), args.get("tool_label"))


def _export(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    year = int(args["year"])
    return {"year": year, "markdown": svc.export_markdown(db, year, include_archived=bool(args.get("include_archived")))}


_YEAR = {"type": "integer", "minimum": 2000, "maximum": 2100, "description": "e.g. 2026"}
_STATUS = {"type": "string", "enum": list(svc.GOAL_STATUSES), "description": "active = in progress, matched against notes"}
_GROUP_ID = {"type": "integer", "minimum": 1, "description": "A group of the goal's year (bublex_list_goal_groups)"}
_GROUP = {"type": "string", "description": "Group name of the goal's year, created if missing (e.g. Skills)"}

GOAL_TOOLS: List[Dict[str, Any]] = [
    {"name": "bublex_list_goals", "description": "Yearly goals (one year or all) with achievement and suggestion counts.",
     "inputSchema": _schema({"year": _YEAR, "status": _STATUS, "include_archived": {"type": "boolean", "default": False}})},
    {"name": "bublex_get_goal", "description": "One goal with its achievements (newest first, with source note) and open suggestions.",
     "inputSchema": _schema({"goal_id": {"type": "integer", "minimum": 1}, "include_archived": {"type": "boolean", "default": False}}, ["goal_id"])},
    {"name": "bublex_create_goal", "description": "Create a yearly goal (goal_text = what counts as done). Returns the existing goal of the same title and year unless allow_duplicate.",
     "inputSchema": _schema({"title": {"type": "string", "minLength": 1}, "goal_text": {"type": "string"}, "year": _YEAR, "status": _STATUS, "group_id": _GROUP_ID, "group": _GROUP,
                             "allow_duplicate": {"type": "boolean", "default": False}}, ["title"])},
    {"name": "bublex_update_goal", "description": "Edit a goal; is_archived true archives, false restores.",
     "inputSchema": _schema({"goal_id": {"type": "integer", "minimum": 1}, "title": {"type": "string"}, "goal_text": {"type": "string"}, "year": _YEAR,
                             "status": _STATUS, "group_id": _GROUP_ID, "group": _GROUP, "position": {"type": "integer"}, "is_archived": {"type": "boolean"}}, ["goal_id"])},
    {"name": "bublex_delete_goal", "description": "Delete a goal and its achievements. Prefer archiving.",
     "inputSchema": _schema({"goal_id": {"type": "integer", "minimum": 1}}, ["goal_id"])},
    {"name": "bublex_list_goal_suggestions", "description": "Notes that might count for a goal (accept/dismiss via bublex_update_goal_achievement state).",
     "inputSchema": _schema({"year": _YEAR})},
    {"name": "bublex_create_goal_achievement", "description": "Add an achievement to a goal; note_id links its note (title and date default from it).",
     "inputSchema": _schema({"goal_id": {"type": "integer", "minimum": 1}, "title": {"type": "string"}, "description": {"type": "string"},
                             "achieved_on": {"type": "string", "description": "YYYY-MM-DD"}, "note_id": {"type": "integer", "minimum": 1}}, ["goal_id"])},
    {"name": "bublex_update_goal_achievement", "description": "Edit an achievement; goal_id moves it, state confirmed/dismissed accepts or drops a suggestion, is_archived archives/restores.",
     "inputSchema": _schema({"achievement_id": {"type": "integer", "minimum": 1}, "title": {"type": "string"}, "description": {"type": "string"},
                             "achieved_on": {"type": "string"}, "goal_id": {"type": "integer", "minimum": 1},
                             "state": {"type": "string", "enum": list(svc.STATES)}, "is_archived": {"type": "boolean"}}, ["achievement_id"])},
    {"name": "bublex_delete_goal_achievement", "description": "Delete an achievement (one found from a note stays dismissed so it is not found again).",
     "inputSchema": _schema({"achievement_id": {"type": "integer", "minimum": 1}}, ["achievement_id"])},
    {"name": "bublex_get_note_goals", "description": "Goals a note counts or might count for; checking=true while the check runs.",
     "inputSchema": _schema({"note_id": {"type": "integer", "minimum": 1}}, ["note_id"])},
    {"name": "bublex_check_note_goals", "description": "Check a note against its year's active goals now (local AI); clear matches added, unclear ones suggested.",
     "inputSchema": _schema({"note_id": {"type": "integer", "minimum": 1}}, ["note_id"])},
    {"name": "bublex_list_goal_groups", "description": "Goal groups of a year (Business Outcomes, Skills, ...) with goal counts; add_defaults adds the usual three.",
     "inputSchema": _schema({"year": _YEAR, "add_defaults": {"type": "boolean", "default": False}})},
    {"name": "bublex_create_goal_group", "description": "Add a goal group to a year; returns the existing one of the same name.",
     "inputSchema": _schema({"year": _YEAR, "name": {"type": "string", "minLength": 1}, "position": {"type": "integer"}}, ["name"])},
    {"name": "bublex_update_goal_group", "description": "Rename a goal group or move it (position).",
     "inputSchema": _schema({"group_id": {"type": "integer", "minimum": 1}, "name": {"type": "string"}, "position": {"type": "integer"}}, ["group_id"])},
    {"name": "bublex_delete_goal_group", "description": "Delete a goal group; its goals stay without a group.",
     "inputSchema": _schema({"group_id": {"type": "integer", "minimum": 1}}, ["group_id"])},
    {"name": "bublex_update_goal_settings", "description": "Set or clear (empty) the link to the company goal tool shown on the Goals page.",
     "inputSchema": _schema({"tool_url": {"type": "string"}, "tool_label": {"type": "string"}})},
    {"name": "bublex_export_goals", "description": "Markdown of a year: every goal with its achievements.",
     "inputSchema": _schema({"year": _YEAR, "include_archived": {"type": "boolean", "default": False}}, ["year"])},
]

GOAL_HANDLERS: Dict[str, Callable[[Session, Dict[str, Any]], Dict[str, Any]]] = {
    "bublex_list_goals": _wrap(_list),
    "bublex_get_goal": _wrap(_get),
    "bublex_create_goal": _wrap(_create),
    "bublex_update_goal": _wrap(_update),
    "bublex_delete_goal": _wrap(_delete),
    "bublex_list_goal_suggestions": _wrap(_suggestions),
    "bublex_create_goal_achievement": _wrap(_create_achievement),
    "bublex_update_goal_achievement": _wrap(_update_achievement),
    "bublex_delete_goal_achievement": _wrap(_delete_achievement),
    "bublex_get_note_goals": _wrap(_note_goals),
    "bublex_check_note_goals": _wrap(_check),
    "bublex_list_goal_groups": _wrap(_groups),
    "bublex_create_goal_group": _wrap(_create_group),
    "bublex_update_goal_group": _wrap(_update_group),
    "bublex_delete_goal_group": _wrap(_delete_group),
    "bublex_update_goal_settings": _wrap(_settings),
    "bublex_export_goals": _wrap(_export),
}
