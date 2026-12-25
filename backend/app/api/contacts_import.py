"""
Contacts import API (#279)
==========================

Customer contacts from vCards: a ``.vcf`` file, or the Contacts app of the Mac through the Bublex Mac app. Behind the
feature flag ``contacts_import`` (default off, 403 while off). Nothing is sent anywhere and nothing is written back to the
Contacts app. No database change.

    POST   /api/contacts-import/preview   multipart ``file``: what would happen with each contact (writes nothing)
    POST   /api/contacts-import/apply     {"contacts": [...]}: create or update exactly these
    POST   /api/contacts-import/inbox     multipart ``file`` from the Mac app; kept in memory for 30 minutes
    GET    /api/contacts-import/inbox     the same preview for that text; 404 when there is none
    DELETE /api/contacts-import/inbox     forget it
"""
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.features import is_enabled
from app.services import contacts_import as svc

router = APIRouter(prefix="/contacts-import")


class ContactChoice(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    title: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    customer_id: Optional[int] = None  # set = update this contact
    account_ids: List[int] = Field(default_factory=list)
    overwrite: List[Literal["title", "email", "phone", "address"]] = Field(default_factory=list)


class ApplyRequest(BaseModel):
    contacts: List[ContactChoice] = Field(min_length=1, max_length=svc.MAX_CARDS)


def require(db: Session) -> None:
    if not is_enabled(db, svc.FLAG):
        svc.inbox.clear()
        raise HTTPException(status_code=403, detail="The contacts import is switched off (Settings → Admin → Features).")


def preview_text(db: Session, text: str):
    require(db)
    try:
        return svc.preview(db, text)
    except svc.ContactsError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


def apply_choices(db: Session, contacts: List[ContactChoice]):
    require(db)
    try:
        return svc.apply(db, [c.model_dump() for c in contacts])
    except svc.ContactsError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc))


def _decode(data: bytes) -> str:
    try:
        return svc.decode(data)
    except svc.ContactsError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.post("/preview")
def preview_contacts(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """What an import of this vCard file would do. Writes nothing."""
    require(db)
    return preview_text(db, _decode(file.file.read(svc.MAX_BYTES + 1)))


@router.post("/apply")
def apply_contacts(body: ApplyRequest, db: Session = Depends(get_db)):
    """Create or update exactly the contacts in the request."""
    return apply_choices(db, body.contacts)


@router.post("/inbox", status_code=201)
def put_inbox(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Contacts handed over by the Mac app, kept in memory until they are imported or 30 minutes have passed."""
    require(db)
    text = _decode(file.file.read(svc.MAX_BYTES + 1))
    counts = preview_text(db, text)["counts"]
    svc.inbox.put(text)
    return {"counts": counts}


@router.get("/inbox")
def get_inbox(db: Session = Depends(get_db)):
    """The preview of the contacts the Mac app handed over."""
    require(db)
    text = svc.inbox.peek()
    if text is None:
        raise HTTPException(status_code=404, detail="No contacts are waiting. Send them from the Bublex menu of the Mac app.")
    return preview_text(db, text)


@router.delete("/inbox", status_code=204)
def clear_inbox(db: Session = Depends(get_db)):
    """Forget the contacts the Mac app handed over."""
    svc.inbox.clear()
