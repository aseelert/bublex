"""
MCP tools for yearly goals and their achievements (feature flag ``goals``)
==========================================================================

* ``bublex_list_goals``            goals of a year (or all), with counts; ``include_archived``
* ``bublex_get_goal``              one goal with its achievements and open suggestions
* ``bublex_create_goal``           create; returns the existing goal of the same title and year (``allow_duplicate``)
* ``bublex_update_goal``           title, goal_text, year, status, position, is_archived (archive / restore)
* ``bublex_delete_goal``           delete with its achievements
* ``bublex_copy_goals``            copy the goals of one year into another (title, text, group; no achievements)
* ``bublex_list_goal_suggestions`` possible matches from notes waiting for a decision
* ``bublex_create_goal_achievement``  add an achievement by hand (optionally from a note or an activity)
* ``bublex_update_goal_achievement``  title, description, achieved_on, goal_id, state (confirmed / suggested /
                                      dismissed: accept or dismiss a suggestion), is_archived (archive / restore)
* ``bublex_delete_goal_achievement``
* ``bublex_get_note_goals``        the goals a note counts for
* ``bublex_check_note_goals``      check a note against this year's goals now
* ``bublex_export_goals``          Markdown of a year with every goal and achievement
* ``bublex_get_goal_review``       the year review: the newest run (summary, proposals, questions with three answers
                                   each, suggested status per goal); ``bublex_start_goal_review`` starts an analysis
                                   run, ``bublex_delete_goal_review`` removes one
* ``bublex_goal_review_proposal``  apply, dismiss or revert a proposal (merge entries, add a suggestion, clean texts)
* ``bublex_goal_review_answer``    answer a question (option 0..2, 0 = recommended, and/or own text), skip or revert it
* ``bublex_goal_review_status``    set a goal's status from the review, or judge the status again after the answers

Sensitive notes are never matched and their titles never shown.
"""
from typing import Any, Callable, Dict, List

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.features import is_enabled
from app.models.goal import Goal
from app.services import goal_matching, goal_review
from app.services import goals as svc

ENDPOINT_TOOLS: Dict[str, str] = {
    "GET /goals": "bublex_list_goals",
    "POST /goals": "bublex_create_goal",
    "POST /goals/copy": "bublex_copy_goals",
    "GET /goals/suggestions": "bublex_list_goal_suggestions",
    "GET /goals/export": "bublex_export_goals",
    "GET /goals/settings": "bublex_list_goals",
    "PUT /goals/settings": "bublex_update_goal_settings",
    "POST /goals/{goal_id}/draft": "bublex_draft_goal_achievement",
    "POST /goal-achievements/{achievement_id}/draft": "bublex_draft_goal_achievement",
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
    "GET /action-items/{activity_id}/goals": "bublex_get_note_goals",
    "POST /action-items/{activity_id}/goals/check": "bublex_check_note_goals",
    "POST /goal-scan": "bublex_scan_goals",
    "GET /goal-scan": "bublex_scan_goals",
    "POST /goal-scan/stop": "bublex_scan_goals",
    "POST /notes/{note_id}/goals/check": "bublex_check_note_goals",
    "GET /goal-reviews": "bublex_get_goal_review",
    "POST /goal-reviews": "bublex_start_goal_review",
    "GET /goal-reviews/{review_id}": "bublex_get_goal_review",
    "DELETE /goal-reviews/{review_id}": "bublex_delete_goal_review",
    "POST /goal-reviews/{review_id}/stop": "bublex_start_goal_review",
    "POST /goal-reviews/{review_id}/proposals/{proposal_id}/apply": "bublex_goal_review_proposal",
    "POST /goal-reviews/{review_id}/proposals/{proposal_id}/dismiss": "bublex_goal_review_proposal",
    "POST /goal-reviews/{review_id}/proposals/{proposal_id}/revert": "bublex_goal_review_proposal",
    "POST /goal-reviews/{review_id}/questions/{question_id}/answer": "bublex_goal_review_answer",
    "POST /goal-reviews/{review_id}/questions/{question_id}/skip": "bublex_goal_review_answer",
    "POST /goal-reviews/{review_id}/questions/{question_id}/revert": "bublex_goal_review_answer",
    "POST /goal-reviews/{review_id}/statuses/{goal_id}": "bublex_goal_review_status",
    "POST /goal-reviews/{review_id}/statuses/{goal_id}/revert": "bublex_goal_review_status",
    "POST /goal-reviews/{review_id}/rejudge": "bublex_goal_review_status",
}


