"""
Prompt library API
==================

    GET    /api/prompts/system            System prompts with defaults and overwritten flag
    GET    /api/prompts/applications      Application areas, placeholders, built-in prompts
    GET    /api/prompts?application=      Custom prompts
    POST   /api/prompts                   Create
    PUT    /api/prompts/{id}              Update
    POST   /api/prompts/{id}/duplicate    Copy, or add a language variant
    DELETE /api/prompts/{id}              Delete a custom prompt
    GET    /api/prompts/assignments       Which prompt each application area uses
    PUT    /api/prompts/assignments/{app} Assign a prompt ({prompt_id} or null = built-in)
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import prompt_library as lib
from app.database import get_db
from app.features import is_enabled

router = APIRouter()


class PromptCreate(BaseModel):
    name: str
    application: str
    language: Optional[str] = None
    model_hint: Optional[str] = None
    description: Optional[str] = None
    body: str


class PromptUpdate(BaseModel):
    name: Optional[str] = None
    language: Optional[str] = None
    model_hint: Optional[str] = None
    description: Optional[str] = None
    body: Optional[str] = None


class PromptDuplicate(BaseModel):
    name: Optional[str] = None
    language: Optional[str] = None


def _require_enabled(db: Session) -> None:
    if not is_enabled(db, "prompt_management"):
        raise HTTPException(status_code=403, detail="Prompt management is disabled in Settings → Admin")


@router.get("/prompts/system")
def list_system_prompts(db: Session = Depends(get_db)):
    """System (built-in) prompts with their shipped defaults and an ``overwritten`` flag."""
    return lib.system_prompts(db)


@router.get("/prompts/applications")
def list_applications(db: Session = Depends(get_db)):
    builtin = {b["application"]: b["variants"] for b in lib.builtin_prompts(db)}
    return [
        {
            "key": a.key, "label": a.label, "description": a.description,
            "languages": a.languages, "placeholders": list(a.placeholders),
            "builtin": builtin[a.key],
        }
        for a in lib.APPLICATIONS
    ]


class AssignmentUpdate(BaseModel):
    prompt_id: Optional[int] = None  # null = built-in default


@router.get("/prompts/assignments")
def list_assignments(db: Session = Depends(get_db)):
    try:
        return lib.list_assignments(db)
    except Exception:  # tables missing until migration 0004 is applied
        db.rollback()
        return [{"application": a.key, "label": a.label, "prompt_id": None, "prompt_name": None, "source": "builtin"} for a in lib.APPLICATIONS]


@router.put("/prompts/assignments/{application}")
def assign_prompt(application: str, payload: AssignmentUpdate, db: Session = Depends(get_db)):
    _require_enabled(db)
    try:
        lib.set_assignment(db, application, payload.prompt_id)
    except lib.PromptError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return next(a for a in lib.list_assignments(db) if a["application"] == application)


@router.get("/prompts")
def list_prompts(application: Optional[str] = None, db: Session = Depends(get_db)):
    try:
        return lib.list_prompts(db, application)
    except Exception:  # table missing until migration 0003 is applied
        db.rollback()
        return []


@router.post("/prompts", status_code=201)
def create_prompt(payload: PromptCreate, db: Session = Depends(get_db)):
    _require_enabled(db)
    try:
        return lib.create_prompt(db, payload.model_dump())
    except lib.PromptError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.put("/prompts/{prompt_id}")
def update_prompt(prompt_id: int, payload: PromptUpdate, db: Session = Depends(get_db)):
    _require_enabled(db)
    try:
        updated = lib.update_prompt(db, prompt_id, payload.model_dump(exclude_unset=True))
    except lib.PromptError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if updated is None:
        raise HTTPException(status_code=404, detail="Prompt not found")
    return updated


@router.post("/prompts/{prompt_id}/duplicate", status_code=201)
def duplicate_prompt(prompt_id: int, payload: PromptDuplicate, db: Session = Depends(get_db)):
    _require_enabled(db)
    try:
        copy = lib.duplicate_prompt(db, prompt_id, payload.name, payload.language)
    except lib.PromptError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if copy is None:
        raise HTTPException(status_code=404, detail="Prompt not found")
    return copy


@router.delete("/prompts/{prompt_id}", status_code=204)
def delete_prompt(prompt_id: int, db: Session = Depends(get_db)):
    _require_enabled(db)
    if not lib.delete_prompt(db, prompt_id):
        raise HTTPException(status_code=404, detail="Prompt not found")
