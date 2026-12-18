"""
What the AI side is doing that the user can stop
================================================

One list for the AI indicator in the dock, ``GET /api/index/activity`` and the MCP tools: every AI task that runs
right now and can be stopped, each once, with an id.

* ``call:<n>``: one model request a page (or an MCP client) is waiting for: a summary, a rewrite, a chat answer, a
  brief, a Bubbler turn, a model download. Stopping it closes the connection to the model (``ai_activity.cancel``);
  the waiting request answers 499 ``ai_stopped`` and saves nothing.
* ``job:goal_review`` / ``job:goal_check``: the year review and the year check of the goals. The model call that is
  on its way is ended and no further one is made; what was found until then is kept.
* ``job:reindex``: the full re-embed job. It ends after the note it is working on.
* ``job:index_queue``: notes waiting for the search index. The waiting notes are dropped from the queue (the note
  being indexed finishes); they stay marked as waiting and are indexed after the next start or with
  "Reindex missing".

A model request that belongs to a job is not listed on its own: stopping it stops the job.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.services import ai_activity

JOB_TITLES = {
    "goal_review": "Goals: year review",
    "goal_check": "Goals: year check",
    "reindex": "Re-embedding",
    "index_queue": "Search index",
}


def stop_id(entry: Dict[str, Any]) -> Optional[str]:
    """The task a running model request (an entry of ``ai_activity.snapshot()``) is stopped with, or None."""
    if entry.get("job") in JOB_TITLES:
        return f"job:{entry['job']}"
    return f"call:{entry['id']}" if entry.get("stoppable") else None


def _running_jobs() -> List[str]:
    from app.services import goal_matching, goal_review, reindex_job
    from app.services.embedding_queue import embedding_queue

    jobs = []
    if goal_review.is_running():
        jobs.append("goal_review")
    if goal_matching.scan_status().get("running"):
        jobs.append("goal_check")
    if reindex_job.is_running():
        jobs.append("reindex")
    stats = embedding_queue.stats()
    if stats["queued"] + stats["retrying"] > 0:
        jobs.append("index_queue")
    return jobs


def tasks(snapshot: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """``[{id, title, kind}]``: every task that can be stopped right now. ``kind`` is ``job`` or ``call``."""
    snapshot = snapshot or ai_activity.snapshot()
    out = [{"id": f"job:{job}", "title": JOB_TITLES[job], "kind": "job"} for job in _running_jobs()]
    for entry in snapshot["active"]:
        if entry.get("job") in JOB_TITLES or not entry.get("stoppable"):
            continue
        out.append({"id": f"call:{entry['id']}", "title": entry["title"], "kind": "call"})
    return out


def _stop_job(db: Session, job: str) -> bool:
    from app.services import goal_matching, goal_review, reindex_job
    from app.services.embedding_queue import embedding_queue

    if job == "goal_review":
        return goal_review.stop(db) is not None
    if job == "goal_check":
        return goal_matching.stop_scan()
    if job == "reindex":
        return reindex_job.stop()
    if job == "index_queue":
        return embedding_queue.clear_waiting() > 0
    return False


def stop(db: Session, task_id: Optional[str] = None, request_id: Optional[str] = None) -> List[str]:
    """Stop one task (``task_id``: ``call:<n>`` or ``job:<name>``), the model requests of one HTTP request
    (``request_id``, the browser's ``X-AI-Request-Id``), or with neither everything. Returns the titles of what was
    stopped (empty when it had already ended). Raises ValueError for an id that is not a task id."""
    stopped: List[str] = []
    if request_id:
        return [entry["title"] for entry in ai_activity.cancel(request_id=request_id)]
    if task_id:
        kind, _, value = task_id.partition(":")
        if kind == "job" and value in JOB_TITLES:
            return [JOB_TITLES[value]] if _stop_job(db, value) else []
        if kind == "call" and value.isdigit():
            hit = ai_activity.cancel(activity_id=int(value))
            for entry in hit:
                if entry.get("job") in JOB_TITLES:  # a job's model call: the job ends with it
                    _stop_job(db, entry["job"])
            return [entry["title"] for entry in hit]
        raise ValueError("task id must look like call:12 or job:goal_review")
    for job in _running_jobs():
        if _stop_job(db, job):
            stopped.append(JOB_TITLES[job])
    for entry in ai_activity.cancel(everything=True):
        if entry.get("job") not in JOB_TITLES:
            stopped.append(entry["title"])
    return list(dict.fromkeys(stopped))
