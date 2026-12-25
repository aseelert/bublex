"""
Activities in a task app (#276)
===============================

Open activities appear as tasks in one chosen list of Todoist, Microsoft To Do or Apple Reminders. Ticking one off counts
in both.

* Bublex owns title and date: a change in Bublex is passed on. A change of title or date in the task app stays there and
  does not come back.
* Done or open goes both ways, compared with what both sides had after the last sync.
* **Nothing is deleted on either side.** A task that is missing in the app is not treated as done and is not made again
  (:func:`forget_missing` allows that). An activity that was deleted here leaves its task as it is. A cancelled or
  archived activity ticks its task off.
* Only title, date and the account name leave Bublex, plus a line that names the activity (``marker``). With it a task is
  recognised again after a crash or a lost link, so there are no duplicates.
* Activities of personal accounts are left out unless chosen, and activities linked to a sensitive note always.

:func:`plan` is pure: activities, links and the tasks in the app go in, operations come out. Todoist and To Do are called
from here (``task_providers.py``). Reminders live on the Mac: the Mac app sends its tasks, gets the operations and reports
each result (:func:`reminders_plan`, :func:`reminders_done`).

Links and settings are in ``connection-tasks.json`` next to the database; no database change.
"""
from __future__ import annotations

import logging
import re
import threading
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional

from sqlalchemy.orm import Session

from app.features import is_enabled
from app.models.account import Account
from app.models.action_item import ActionItem, ActionItemStatus
from app.services.connections import held_back
from app.services.connections.http import ConnectionProblem
from app.services.connections.store import Store, StoreUnreadable
from app.services.entity_history import event_source

logger = logging.getLogger(__name__)
FLAG = "task_sync"
PROVIDERS = {"todoist": "Todoist", "microsoft": "Microsoft To Do", "reminders": "Apple Reminders"}
MAX_CALLS = 200  # writes to the task app per run; the next run goes on
MAX_TITLE = 500
NEEDS_PERSON = ("auth", "forbidden")
store = Store("tasks")
_running = threading.Lock()


# --------------------------------------------------------------------------- the plan


@dataclass(frozen=True)
class Activity:
    id: int
    key: str  # id and creation time: an id that was used again is another activity
    title: str
    due: Optional[str]
    account: str
    state: str  # open | done | stopped (cancelled or archived) | out (not to be sent)
    wanted: bool = True  # False: no new task for it, an existing one stays in sync


@dataclass(frozen=True)
class Task:
    """A task in the app."""
    id: str
    done: bool
    text: str = ""  # its notes, where the marker is


@dataclass(frozen=True)
class Op:
    """What to do for one activity. In the app: create, update, close, reopen. Here: done_here, open_here.
    Only the link: link, note, forget."""
    kind: str
    key: str
    activity_id: int = 0
    task: str = ""
    title: str = ""
    due: Optional[str] = None
    notes: str = ""


REMOTE = ("create", "update", "close", "reopen")
_MARKER = re.compile(r"Bublex activity (\d+-\d+)")


def notes_for(activity: Activity) -> str:
    return f"{activity.account}\nBublex activity {activity.key}"


def plan(activities: Iterable[Activity], links: Dict[str, Dict[str, Any]], tasks: Iterable[Task]) -> List[Op]:
    """The operations that bring both sides together. ``links``: activity key -> task, title, due, done at the last sync."""
    by_key = {a.key: a for a in activities}
    by_id = {t.id: t for t in tasks}
    marked: Dict[str, Task] = {}
    for task in by_id.values():
        found = _MARKER.search(task.text)
        if found:
            marked.setdefault(found.group(1), task)
    ops: List[Op] = []
    for key in links:
        if key not in by_key:
            ops.append(Op("forget", key))  # deleted here: the task stays as it is
    for key, a in by_key.items():
        if a.state == "out":
            continue
        link = links.get(key)
        task = by_id.get(link["task"]) if link else None
        if task is None:
            task = marked.get(key)
            if task is None:
                if link is None and a.state == "open" and a.wanted:
                    ops.append(Op("create", key, a.id, title=a.title, due=a.due, notes=notes_for(a)))
                continue  # linked but missing in the app: left alone
            if link is None and a.state != "open":
                continue
            # found by its marker; without a link nobody knows its title and date, so they are sent once more
            link = link or {"title": "", "due": None, "done": False}
            ops.append(Op("link", key, a.id, task.id, link["title"], link["due"]))
        if a.state == "stopped":
            if not task.done:
                ops.append(Op("close", key, a.id, task.id))
            elif not link["done"]:
                ops.append(Op("note", key, a.id, task.id))
            continue
        done = a.state == "done"
        if not done and not task.done and (a.title, a.due) != (link["title"], link["due"]):
            ops.append(Op("update", key, a.id, task.id, a.title, a.due))
        if done == task.done:
            if done != link["done"]:
                ops.append(Op("note" if done else "note_open", key, a.id, task.id))
        elif task.done != link["done"]:  # changed in the app
            ops.append(Op("done_here" if task.done else "open_here", key, a.id, task.id))
        else:  # changed in Bublex
            ops.append(Op("close" if done else "reopen", key, a.id, task.id))
    return ops


