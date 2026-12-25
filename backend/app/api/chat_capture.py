"""
Chat capture API (#275)
=======================

A Slack or Teams chat as a note: pasted text, or the link of a message. Behind the feature flag ``chat_capture`` (default
off, 403 while off). Pasted text stays here; a link asks Slack or Microsoft for that thread and nothing else. No database
change.

    GET    /api/chat-capture               which services are connected (never a token)
    PUT    /api/chat-capture/slack-token   {"token"}, checked with Slack first      DELETE removes it
    POST   /api/chat-capture/preview       {"input"}: the note it would make; writes nothing
    POST   /api/chat-capture/import        {"input", "account_id", "title", ...}: makes the note;
                                           a link also needs "confirm" of the preview, 409 when the thread changed since
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.microsoft_signin import as_http
from app.database import get_db
from app.features import is_enabled
from app.services import chat_capture as svc
from app.services.connections import microsoft, store
from app.services.connections.http import ConnectionProblem

router = APIRouter(prefix="/chat-capture")


class ChatIn(BaseModel):
    input: str = Field(min_length=1, max_length=2 * svc.MAX_CHARS, description="Text of a chat, or the link of a Slack or Teams message")


class ChatImportIn(ChatIn):
    account_id: Optional[int] = None
    title: str = Field("", max_length=500)
    person_ids: List[int] = Field(default_factory=list)
    customer_ids: List[int] = Field(default_factory=list)
    is_sensitive: bool = False
    with_customer: bool = False
    allow_duplicate: bool = False
    confirm: str = Field("", max_length=40, description="The code of the preview; needed for a link")


class SlackTokenIn(BaseModel):
    token: str = Field(min_length=10, max_length=500)


def require(db: Session) -> None:
    if not is_enabled(db, svc.FLAG):
        raise HTTPException(status_code=403, detail="Chats are switched off (Settings → Connected tools).")


def preview_chat(db: Session, value: str):
    require(db)
    try:
        return svc.preview(db, value)
    except ConnectionProblem as problem:
        raise as_http(problem)


def import_chat(db: Session, body: ChatImportIn):
    require(db)
    fields = body.model_dump()
    try:
        return svc.save(db, fields.pop("input"), **fields)
    except ConnectionProblem as problem:
        raise as_http(problem)


@router.get("")
def chat_status(db: Session = Depends(get_db)):
    require(db)
    return {"slack": store.has_token(svc.SLACK_TOKEN), "teams": microsoft.status(svc.FLAG)["signed_in"]}


@router.put("/slack-token")
def set_slack_token(body: SlackTokenIn, db: Session = Depends(get_db)):
    require(db)
    token = body.token.strip()
    try:
        team = svc.check_slack(token)
    except ConnectionProblem as problem:
        raise as_http(problem)
    store.set_token(svc.SLACK_TOKEN, token)
    return {"slack": True, "workspace": team}


@router.delete("/slack-token", status_code=204)
def delete_slack_token(db: Session = Depends(get_db)):
    """Works while the switch is off too."""
    store.delete_token(svc.SLACK_TOKEN)


@router.post("/preview")
def post_preview(body: ChatIn, db: Session = Depends(get_db)):
    return preview_chat(db, body.input)


@router.post("/import", status_code=201)
def post_import(body: ChatImportIn, db: Session = Depends(get_db)):
    return import_chat(db, body)