# The owner's decision (11.12.2026): groups are managed on the Goals page only. A goal can still name its group
# (``group`` / ``group_id`` in bublex_create_goal / bublex_update_goal; a missing name is created in the goal's year).
ENDPOINTS_NOT_IN_MCP: Dict[str, str] = {
    "GET /goal-groups": "groups are managed on the Goals page; goals carry their group name",
    "POST /goal-groups": "groups are managed on the Goals page; bublex_create_goal with group creates a missing one",
    "POST /goal-groups/defaults": "groups are managed on the Goals page",
    "PUT /goal-groups/{group_id}": "groups are managed on the Goals page",
    "DELETE /goal-groups/{group_id}": "groups are managed on the Goals page",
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
    return {"goals": [svc.goal_dict(db, g) for g in goals], "years": svc.years(db), **svc.tool_link(db), "model": svc.model_route()}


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


def _copy(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    year = int(args.get("to_year") or __import__("datetime").date.today().year)
    return svc.copy_goals(db, int(args.get("from_year") or year - 1), year, args.get("goal_ids"))


def _suggestions(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return {"suggestions": svc.suggestions(db, args.get("year"))}


def _check_length(title: Any, description: Any) -> None:
    """An achievement holds at most 1000 characters (title and text, as copied into the goal tool)."""
    size = len(str(title or "").strip()) + (1 + len(str(description).strip()) if description and str(description).strip() else 0)
    if size > goal_matching.LIMIT:
        raise ValueError(f"An achievement holds at most {goal_matching.LIMIT} characters (title + description); this one has {size}. "
                         "Shorten it, or split it into several achievements.")


def _create_achievement(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    _check_length(args.get("title"), args.get("description"))
    row = svc.create_achievement(db, int(args["goal_id"]), title=args.get("title") or "", description=args.get("description"),
                                 achieved_on=args.get("achieved_on"), note_id=args.get("note_id"),
                                 action_item_id=args.get("activity_id"), source="mcp")
    return {"achievement": svc.achievement_dict(db, row)}


def _update_achievement(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    changes = {k: args[k] for k in ("title", "description", "achieved_on", "goal_id", "state", "is_archived") if k in args}
    if "title" in changes or "description" in changes:  # a longer text is refused; other changes of a long entry still work
        current = svc.get_achievement(db, int(args["achievement_id"]))
        _check_length(changes.get("title", current.title), changes.get("description", current.description))
    row = svc.update_achievement(db, int(args["achievement_id"]), changes)
    return {"achievement": svc.achievement_dict(db, row)}


def _delete_achievement(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return svc.delete_achievement(db, int(args["achievement_id"]))


def _which(args: Dict[str, Any]):
    if args.get("activity_id"):
        return "activity", int(args["activity_id"])
    if args.get("note_id"):
        return "note", int(args["note_id"])
    raise ValueError("Pass note_id or activity_id.")


def _note_goals(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    kind, item_id = _which(args)
    rows = svc.for_note(db, item_id) if kind == "note" else svc.for_activity(db, item_id)
    return {f"{kind}_id": item_id, "checking": goal_matching.is_checking(item_id, kind), "achievements": rows}


def _check(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    kind, item_id = _which(args)
    added = goal_matching.check_item(db, kind, item_id)
    rows = svc.for_note(db, item_id) if kind == "note" else svc.for_activity(db, item_id)
    return {f"{kind}_id": item_id, "added": added, "achievements": rows}


def _scan(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    if args.get("stop"):
        goal_matching.stop_scan()
        return goal_matching.scan_status()
    if args.get("start"):
        if not is_enabled(db, "goal_matching"):
            raise ValueError("Goals from notes is switched off.")
        return goal_matching.start_scan(int(args.get("year") or __import__("datetime").date.today().year))
    return goal_matching.scan_status()


def _settings(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    if "tool_url" in args or "tool_label" in args:
        svc.set_tool_link(db, args.get("tool_url"), args.get("tool_label"))
    if "model" in args or "provider_id" in args:
        svc.set_model_route(args.get("provider_id"), args.get("model"))
    return {**svc.tool_link(db), "model": svc.model_route()}


def _draft(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    if args.get("activity_id"):
        kind, item_id = "activity", int(args["activity_id"])
    elif args.get("note_id"):
        kind, item_id = "note", int(args["note_id"])
    else:
        raise ValueError("Pass note_id or activity_id.")
    try:
        return goal_matching.draft(db, int(args["goal_id"]), kind, item_id)
    except goal_matching.DraftError as exc:
        raise ValueError(str(exc))


def _export(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    year = int(args["year"])
    return {"year": year, "markdown": svc.export_markdown(db, year, include_archived=bool(args.get("include_archived")))}


def _review_guard(db: Session) -> None:
    if not is_enabled(db, "goal_review"):
        raise ValueError("The year review is switched off (Settings → Admin → Features → Goals: year review).")


def _review_id(db: Session, args: Dict[str, Any]) -> int:
    if args.get("review_id"):
        return int(args["review_id"])
    run = goal_review.latest_run(db, int(args.get("year") or __import__("datetime").date.today().year))
    if run is None:
        raise ValueError("There is no review for this year yet; start one with bublex_goal_review (start=true).")
    return run.id


def _review(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    _review_guard(db)
    year = int(args.get("year") or __import__("datetime").date.today().year)
    if args.get("review_id"):
        return {"review": goal_review.run_dict(db, goal_review.get_run(db, int(args["review_id"])))}
    latest = goal_review.latest_run(db, year)
    return {"review": goal_review.run_dict(db, latest) if latest is not None else None,
            "reviews": [goal_review.run_dict(db, r, full=False) for r in goal_review.list_runs(db, year)]}


def _review_start(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    _review_guard(db)
    if args.get("stop"):
        run = goal_review.stop(db)
        return {"stopped": run is not None, "review": goal_review.run_dict(db, run, full=False) if run is not None else None}
    year = int(args.get("year") or __import__("datetime").date.today().year)
    return {"review": goal_review.run_dict(db, goal_review.start(db, year, scan=bool(args.get("scan")), account_ids=args.get("account_ids"),
                                                                    include_private=args.get("include_private", True),
                                                                    mode=args.get("mode") or "full", strictness=args.get("strictness") or "medium"), full=False)}


def _review_delete(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    _review_guard(db)
    return goal_review.delete_run(db, int(args["review_id"]))


def _review_proposal(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    _review_guard(db)
    run_id, pid, action = _review_id(db, args), str(args["proposal_id"]), args.get("action") or "apply"
    if action == "apply":
        return {"review": goal_review.apply_proposal(db, run_id, pid, title=args.get("title"), description=args.get("description"))}
    if action == "dismiss":
        return {"review": goal_review.dismiss_proposal(db, run_id, pid)}
    return {"review": goal_review.revert_proposal(db, run_id, pid)}


def _review_answer(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    _review_guard(db)
    run_id, qid, action = _review_id(db, args), str(args["question_id"]), args.get("action") or "answer"
    if action == "skip":
        return {"review": goal_review.skip_question(db, run_id, qid)}
    if action == "revert":
        return {"review": goal_review.revert_question(db, run_id, qid)}
    return {"review": goal_review.answer_question(db, run_id, qid, option=args.get("option"), text=args.get("text"))}


def _review_status(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    _review_guard(db)
    run_id = _review_id(db, args)
    if args.get("revert"):
        return {"review": goal_review.revert_status(db, run_id, int(args["goal_id"]))}
    if args.get("status"):
        return {"review": goal_review.set_status(db, run_id, int(args["goal_id"]), args["status"])}
    return {"review": goal_review.rejudge(db, run_id, int(args["goal_id"]) if args.get("goal_id") else None)}


_YEAR = {"type": "integer", "minimum": 2000, "maximum": 2100, "description": "e.g. 2026"}
_STATUS = {"type": "string", "enum": list(svc.GOAL_STATUSES), "description": "active = in progress, matched against notes"}
_GROUP_ID = {"type": "integer", "minimum": 1, "description": "A group of the goal's year (see group_id in bublex_list_goals)"}
_GROUP = {"type": "string", "description": "Group name of the goal's year, created if missing (e.g. Skills)"}
_REVIEW_ID = {"type": "integer", "minimum": 1, "description": "Default: newest run of year"}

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
    {"name": "bublex_copy_goals", "description": "Copy goals of from_year (default: the year before) into to_year (default: this year): title, text, group; no achievements. goal_ids picks some; known ones are skipped.",
     "inputSchema": _schema({"from_year": _YEAR, "to_year": _YEAR, "goal_ids": {"type": "array", "items": {"type": "integer"}}})},
    {"name": "bublex_list_goal_suggestions", "description": "Notes that might count for a goal (accept/dismiss via bublex_update_goal_achievement state).",
     "inputSchema": _schema({"year": _YEAR})},
    {"name": "bublex_create_goal_achievement", "description": "Add an achievement to a goal (title + description at most 1000 characters); note_id or activity_id links its source.",
     "inputSchema": _schema({"goal_id": {"type": "integer", "minimum": 1}, "title": {"type": "string"}, "description": {"type": "string"},
                             "achieved_on": {"type": "string", "description": "YYYY-MM-DD"}, "note_id": {"type": "integer", "minimum": 1},
                             "activity_id": {"type": "integer", "minimum": 1}}, ["goal_id"])},
    {"name": "bublex_update_goal_achievement", "description": "Edit an achievement (title + description at most 1000 characters); goal_id moves it, state confirmed/dismissed accepts or drops a suggestion, is_archived archives/restores.",
     "inputSchema": _schema({"achievement_id": {"type": "integer", "minimum": 1}, "title": {"type": "string"}, "description": {"type": "string"},
                             "achieved_on": {"type": "string"}, "goal_id": {"type": "integer", "minimum": 1},
                             "state": {"type": "string", "enum": list(svc.STATES)}, "is_archived": {"type": "boolean"}}, ["achievement_id"])},
    {"name": "bublex_delete_goal_achievement", "description": "Delete an achievement (one found from a note stays dismissed so it is not found again).",
     "inputSchema": _schema({"achievement_id": {"type": "integer", "minimum": 1}}, ["achievement_id"])},
    {"name": "bublex_get_note_goals", "description": "Goals a note or completed activity counts or might count for; checking=true while the check runs.",
     "inputSchema": _schema({"note_id": {"type": "integer", "minimum": 1}, "activity_id": {"type": "integer", "minimum": 1}})},
    {"name": "bublex_check_note_goals", "description": "Check a note or completed activity against its year's active goals now (local AI); clear matches added, unclear ones suggested.",
     "inputSchema": _schema({"note_id": {"type": "integer", "minimum": 1}, "activity_id": {"type": "integer", "minimum": 1}})},
    {"name": "bublex_scan_goals", "description": "Year check: start=true checks every note (archived too) and completed activity of year in the background; without start, the progress.",
     "inputSchema": _schema({"year": _YEAR, "start": {"type": "boolean", "default": False}, "stop": {"type": "boolean"}})},
    {"name": "bublex_update_goal_settings", "description": "Set the goal tool link and/or the AI provider_id + model for goal matching (empty = default).",
     "inputSchema": _schema({"tool_url": {"type": "string"}, "tool_label": {"type": "string"},
                             "provider_id": {"type": "string"}, "model": {"type": "string"}})},
    {"name": "bublex_draft_goal_achievement", "description": "AI drafts (not saved) the achievement a note or activity would add to a goal.",
     "inputSchema": _schema({"goal_id": {"type": "integer", "minimum": 1}, "note_id": {"type": "integer", "minimum": 1},
                             "activity_id": {"type": "integer", "minimum": 1}}, ["goal_id"])},
    {"name": "bublex_export_goals", "description": "Markdown of a year: every goal with its achievements.",
     "inputSchema": _schema({"year": _YEAR, "include_archived": {"type": "boolean", "default": False}}, ["year"])},
    {"name": "bublex_get_goal_review", "description": "Year review of the goals: newest run of year (or review_id) with summary, proposals (merge, add, clean), questions (three answers, the first is recommended) and suggested status per goal. Put each question to the user; never answer for them.",
     "inputSchema": _schema({"year": _YEAR, "review_id": _REVIEW_ID})},
    {"name": "bublex_start_goal_review", "description": "Start the year review's analysis in the background; scan=true first reads the year's notes and completed activities (slow; account_ids limits it). Poll bublex_get_goal_review until ready.",
     "inputSchema": _schema({"year": _YEAR, "scan": {"type": "boolean", "default": False}, "account_ids": {"type": "array", "items": {"type": "integer"}}, "include_private": {"type": "boolean", "default": True},
                             "mode": {"type": "string", "enum": list(goal_review.MODES), "description": "review = questions and status only"},
                             "strictness": {"type": "string", "enum": list(goal_review.STRICTNESS)},
                             "stop": {"type": "boolean", "description": "stop the running one"}})},
    {"name": "bublex_delete_goal_review", "description": "Delete a run of the year review (its changes to entries stay).",
     "inputSchema": _schema({"review_id": {"type": "integer", "minimum": 1}}, ["review_id"])},
    {"name": "bublex_goal_review_proposal", "description": "Apply (default), dismiss or revert a proposal of the year review. A merge writes one entry, archives the others and keeps their notes linked; title/description replace the proposed text.",
     "inputSchema": _schema({"proposal_id": {"type": "string"}, "action": {"type": "string", "enum": ["apply", "dismiss", "revert"]},
                             "title": {"type": "string"}, "description": {"type": "string"}, "review_id": _REVIEW_ID, "year": _YEAR}, ["proposal_id"])},
    {"name": "bublex_goal_review_answer", "description": "Answer a year-review question with the user's choice: option 0..2 (0 = recommended) and/or text (own words); it may rewrite the entry. action skip or revert.",
     "inputSchema": _schema({"question_id": {"type": "string"}, "option": {"type": "integer", "minimum": 0, "maximum": 2},
                             "text": {"type": "string"}, "action": {"type": "string", "enum": ["answer", "skip", "revert"]},
                             "review_id": _REVIEW_ID, "year": _YEAR}, ["question_id"])},
    {"name": "bublex_goal_review_status", "description": "Year review: set a goal's status (status), take that back (revert), or with neither judge the status again (goal_id or all undecided).",
     "inputSchema": _schema({"goal_id": {"type": "integer", "minimum": 1}, "status": _STATUS, "revert": {"type": "boolean"}, "review_id": _REVIEW_ID, "year": _YEAR})},
]

GOAL_HANDLERS: Dict[str, Callable[[Session, Dict[str, Any]], Dict[str, Any]]] = {
    "bublex_list_goals": _wrap(_list),
    "bublex_get_goal": _wrap(_get),
    "bublex_create_goal": _wrap(_create),
    "bublex_update_goal": _wrap(_update),
    "bublex_delete_goal": _wrap(_delete),
    "bublex_copy_goals": _wrap(_copy),
    "bublex_list_goal_suggestions": _wrap(_suggestions),
    "bublex_create_goal_achievement": _wrap(_create_achievement),
    "bublex_update_goal_achievement": _wrap(_update_achievement),
    "bublex_delete_goal_achievement": _wrap(_delete_achievement),
    "bublex_get_note_goals": _wrap(_note_goals),
    "bublex_check_note_goals": _wrap(_check),
    "bublex_scan_goals": _wrap(_scan),
    "bublex_draft_goal_achievement": _wrap(_draft),
    "bublex_update_goal_settings": _wrap(_settings),
    "bublex_export_goals": _wrap(_export),
    "bublex_get_goal_review": _wrap(_review),
    "bublex_start_goal_review": _wrap(_review_start),
    "bublex_delete_goal_review": _wrap(_review_delete),
    "bublex_goal_review_proposal": _wrap(_review_proposal),
    "bublex_goal_review_answer": _wrap(_review_answer),
    "bublex_goal_review_status": _wrap(_review_status),
}