def record(links: Dict[str, Dict[str, Any]], op: Op, task: str = "") -> None:
    """Remember what both sides have after ``op`` was carried out."""
    if op.kind == "forget":
        links.pop(op.key, None)
        return
    link = links.setdefault(op.key, {"task": task or op.task, "title": op.title, "due": op.due, "done": False})
    if op.kind in ("create", "link"):
        link.update(task=task or op.task, title=op.title, due=op.due)
    elif op.kind == "update":
        link.update(title=op.title, due=op.due)
    else:
        link["done"] = op.kind in ("close", "done_here", "note")


# --------------------------------------------------------------------------- Bublex side


def activities(db: Session, cfg: Dict[str, Any]) -> List[Activity]:
    sensitive = held_back.activities(db)
    out = []
    for item, account in db.query(ActionItem, Account).join(Account, Account.id == ActionItem.account_id).order_by(ActionItem.id).all():
        if item.id in sensitive or (account.is_personal and not cfg.get("include_personal")):
            state = "out"
        elif account.archived_at is not None:
            state = "stopped"
        elif item.status == ActionItemStatus.COMPLETED:
            state = "done"  # also when it was archived afterwards
        elif item.status == ActionItemStatus.CANCELLED or item.is_archived:
            state = "stopped"
        else:
            state = "open"
        out.append(Activity(item.id, held_back.key(item.id, item.created_at), " ".join((item.title or "").split())[:MAX_TITLE] or "Activity",
                            item.due_date.isoformat() if item.due_date else None, account.name, state,
                            wanted=item.due_date is not None or not cfg.get("only_due")))
    return out


def _apply_here(db: Session, op: Op) -> None:
    """Through the normal update, so goals, webhooks and the change history see it."""
    from app.api.action_items import update_action_item
    from app.schemas.action_item import ActionItemUpdate

    # completed activities are archived after a while; an open one belongs in the lists again
    change = ActionItemUpdate(status=ActionItemStatus.COMPLETED) if op.kind == "done_here" else ActionItemUpdate(status=ActionItemStatus.OPEN, is_archived=False)
    with event_source("import"):
        update_action_item(op.activity_id, change, db)


# --------------------------------------------------------------------------- settings


def settings() -> Dict[str, Any]:
    cfg = store.load()
    return {"provider": cfg.get("provider"), "target": cfg.get("target"), "include_personal": bool(cfg.get("include_personal")),
            "only_due": bool(cfg.get("only_due")), "started": bool(cfg.get("started")), "last": cfg.get("last"), "links": cfg.get("links") or {}}


def _place(cfg: Dict[str, Any]) -> str:
    """Links belong to one list of one app: choosing another list never changes the tasks of the old one."""
    return f"{cfg['provider']}:{(cfg.get('target') or {}).get('id', '')}"


def configure(changes: Dict[str, Any]) -> None:
    """Another app or list needs a new preview and start."""
    def change(data: Dict[str, Any]) -> None:
        before = (data.get("provider"), (data.get("target") or {}).get("id"))
        if "provider" in changes and changes["provider"] != data.get("provider"):
            data["target"] = {"id": "bublex", "name": "Bublex"} if changes["provider"] == "reminders" else None
        data.update({k: v for k, v in changes.items() if k in ("provider", "target", "include_personal", "only_due", "started")})
        if before != (data.get("provider"), (data.get("target") or {}).get("id")):
            data["started"], data["last"] = False, None
    store.update(change)


