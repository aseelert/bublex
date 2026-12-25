"""
Task sync API (#276)
====================

Open activities as tasks in Todoist, Microsoft To Do or Apple Reminders. Behind the feature flag ``task_sync`` (default off,
403 while off: nothing is sent and the background job does nothing). The rules are in ``app/services/task_sync.py``. No
database change.

    GET    /api/task-sync                   settings, sign-in, last result (never a token)
    PUT    /api/task-sync                   {"provider", "target", "include_personal", "only_due", "started"}
    PUT    /api/task-sync/todoist-token     {"token"}      DELETE removes it
    GET    /api/task-sync/lists             the lists of the chosen app      POST {"name"} makes one
    GET    /api/task-sync/preview           what the next sync would do; writes nothing
    POST   /api/task-sync/run               sync now (Todoist, To Do)
    POST   /api/task-sync/make-missing      tasks that are missing in the app are made again by the next sync
    POST   /api/task-sync/reminders/plan    Mac app: the reminders of the list in, operations out
    POST   /api/task-sync/reminders/done    Mac app: these operations were carried out
"""
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.microsoft_signin import as_http
from app.database import get_db
from app.features import is_enabled
from app.services import task_providers, task_sync as svc
from app.services.connections import microsoft, store
from app.services.connections.http import ConnectionProblem

router = APIRouter(prefix="/task-sync")


class Target(BaseModel):
    id: str = Field(min_length=1, max_length=500)
    name: str = Field("", max_length=500)


class SettingsIn(BaseModel):
    provider: Optional[Literal["todoist", "microsoft", "reminders"]] = None
    target: Optional[Target] = None
    include_personal: Optional[bool] = None
    only_due: Optional[bool] = None
    started: Optional[bool] = None


class TokenIn(BaseModel):
    token: str = Field(min_length=10, max_length=500)


class ListIn(BaseModel):
    name: str = Field("Bublex", min_length=1, max_length=100)


class ReminderIn(BaseModel):
    id: str = Field(max_length=500)
    done: bool
    text: str = Field("", max_length=20_000)


class PlanIn(BaseModel):
    tasks: List[ReminderIn] = Field(max_length=20_000)


class OperationIn(BaseModel):
    kind: Literal["create", "update", "close", "reopen"]
    key: str = Field(pattern=r"^\d+-\d+$")
    activity_id: int = 0
    title: str = ""
    due: Optional[str] = None


class ResultIn(BaseModel):
    operation: OperationIn
    task: str = Field(min_length=1, max_length=500)


class DoneIn(BaseModel):
    results: List[ResultIn] = Field(max_length=1000)


def require(db: Session) -> None:
    if not is_enabled(db, svc.FLAG):
        raise HTTPException(status_code=403, detail="Task sync is switched off (Settings → Connected tools).")


def state(db: Session) -> Dict[str, Any]:
    require(db)
    cfg = svc.settings()
    cfg.pop("links")
    (cfg["last"] or {}).pop("gone", None)
    signed_in = {"todoist": lambda: store.has_token(task_providers.TOKEN), "microsoft": lambda: microsoft.status("task_sync")["signed_in"],
                 "reminders": lambda: True}.get(cfg["provider"], lambda: False)()
    return {**cfg, "signed_in": signed_in}


def _call(fn):
    try:
        return fn()
    except ConnectionProblem as problem:
        raise as_http(problem)


def preview_sync(db: Session) -> Dict[str, Any]:
    require(db)
    return _call(lambda: svc.preview(db))


def run_sync(db: Session) -> Dict[str, Any]:
    require(db)
    return _call(lambda: svc.run(db))


@router.get("")
def get_task_sync(db: Session = Depends(get_db)):
    return state(db)


@router.put("")
def put_task_sync(body: SettingsIn, db: Session = Depends(get_db)):
    require(db)
    svc.configure(body.model_dump(exclude_unset=True))
    return state(db)


@router.put("/todoist-token")
def set_todoist_token(body: TokenIn, db: Session = Depends(get_db)):
    """Checked with Todoist first; a token that does not work is not kept."""
    require(db)
    token = body.token.strip()
    _call(lambda: task_providers.Todoist(token=token).lists())
    store.set_token(task_providers.TOKEN, token)
    svc.signed_in_again()
    return state(db)


@router.delete("/todoist-token", status_code=204)
def delete_todoist_token(db: Session = Depends(get_db)):
    """Works while the switch is off too."""
    store.delete_token(task_providers.TOKEN)


@router.get("/lists")
def get_lists(db: Session = Depends(get_db)):
    require(db)
    return _call(lambda: task_providers.make(svc.settings()["provider"]).lists())


@router.post("/lists", status_code=201)
def make_list(body: ListIn, db: Session = Depends(get_db)):
    require(db)
    return _call(lambda: task_providers.make(svc.settings()["provider"]).create_list(body.name))


@router.get("/preview")
def get_preview(db: Session = Depends(get_db)):
    return preview_sync(db)


@router.post("/run")
def post_run(db: Session = Depends(get_db)):
    return run_sync(db)


@router.post("/make-missing")
def post_make_missing(db: Session = Depends(get_db)):
    require(db)
    _call(lambda: svc.forget_missing(db))
    return state(db)


@router.post("/reminders/plan")
def post_reminders_plan(body: PlanIn, db: Session = Depends(get_db)):
    require(db)
    return svc.reminders_plan(db, [svc.Task(t.id, t.done, t.text) for t in body.tasks])


@router.post("/reminders/done", status_code=204)
def post_reminders_done(body: DoneIn, db: Session = Depends(get_db)):
    require(db)
    svc.reminders_done([r.model_dump() for r in body.results])
