"""
Goals API
=========

Yearly goals and the achievements that count for them (feature flag ``goals``; matching notes needs ``goal_matching``).

Endpoints:
    GET    /api/goals                          goals of a year (``year``, ``include_archived``, ``status``), with ``years``
                                               that have goals and the open ``suggestion_count``
    POST   /api/goals                          create (title, goal_text, year, status, group_id or group)
    POST   /api/goals/copy                     copy goals of ``from_year`` (default: the year before) into ``to_year``
                                               (default: this year): title, text and group, status active, no achievements;
                                               ``goal_ids`` picks some; a goal already there (same title and text) is skipped
    GET    /api/goals/suggestions              possible matches waiting for a decision (``year``)
    GET    /api/goals/export                   Markdown of a year (``year``, ``include_archived``), for the year-end review
    GET    /api/goals/settings                 the optional link to the company goal tool (``tool_url``, ``tool_label``)
                                               and the AI ``model`` ({provider_id, model}) that matches and writes;
                                               ``PUT`` saves them (empty clears the link; http(s) only, ``&amp;`` unescaped)
    POST   /api/goals/{goal_id}/draft          the AI writes (does not save) the achievement a note or activity would
                                               add: ``{"note_id"}`` or ``{"action_item_id"}`` -> title, description
                                               (summary, title + summary <= 1000 characters), achieved_on, fits
    POST   /api/goal-achievements/{id}/draft   the same for an achievement from its note or activity (``goal_id`` to
                                               write it for another goal); sensitive notes are never sent to the AI
    GET    /api/goals/{goal_id}                one goal with its achievements (``include_archived``) and suggestions
    PUT    /api/goals/{goal_id}                edit (title, goal_text, year, status, group_id or group, position, is_archived)
    DELETE /api/goals/{goal_id}                delete with its achievements
    POST   /api/goals/{goal_id}/archive        archive / ``/restore`` restore
    POST   /api/goals/{goal_id}/achievements   add an achievement by hand (title, description, achieved_on, note_id)
    PUT    /api/goal-achievements/{id}         edit (title, description, achieved_on, goal_id, state, is_archived)
    DELETE /api/goal-achievements/{id}         delete (one found from a note stays as "dismissed" so it is not found again)
    POST   /api/goal-achievements/{id}/accept  a suggestion counts; ``/dismiss`` drops it (also the Undo of an auto match);
                                               ``/archive`` and ``/restore``
    GET    /api/notes/{note_id}/goals          the goals a note counts for (``checking`` while the background check runs)
    GET    /api/action-items/{id}/goals        the same for a completed activity; ``POST .../goals/check`` checks it now
    POST   /api/goal-scan                      check every note (archived too) and completed activity of ``year`` in the
                                               background; ``GET /api/goal-scan`` reports progress (done, total, added);
                                               ``POST /api/goal-scan/stop`` stops it before its next note
    POST   /api/notes/{note_id}/goals/check    check the note now and return what was added

Year review (feature flag ``goal_review``, service ``app/services/goal_review.py``):
    GET    /api/goal-reviews                   runs, newest first (``year``); ``latest`` = the newest run of the year in full;
                                               ``ready`` = the newest finished run when the newest was stopped or failed
    POST   /api/goal-reviews                   start the analysis (``year``, ``scan``: look through every note and completed
                                               activity of that year first, ``account_ids``: only those accounts, default
                                               all, ``include_private``: also personal accounts, default true; sensitive
                                               notes are never read, the run counts them in ``sensitive_skipped``;
                                               ``mode`` full | review = only questions and status again; ``strictness``
                                               low | medium | high); it runs in the background, one at a time
    GET    /api/goal-reviews/{id}              progress (status running | ready | failed | stopped, stage, progress_done / _total),
                                               ``summary_md``, ``proposals``, ``questions`` and ``statuses``
    POST   /api/goal-reviews/{id}/stop         stop the running analysis before its next AI call (status ``stopped``)
    DELETE /api/goal-reviews/{id}              delete a run (its changes to entries stay)
    POST   /api/goal-reviews/{id}/proposals/{pid}/apply     do it (optional ``title`` / ``description``: the edited text);
                                               ``/dismiss`` leaves it; ``/revert`` takes either back
    POST   /api/goal-reviews/{id}/questions/{qid}/answer    ``option`` 0..2 (0 = recommended) and/or ``text`` (own answer);
                                               an answer with a change rewrites the entry (AI); ``/skip``; ``/revert``
    POST   /api/goal-reviews/{id}/statuses/{goal_id}        set the goal's status (``status``); ``/revert`` takes the
                                               decision back (the status it had before the review)
    POST   /api/goal-reviews/{id}/rejudge      judge the status again after the answers (``goal_id`` or all undecided)

A proposal has ``kind`` merge (several entries become one) | add (a suggestion that stands alone) | clean (texts that
point at notes), ``state`` open | applied | dismissed, the proposed ``title`` / ``description``, ``members`` (the entries
it replaces), ``people`` and ``customers`` named in it. A question has three ``options`` (label, description,
``recommended`` on the first) and ``state`` open | answered | skipped. A status entry has ``recommended``, ``reason``,
``missing``, ``options`` (recommended first) and ``chosen``.

Goal status: ``active`` (in progress; matched against notes) | ``overachieved`` | ``achieved`` | ``not_achieved`` |
``dropped``. Groups (``/api/goal-groups``) belong to a year and have a name and position:
``GET ?year=``, ``POST`` (year, name, position), ``PUT /{id}`` (name, position: moves it), ``DELETE /{id}`` (its goals stay,
without group), ``POST /defaults`` (year: adds Business Outcomes, Skills, Behaviors). A goal has ``group_id`` (a group of
its year) or ``group`` (a name, found or created in its year); moving a goal to another year keeps the group by name.
The goal list returns ``groups`` of the year. Achievement state: ``confirmed`` |
``suggested`` | ``dismissed``; source: ``manual`` | ``auto`` | ``mcp``. Sensitive notes are never matched and never show
their title. Lists sort goals by year (newest), position, id; achievements by date, newest first. An achievement
carries ``sources`` (every note and activity it rests on), ``people`` (colleagues) and ``customers`` (customer contacts).
"""
from datetime import date
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.features import is_enabled
from app.models.note import Note
from app.services import goal_matching
from app.services import goals as svc

