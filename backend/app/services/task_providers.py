"""
Todoist and Microsoft To Do for the task sync (#276)
====================================================

Each provider lists the lists, reads the tasks of one list and carries out one operation of ``task_sync.plan``. There is no
code path that deletes a task or a list, and an update never touches the notes, where people write their own text.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import quote

from app.services.connections import microsoft, store
from app.services.connections.http import ConnectionProblem, call
from app.services.task_sync import Op, Task

TOKEN = "todoist"
MAX_PAGES = 50


class Todoist:
    HOST = "api.todoist.com"

    def __init__(self, target: str = "", token: Optional[str] = None) -> None:
        self.target = target
        self.token = token

    def _call(self, method: str, path: str, **kwargs: Any) -> Any:
        token = self.token or store.get_token(TOKEN)
        if not token:
            raise ConnectionProblem("Enter your Todoist token first (Settings → Connected tools → Tasks).", "auth")
        return call("Todoist", method, f"https://{self.HOST}/api/v1{path}", hosts=[self.HOST], headers={"Authorization": f"Bearer {token}"}, **kwargs)

    def _all(self, path: str, params: Dict[str, Any]) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        cursor = None
        for _ in range(MAX_PAGES):
            page = self._call("GET", path, params={**params, "limit": 200, **({"cursor": cursor} if cursor else {})}) or {}
            rows += page.get("results") or page.get("items") or []
            cursor = page.get("next_cursor")
            if not cursor:
                return rows
        raise ConnectionProblem("Todoist: this project has too many tasks. Choose an own project for Bublex.")

    def lists(self) -> List[Dict[str, str]]:
        return [{"id": str(p["id"]), "name": p.get("name") or ""} for p in self._all("/projects", {})]

    def create_list(self, name: str) -> Dict[str, str]:
        made = self._call("POST", "/projects", json={"name": name})
        return {"id": str(made["id"]), "name": made.get("name") or name}

    def tasks(self, links: Dict[str, Dict[str, Any]]) -> List[Task]:
        """Open tasks of the project, and of the linked ones that are gone from it those that were completed."""
        found = [Task(str(t["id"]), False, t.get("description") or "") for t in self._all("/tasks", {"project_id": self.target})]
        open_ids = {t.id for t in found}
        gone = {link["task"] for link in links.values()} - open_ids
        if gone:
            # Todoist answers for three months at most; an older completion was read by an earlier sync. A task that this
            # sync closed itself stays "done" in its link, so it needs no answer either.
            now = datetime.now(timezone.utc)
            rows = self._all("/tasks/completed/by_completion_date", {
                "since": (now - timedelta(days=85)).strftime("%Y-%m-%dT%H:%M:%SZ"), "until": (now + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")})
            completed = {str(t["id"]) for t in rows} | {link["task"] for link in links.values() if link["done"]}
            found += [Task(task, True) for task in gone & completed]
        return found

    def apply(self, op: Op) -> str:
        if op.kind == "create":
            body = {"content": op.title, "description": op.notes, "project_id": self.target, **({"due_date": op.due} if op.due else {})}
            return str(self._call("POST", "/tasks", json=body)["id"])
        task = quote(op.task, safe="")
        if op.kind == "update":
            self._call("POST", f"/tasks/{task}", json={"content": op.title, **({"due_date": op.due} if op.due else {"due_string": "no date"})})
        else:
            self._call("POST", f"/tasks/{task}/{op.kind}")
        return op.task


class MicrosoftToDo:
    def __init__(self, target: str = "") -> None:
        self.target = target

    def _call(self, method: str, path: str, **kwargs: Any) -> Any:
        return microsoft.graph("task_sync", method, path, **kwargs)

    def _all(self, path: str, params: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        for _ in range(MAX_PAGES):
            page = self._call("GET", path, params=params) or {}
            rows += page.get("value") or []
            path, params = page.get("@odata.nextLink"), None
            if not path:
                return rows
        raise ConnectionProblem("Microsoft To Do: this list has too many tasks. Choose an own list for Bublex.")

    def lists(self) -> List[Dict[str, str]]:
        return [{"id": t["id"], "name": t.get("displayName") or ""} for t in self._all("/me/todo/lists")]

    def create_list(self, name: str) -> Dict[str, str]:
        made = self._call("POST", "/me/todo/lists", json={"displayName": name})
        return {"id": made["id"], "name": made.get("displayName") or name}

    @property
    def _path(self) -> str:
        return f"/me/todo/lists/{quote(self.target, safe='')}/tasks"

    def tasks(self, links: Dict[str, Dict[str, Any]]) -> List[Task]:
        return [Task(t["id"], t.get("status") == "completed", (t.get("body") or {}).get("content") or "") for t in self._all(self._path)]

    def apply(self, op: Op) -> str:
        text = {"title": op.title, "dueDateTime": {"dateTime": f"{op.due}T00:00:00", "timeZone": "UTC"} if op.due else None}
        if op.kind == "create":
            body = {"title": op.title, "body": {"content": op.notes, "contentType": "text"}, **({"dueDateTime": text["dueDateTime"]} if op.due else {})}
            return self._call("POST", self._path, json=body)["id"]
        change = text if op.kind == "update" else {"status": "completed" if op.kind == "close" else "notStarted"}
        self._call("PATCH", f"{self._path}/{quote(op.task, safe='')}", json=change)
        return op.task


def make(provider: str, target: str = ""):
    if provider == "todoist":
        return Todoist(target)
    if provider == "microsoft":
        return MicrosoftToDo(target)
    raise ConnectionProblem("This task app has no lists to choose from here.")
