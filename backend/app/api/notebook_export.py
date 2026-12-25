"""
Notebook export API (#280)
==========================

One note or the notes of an account as sources in NotebookLM, or as a Markdown file. Behind the feature flag
``notebook_export`` (default off, 403 while off). Sensitive and archived notes are never part of it. No database change.

    GET    /api/notebook                  signed in or not, the last notebook (never a token)
    POST   /api/notebook/sign-in          {"client_id", "client_secret"}: the Google page to open      DELETE signs out
    GET    /api/notebook/notebooks        the person's own notebooks      POST {"name"} makes one
    POST   /api/notebook/preview          the exact text, which notes are in it, and the ``confirm`` code
    POST   /api/notebook/send             the same request with ``confirm``; 409 when the notes changed since
    POST   /api/notebook/file             the same text as a Markdown file, without Google
"""
import re
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.microsoft_signin import as_http
from app.database import get_db
from app.features import is_enabled
from app.services import notebook_export as svc
from app.services.connections import google
from app.services.connections.http import ConnectionProblem

router = APIRouter(prefix="/notebook")


class SignInIn(BaseModel):
    client_id: str = Field(max_length=200)
    client_secret: str = Field("", max_length=200)


class NotebookIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class WhatIn(BaseModel):
    account_id: Optional[int] = None
    note_id: Optional[int] = None
    exclude: List[int] = Field(default_factory=list, description="Notes of the account to leave out")
    notebook: Optional[str] = Field(None, max_length=200)
    again: bool = Field(False, description="Also notes this notebook already has unchanged")

    def what(self) -> Dict[str, Any]:
        return {"account_id": self.account_id, "note_id": self.note_id, "exclude": self.exclude}


class SendIn(WhatIn):
    confirm: str = Field(max_length=40)


def _run(db: Session, fn):
    if not is_enabled(db, svc.FLAG):
        raise HTTPException(status_code=403, detail="NotebookLM is switched off (Settings → Connected tools).")
    try:
        return fn()
    except ConnectionProblem as problem:
        if problem.kind == "changed":
            raise HTTPException(status_code=409, detail=str(problem))
        raise as_http(problem)


def preview_export(db: Session, body: WhatIn, with_text: bool = True) -> Dict[str, Any]:
    def build():
        plan = svc.plan(db, notebook=body.notebook, again=body.again, **body.what())
        return {
            "name": plan.name, "confirm": plan.confirm, "sensitive_left_out": plan.sensitive, "archived_left_out": plan.archived,
            "notes": [{"id": p.note_id, "title": p.title, "sent": p.sent} for p in plan.pieces],
            "sources": [{"title": s.title, "bytes": len(s.text.encode("utf-8")), **({"text": s.text} if with_text else {})} for s in plan.sources],
        }
    return _run(db, build)


def send_export(db: Session, body: SendIn) -> Dict[str, Any]:
    return _run(db, lambda: svc.send(db, notebook=body.notebook or "", confirm=body.confirm, again=body.again, **body.what()))


def list_notebooks(db: Session) -> List[Dict[str, str]]:
    return _run(db, svc.notebooks)


@router.get("")
def notebook_status(db: Session = Depends(get_db)):
    return _run(db, lambda: {**google.status(), "last_notebook": (svc.settings.load().get("last") or {}).get("notebook")})


@router.post("/sign-in")
def notebook_sign_in(body: SignInIn, db: Session = Depends(get_db)):
    return _run(db, lambda: google.start(body.client_id, body.client_secret))


@router.delete("/sign-in", status_code=204)
def notebook_sign_out(db: Session = Depends(get_db)):
    """Works while the switch is off too."""
    google.sign_out()


@router.get("/notebooks")
def get_notebooks(db: Session = Depends(get_db)):
    return list_notebooks(db)


@router.post("/notebooks", status_code=201)
def post_notebook(body: NotebookIn, db: Session = Depends(get_db)):
    return _run(db, lambda: svc.create_notebook(body.name))


@router.post("/preview")
def post_preview(body: WhatIn, db: Session = Depends(get_db)):
    return preview_export(db, body)


@router.post("/send")
def post_send(body: SendIn, db: Session = Depends(get_db)):
    return send_export(db, body)


@router.post("/file")
def post_file(body: WhatIn, db: Session = Depends(get_db)):
    text = _run(db, lambda: svc.as_file(db, **body.what()))
    name = re.sub(r"[^A-Za-z0-9]+", "-", text.split("\n", 1)[0]).strip("-")[:60] or "notes"
    return Response(content=text.encode("utf-8"), media_type="text/markdown; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{name}.md"'})