router = APIRouter()


def _flag(db: Session = Depends(get_db)) -> Session:
    if not is_enabled(db, "goals"):
        raise HTTPException(status_code=403, detail="Goals are switched off (Settings → Admin → Features).")
    return db


def _run(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except svc.GoalError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc


class GoalCreate(BaseModel):
    title: str
    goal_text: Optional[str] = None
    year: Optional[int] = None
    status: str = "active"
    group_id: Optional[int] = None
    group: Optional[str] = None


class GoalUpdate(BaseModel):
    title: Optional[str] = None
    goal_text: Optional[str] = None
    year: Optional[int] = None
    status: Optional[str] = None
    group_id: Optional[int] = None
    group: Optional[str] = None
    position: Optional[int] = None
    is_archived: Optional[bool] = None


class AchievementCreate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    achieved_on: Optional[str] = None
    note_id: Optional[int] = None
    action_item_id: Optional[int] = None  # the activity it came from


class AchievementUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    achieved_on: Optional[str] = None
    goal_id: Optional[int] = None
    state: Optional[str] = None
    is_archived: Optional[bool] = None


@router.get("/goals")
def list_goals(year: Optional[int] = None, include_archived: bool = False, status: Optional[str] = None,
               db: Session = Depends(_flag)) -> Dict[str, Any]:
    goals = svc.list_goals(db, year=year, include_archived=include_archived, status=status)
    return {
        "goals": [svc.goal_dict(db, g) for g in goals],
        "years": svc.years(db),
        "suggestion_count": len(svc.suggestions(db, year)),
        "groups": [svc.group_dict(db, g) for g in svc.list_groups(db, year or date.today().year)],
        **svc.tool_link(db),
    }


@router.post("/goals", status_code=201)
def create_goal(body: GoalCreate, db: Session = Depends(_flag)) -> Dict[str, Any]:
    goal = _run(svc.create_goal, db, title=body.title, goal_text=body.goal_text, year=body.year, status=body.status,
                group_id=body.group_id, group=body.group)
    return svc.goal_dict(db, goal, with_achievements=True)


class GoalCopy(BaseModel):
    from_year: Optional[int] = None  # default: the year before to_year
    to_year: Optional[int] = None  # default: this year
    goal_ids: Optional[list[int]] = None  # default: every goal of from_year that is not archived or dropped


@router.post("/goals/copy", status_code=201)
def copy_goals(body: GoalCopy, db: Session = Depends(_flag)) -> Dict[str, Any]:
    """Copy goals of one year into another (title, text, group; in progress, no achievements). Known ones are skipped."""
    to_year = body.to_year or date.today().year
    return _run(svc.copy_goals, db, body.from_year or to_year - 1, to_year, body.goal_ids)


class GroupBody(BaseModel):
    year: Optional[int] = None
    name: Optional[str] = None
    position: Optional[int] = None


@router.get("/goal-groups")
def list_goal_groups(year: Optional[int] = None, db: Session = Depends(_flag)) -> Dict[str, Any]:
    year = year or date.today().year
    return {"year": year, "groups": [svc.group_dict(db, g) for g in svc.list_groups(db, year)]}


@router.post("/goal-groups", status_code=201)
def create_goal_group(body: GroupBody, db: Session = Depends(_flag)) -> Dict[str, Any]:
    group = _run(svc.create_group, db, body.year or date.today().year, body.name or "", body.position)
    return svc.group_dict(db, group)


@router.post("/goal-groups/defaults")
def add_default_goal_groups(body: GroupBody, db: Session = Depends(_flag)) -> Dict[str, Any]:
    year = body.year or date.today().year
    return {"year": year, "groups": [svc.group_dict(db, g) for g in _run(svc.add_default_groups, db, year)]}


@router.put("/goal-groups/{group_id}")
def update_goal_group(group_id: int, body: GroupBody, db: Session = Depends(_flag)) -> Dict[str, Any]:
    group = _run(svc.update_group, db, group_id, body.model_dump(exclude_unset=True))
    return svc.group_dict(db, group)


@router.delete("/goal-groups/{group_id}")
def delete_goal_group(group_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return _run(svc.delete_group, db, group_id)


class ModelRoute(BaseModel):
    provider_id: Optional[str] = None
    model: Optional[str] = None


class ToolLink(BaseModel):
    tool_url: Optional[str] = None
    tool_label: Optional[str] = None
    # the AI model that checks notes against goals and writes the achievement text; left out = unchanged
    model: Optional[ModelRoute] = None


@router.get("/goals/settings")
def get_goal_settings(db: Session = Depends(_flag)) -> Dict[str, Any]:
    return {**svc.tool_link(db), "model": svc.model_route()}


@router.put("/goals/settings")
def put_goal_settings(body: ToolLink, db: Session = Depends(_flag)) -> Dict[str, Any]:
    fields = body.model_fields_set
    if "tool_url" in fields or "tool_label" in fields:
        _run(svc.set_tool_link, db, body.tool_url, body.tool_label)
    if body.model is not None:
        _run(svc.set_model_route, body.model.provider_id, body.model.model)
    return {**svc.tool_link(db), "model": svc.model_route()}


class DraftBody(BaseModel):
    note_id: Optional[int] = None
    action_item_id: Optional[int] = None


def _draft(db: Session, goal_id: int, note_id: Optional[int], activity_id: Optional[int]) -> Dict[str, Any]:
    if not note_id and not activity_id:
        raise HTTPException(status_code=422, detail="Pass note_id or action_item_id.")
    kind, item_id = ("note", note_id) if note_id else ("activity", activity_id)
    try:
        return goal_matching.draft(db, goal_id, kind, int(item_id))
    except goal_matching.DraftError as exc:
        raise HTTPException(status_code=404 if "not found" in str(exc) else 422, detail=str(exc))
    except Exception as exc:  # the AI is not reachable or answered nothing usable
        raise HTTPException(status_code=502, detail=f"The AI could not write the achievement: {exc}")


@router.post("/goals/{goal_id}/draft")
def draft_achievement(goal_id: int, body: DraftBody, db: Session = Depends(_flag)) -> Dict[str, Any]:
    """Let the AI write (not save) the achievement a note or activity would add to this goal: title, summary, date."""
    return _draft(db, goal_id, body.note_id, body.action_item_id)


class RedraftBody(BaseModel):
    goal_id: Optional[int] = None  # another goal to write it for; default the achievement's own goal


@router.post("/goal-achievements/{achievement_id}/draft")
def redraft_achievement(achievement_id: int, body: RedraftBody, db: Session = Depends(_flag)) -> Dict[str, Any]:
    """Write the text of an achievement again from its note or activity (not saved; the review shows it to edit)."""
    from app.models.goal import GoalAchievement

    row = db.get(GoalAchievement, achievement_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Achievement not found")
    if not row.note_id and not row.action_item_id:
        raise HTTPException(status_code=422, detail="This achievement has no note or activity to write from.")
    return _draft(db, body.goal_id or row.goal_id, row.note_id, row.action_item_id)


@router.get("/goals/suggestions")
def list_suggestions(year: Optional[int] = None, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return {"suggestions": svc.suggestions(db, year)}


@router.get("/goals/export", response_class=PlainTextResponse)
def export_goals(year: int, include_archived: bool = False, db: Session = Depends(_flag)) -> PlainTextResponse:
    text = svc.export_markdown(db, year, include_archived=include_archived)
    return PlainTextResponse(text, media_type="text/markdown; charset=utf-8",
                             headers={"Content-Disposition": f'attachment; filename="goals-{year}.md"'})


@router.get("/goals/{goal_id}")
def get_goal(goal_id: int, include_archived: bool = False, db: Session = Depends(_flag)) -> Dict[str, Any]:
    goal = _run(svc.get_goal, db, goal_id)
    return svc.goal_dict(db, goal, with_achievements=True, include_archived=include_archived)


@router.put("/goals/{goal_id}")
def update_goal(goal_id: int, body: GoalUpdate, db: Session = Depends(_flag)) -> Dict[str, Any]:
    goal = _run(svc.update_goal, db, goal_id, body.model_dump(exclude_unset=True))
    return svc.goal_dict(db, goal, with_achievements=True)


@router.delete("/goals/{goal_id}")
def delete_goal(goal_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return _run(svc.delete_goal, db, goal_id)


@router.post("/goals/{goal_id}/archive")
def archive_goal(goal_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    goal = _run(svc.get_goal, db, goal_id)
    return svc.goal_dict(db, svc.set_goal_archived(db, goal, True))


@router.post("/goals/{goal_id}/restore")
def restore_goal(goal_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    goal = _run(svc.get_goal, db, goal_id)
    return svc.goal_dict(db, svc.set_goal_archived(db, goal, False))


@router.post("/goals/{goal_id}/achievements", status_code=201)
def create_achievement(goal_id: int, body: AchievementCreate, db: Session = Depends(_flag)) -> Dict[str, Any]:
    row = _run(svc.create_achievement, db, goal_id, title=body.title or "", description=body.description,
               achieved_on=body.achieved_on, note_id=body.note_id, action_item_id=body.action_item_id)
    return svc.achievement_dict(db, row)


@router.put("/goal-achievements/{achievement_id}")
def update_achievement(achievement_id: int, body: AchievementUpdate, db: Session = Depends(_flag)) -> Dict[str, Any]:
    row = _run(svc.update_achievement, db, achievement_id, body.model_dump(exclude_unset=True))
    return svc.achievement_dict(db, row)


@router.delete("/goal-achievements/{achievement_id}")
def delete_achievement(achievement_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return _run(svc.delete_achievement, db, achievement_id)


def _set(db: Session, achievement_id: int, changes: Dict[str, Any]) -> Dict[str, Any]:
    return svc.achievement_dict(db, _run(svc.update_achievement, db, achievement_id, changes))


@router.post("/goal-achievements/{achievement_id}/accept")
def accept_achievement(achievement_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return _set(db, achievement_id, {"state": "confirmed", "is_archived": False})


@router.post("/goal-achievements/{achievement_id}/dismiss")
def dismiss_achievement(achievement_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return _set(db, achievement_id, {"state": "dismissed"})


@router.post("/goal-achievements/{achievement_id}/archive")
def archive_achievement(achievement_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return _set(db, achievement_id, {"is_archived": True})


@router.post("/goal-achievements/{achievement_id}/restore")
def restore_achievement(achievement_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return _set(db, achievement_id, {"is_archived": False})


@router.get("/notes/{note_id}/goals")
def note_goals(note_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    if db.get(Note, note_id) is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return {"note_id": note_id, "checking": goal_matching.is_checking(note_id), "achievements": svc.for_note(db, note_id)}


@router.get("/action-items/{activity_id}/goals")
def activity_goals(activity_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    return {"activity_id": activity_id, "checking": goal_matching.is_checking(activity_id, "activity"),
            "achievements": svc.for_activity(db, activity_id)}


@router.post("/action-items/{activity_id}/goals/check")
def check_activity_goals(activity_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    added = goal_matching.check_activity(db, activity_id)
    return {"activity_id": activity_id, "added": added, "achievements": svc.for_activity(db, activity_id)}


class ScanBody(BaseModel):
    year: Optional[int] = None


@router.post("/goal-scan")
def start_goal_scan(body: ScanBody, db: Session = Depends(_flag)) -> Dict[str, Any]:
    """Check every past note (archived too) and completed activity of a year against its active goals, in the background."""
    if not is_enabled(db, "goal_matching"):
        raise HTTPException(status_code=403, detail="Goals from notes is switched off (Settings → Admin → Features).")
    return goal_matching.start_scan(body.year or date.today().year)


@router.post("/goal-scan/stop")
def stop_goal_scan(db: Session = Depends(_flag)) -> Dict[str, Any]:
    """Stop the year check before its next note; what it found until then is kept."""
    goal_matching.stop_scan()
    return goal_matching.scan_status()


@router.get("/goal-scan")
def goal_scan_status(db: Session = Depends(_flag)) -> Dict[str, Any]:
    return goal_matching.scan_status()


@router.post("/notes/{note_id}/goals/check")
def check_note_goals(note_id: int, db: Session = Depends(_flag)) -> Dict[str, Any]:
    if db.get(Note, note_id) is None:
        raise HTTPException(status_code=404, detail="Note not found")
    added = goal_matching.check_note(db, note_id)
    return {"note_id": note_id, "added": added, "achievements": svc.for_note(db, note_id)}


# ---------------------------------------------------------------- year review (feature flag goal_review)

from app.services import goal_review  # noqa: E402


class ReviewStart(BaseModel):
    year: Optional[int] = None
    scan: bool = False  # look through every note and completed activity of the year first (takes longer)
    account_ids: Optional[list[int]] = None  # with scan: only the notes and activities of these accounts (default: all)
    include_private: bool = True  # with scan: also the notes of personal (private) accounts
    mode: str = "full"  # full: merge, questions, status | review: only the critical questions and the status again
    strictness: str = "medium"  # low | medium | high: how hard the reviewer reads the goals


class ProposalApply(BaseModel):
    title: Optional[str] = None  # the edited text; left out = as proposed
    description: Optional[str] = None


class QuestionAnswer(BaseModel):
    option: Optional[int] = None  # 0, 1 or 2 (0 is the recommendation); left out with ``text`` = an own answer
    text: Optional[str] = None


class StatusChoice(BaseModel):
    status: str


class Rejudge(BaseModel):
    goal_id: Optional[int] = None


def _review_flag(db: Session = Depends(_flag)) -> Session:
    if not is_enabled(db, "goal_review"):
        raise HTTPException(status_code=403, detail="The year review is switched off (Settings → Admin → Features).")
    return db


@router.get("/goal-reviews")
def list_goal_reviews(year: Optional[int] = None, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    """The review runs, newest first (without their plans). ``latest`` is the newest run of ``year`` in full."""
    runs = goal_review.list_runs(db, year)
    latest = goal_review.latest_run(db, year) if year is not None else None
    # ``ready``: the newest finished run, when the newest one was stopped or failed (its proposals and answers stay usable)
    done = next((r for r in runs if r.status == "ready"), None) if latest is not None and latest.status in ("failed", "stopped") else None
    return {"reviews": [goal_review.run_dict(db, r, full=False) for r in runs],
            "latest": goal_review.run_dict(db, latest) if latest is not None else None,
            "ready": goal_review.run_dict(db, done) if done is not None else None, "model": goal_review.model_label()}


@router.post("/goal-reviews", status_code=201)
def start_goal_review(body: ReviewStart, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    run = _run(goal_review.start, db, body.year or date.today().year, scan=body.scan, account_ids=body.account_ids,
               include_private=body.include_private, mode=body.mode, strictness=body.strictness)
    return goal_review.run_dict(db, run)


@router.get("/goal-reviews/{review_id}")
def get_goal_review(review_id: int, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return goal_review.run_dict(db, _run(goal_review.get_run, db, review_id))


@router.post("/goal-reviews/{review_id}/stop")
def stop_goal_review(review_id: int, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    """Stop the running analysis before its next AI call (status becomes ``stopped``; ``stopping`` until then)."""
    _run(goal_review.stop, db, review_id)
    return goal_review.run_dict(db, _run(goal_review.get_run, db, review_id))


@router.delete("/goal-reviews/{review_id}")
def delete_goal_review(review_id: int, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _run(goal_review.delete_run, db, review_id)


def _ai(fn, *args, **kwargs):
    try:
        return _run(fn, *args, **kwargs)
    except HTTPException:
        raise
    except Exception as exc:  # the AI is not reachable or answered nothing usable
        raise HTTPException(status_code=502, detail=f"The AI could not do this: {exc}")


@router.post("/goal-reviews/{review_id}/proposals/{proposal_id}/apply")
def apply_review_proposal(review_id: int, proposal_id: str, body: ProposalApply, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _run(goal_review.apply_proposal, db, review_id, proposal_id, title=body.title, description=body.description)


@router.post("/goal-reviews/{review_id}/proposals/{proposal_id}/dismiss")
def dismiss_review_proposal(review_id: int, proposal_id: str, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _run(goal_review.dismiss_proposal, db, review_id, proposal_id)


@router.post("/goal-reviews/{review_id}/proposals/{proposal_id}/revert")
def revert_review_proposal(review_id: int, proposal_id: str, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _run(goal_review.revert_proposal, db, review_id, proposal_id)


@router.post("/goal-reviews/{review_id}/questions/{question_id}/answer")
def answer_review_question(review_id: int, question_id: str, body: QuestionAnswer, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _ai(goal_review.answer_question, db, review_id, question_id, option=body.option, text=body.text)


@router.post("/goal-reviews/{review_id}/questions/{question_id}/skip")
def skip_review_question(review_id: int, question_id: str, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _run(goal_review.skip_question, db, review_id, question_id)


@router.post("/goal-reviews/{review_id}/questions/{question_id}/revert")
def revert_review_question(review_id: int, question_id: str, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _run(goal_review.revert_question, db, review_id, question_id)


@router.post("/goal-reviews/{review_id}/statuses/{goal_id}")
def set_review_status(review_id: int, goal_id: int, body: StatusChoice, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _run(goal_review.set_status, db, review_id, goal_id, body.status)


@router.post("/goal-reviews/{review_id}/statuses/{goal_id}/revert")
def revert_review_status(review_id: int, goal_id: int, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _run(goal_review.revert_status, db, review_id, goal_id)


@router.post("/goal-reviews/{review_id}/rejudge")
def rejudge_review(review_id: int, body: Rejudge, db: Session = Depends(_review_flag)) -> Dict[str, Any]:
    return _ai(goal_review.rejudge, db, review_id, body.goal_id)