def _links(cfg: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    return dict(cfg["links"].get(_place(cfg)) or {})


def _save_link(cfg: Dict[str, Any], op: Op, task: str = "") -> None:
    store.update(lambda d: record(d.setdefault("links", {}).setdefault(_place(cfg), {}), op, task))


def _finish(cfg: Dict[str, Any], result: Dict[str, Any]) -> None:
    """The result belongs to the list it ran for; when another one was chosen meanwhile it is dropped."""
    def change(data: Dict[str, Any]) -> None:
        if data.get("provider") and _place(data) == _place(cfg):
            data["last"] = {**result, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    store.update(change)


def signed_in_again() -> None:
    """A new sign-in: the background sync does not wait any longer."""
    def change(data: Dict[str, Any]) -> None:
        if (data.get("last") or {}).get("kind") in NEEDS_PERSON:
            data["last"] = None
    store.update(change)


def _waits_for_person(last: Optional[Dict[str, Any]]) -> bool:
    """After a sign-in problem one try an hour: it may have been a locked credential store or a permission that was given."""
    if not last or last.get("kind") not in NEEDS_PERSON:
        return False
    return datetime.now(timezone.utc) - datetime.fromisoformat(last["at"]) < timedelta(hours=1)


def forget_missing(db: Session) -> None:
    """Forget the links whose task is gone, so the next sync makes these tasks again. The others keep what was last synced."""
    cfg = settings()
    _ready(cfg)
    links = _links(cfg)
    known = {t.id for t in _tasks(cfg, links)}
    gone = {key: link["task"] for key, link in links.items() if link["task"] not in known}

    def change(data: Dict[str, Any]) -> None:
        kept = data.setdefault("links", {}).setdefault(_place(cfg), {})
        for key, task in gone.items():
            if (kept.get(key) or {}).get("task") == task:
                del kept[key]
    store.update(change)


def _ready(cfg: Dict[str, Any]) -> None:
    if cfg["provider"] not in PROVIDERS or not (cfg["target"] or {}).get("id"):
        raise ConnectionProblem("Choose a task app and a list first (Settings → Connected tools → Tasks).")


# --------------------------------------------------------------------------- preview and run


def _provider(cfg: Dict[str, Any]):
    from app.services import task_providers

    return task_providers.make(cfg["provider"], cfg["target"]["id"])


def _tasks(cfg: Dict[str, Any], links: Dict[str, Dict[str, Any]]) -> List[Task]:
    """The tasks in the app now. Reminders are only known to the Mac app: what it saw missing at the last sync is left out."""
    if cfg["provider"] == "reminders":
        gone = set((cfg["last"] or {}).get("gone") or [])
        return [Task(link["task"], link["done"]) for link in links.values() if link["task"] not in gone]
    return _provider(cfg).tasks(links)


def counts(ops: List[Op]) -> Dict[str, int]:
    kinds = [op.kind for op in ops]
    return {"new": kinds.count("create"), "changed": kinds.count("update"), "ticked_off_there": kinds.count("close"), "opened_there": kinds.count("reopen"),
            "done_here": kinds.count("done_here"), "opened_here": kinds.count("open_here")}


def preview(db: Session) -> Dict[str, Any]:
    """What the next sync would do. Reads the task app, writes nothing. Reminders are only known to the Mac app."""
    cfg = settings()
    _ready(cfg)
    links = _links(cfg)
    here = activities(db, cfg)
    tasks = _tasks(cfg, links)
    ops = plan(here, links, tasks)
    names = {a.key: a for a in here}
    shown = [{"kind": op.kind, "title": names[op.key].title, "due": names[op.key].due, "account": names[op.key].account}
             for op in ops if op.kind in REMOTE + ("done_here", "open_here")]
    known = {t.id for t in tasks}
    return {"counts": counts(ops), "changes": shown[:300], "more": max(0, len(shown) - 300),
            "missing": sum(l["task"] not in known for l in links.values())}


def run(db: Session) -> Dict[str, Any]:
    """One sync with Todoist or Microsoft To Do."""
    if not _running.acquire(blocking=False):
        raise ConnectionProblem("A sync is running.", "limit")
    try:
        cfg = settings()
        _ready(cfg)
        if not cfg["started"]:
            raise ConnectionProblem("Look at the preview and start the sync first (Settings → Connected tools → Tasks).")
        if cfg["provider"] == "reminders":
            raise ConnectionProblem("Reminders are synced by the Bublex Mac app, every five minutes while it runs.")
        try:
            result = _run(db, cfg)
        except ConnectionProblem as problem:
            _finish(cfg, {"error": str(problem), "kind": problem.kind})
            raise
        _finish(cfg, result)
        return result
    finally:
        _running.release()


def _run(db: Session, cfg: Dict[str, Any]) -> Dict[str, Any]:
    provider = _provider(cfg)
    links = _links(cfg)
    ops = plan(activities(db, cfg), links, provider.tasks(links))
    done: List[Op] = []
    failed: List[str] = []
    calls = 0
    for op in ops:
        if op.kind in REMOTE:
            if calls >= MAX_CALLS:
                break
            calls += 1
        try:
            if op.kind in REMOTE and not is_enabled(db, FLAG):
                raise ConnectionProblem("Task sync was switched off.", "off")
            task = provider.apply(op) if op.kind in REMOTE else ""
            if op.kind in ("done_here", "open_here"):
                _apply_here(db, op)
        except ConnectionProblem as problem:
            if problem.kind in ("auth", "forbidden", "offline", "limit", "off"):
                raise  # the rest would fail too; what was done is already recorded
            failed.append(str(problem))
            continue
        except StoreUnreadable:
            raise
        except Exception as exc:  # noqa: BLE001 - one activity must not stop the others
            db.rollback()
            logger.warning("Task sync: activity %s could not be updated (%s)", op.activity_id, type(exc).__name__)
            failed.append(f"Activity {op.activity_id} could not be updated.")
            continue
        _save_link(cfg, op, task or "")  # at once: a crash after this line loses nothing
        done.append(op)
    remote = sum(op.kind in REMOTE for op in ops)
    return {"counts": counts(done), "failed": failed[:10], "failed_count": len(failed), "remaining": max(0, remote - calls)}


def run_scheduled() -> None:
    """Every five minutes in the background. Does nothing while the switch is off or the sync was not started."""
    from app.database import BackgroundSessionLocal

    db = BackgroundSessionLocal()
    try:
        if not is_enabled(db, FLAG):
            return
        cfg = settings()
        if not cfg["started"] or cfg["provider"] in (None, "reminders") or _waits_for_person(cfg["last"]):
            return
        run(db)
    except (ConnectionProblem, StoreUnreadable) as problem:
        logger.warning("Task sync: %s", problem)
    except Exception as exc:  # noqa: BLE001 - never stop the scheduler
        logger.error("Task sync failed (%s)", type(exc).__name__)
    finally:
        db.close()


# --------------------------------------------------------------------------- Reminders, through the Mac app


def reminders_plan(db: Session, tasks: List[Task]) -> Dict[str, Any]:
    """The Mac app sent every reminder of the list: do what concerns Bublex, return what the app has to do."""
    cfg = settings()
    if cfg["provider"] != "reminders" or not cfg["started"]:
        return {"active": False, "list": None, "operations": []}
    ops = plan(activities(db, cfg), _links(cfg), tasks)
    waiting, done = [], []
    for op in ops:
        if op.kind in REMOTE:
            waiting.append(op)
            continue
        try:
            if op.kind in ("done_here", "open_here"):
                _apply_here(db, op)
        except Exception as exc:  # noqa: BLE001 - one activity must not stop the others
            db.rollback()
            logger.warning("Task sync: activity %s could not be updated (%s)", op.activity_id, type(exc).__name__)
            continue
        _save_link(cfg, op)
        done.append(op)
    batch = waiting[:MAX_CALLS]
    there = {t.id for t in tasks}
    gone = [link["task"] for link in _links(settings()).values() if link["task"] not in there]
    _finish(cfg, {"counts": counts(done + batch), "failed": [], "failed_count": 0, "remaining": len(waiting) - len(batch), "gone": gone})
    return {"active": True, "list": cfg["target"]["name"], "operations": [asdict(op) for op in batch]}


def reminders_done(results: List[Dict[str, Any]]) -> None:
    """The Mac app carried these operations out; ``task`` is the reminder."""
    cfg = settings()
    if cfg["provider"] != "reminders":
        return
    fields = set(Op.__dataclass_fields__)
    for r in results:
        op = Op(**{k: v for k, v in r["operation"].items() if k in fields})
        if op.kind in REMOTE:
            _save_link(cfg, op, r["task"])
