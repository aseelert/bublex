"""
Opportunities & Links API Endpoints
====================================

REST API endpoints for managing Salesforce Opportunities and external links.
Opportunities are rows of the ``opportunities`` table addressed by a stable integer id;
the old positional ``account_id:index`` form is still accepted in URLs for one release.

Endpoints:
    GET    /api/opportunities           - List all opportunities/links across accounts
    GET    /api/opportunities/{id}      - Get single opportunity details
    POST   /api/opportunities           - Create new opportunity/link
    PUT    /api/opportunities/{id}      - Update opportunity/link (also note_ids and action_item_ids, each replaces the list;
                                          add_note_ids / remove_note_ids change single notes and leave the others)
    DELETE /api/opportunities/{id}      - Delete opportunity/link
    POST   /api/opportunities/{id}/archive - Archive opportunity/link
    POST   /api/opportunities/{id}/unarchive - Unarchive opportunity/link
    POST   /api/opportunities/{id}/checked - Set last_checked to today
    GET    /api/opportunities/summary   - Pipeline totals (per stage / outcome)

Query Parameters (GET /api/opportunities):
    - account_id: Filter by account
    - search: Search in title or link
    - is_salesforce: Filter by Salesforce opportunities only
    - archived: Include archived items
    - stage / outcome: Filter by pipeline stage or closed outcome
    - stale_days: Only items not checked within N days (or never)

Response Includes:
    - Opportunity fields (id, title, link, note_ids, action_item_ids, account info)
    - Account details (name, color, icon)
    - Note count and details
"""
from datetime import date, timedelta
from typing import Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models.account import (
    Account as AccountModel,
    OPPORTUNITY_OUTCOMES,
    OPPORTUNITY_STAGES,
)
from app.models.action_item import ActionItem as ActionItemModel
from app.models.note import Note as NoteModel
from app.models.opportunity import (
    Opportunity as OpportunityModel,
    OpportunityActionItem as OpportunityActionItemModel,
    OpportunityNote as OpportunityNoteModel,
)
from pydantic import BaseModel, Field, field_validator, model_validator

from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts

router = APIRouter()


def _norm_stage(v):
    if v in (None, ""):
        return None
    v = v.strip().lower()
    if v not in OPPORTUNITY_STAGES:
        raise ValueError(f"stage must be one of {', '.join(OPPORTUNITY_STAGES)}")
    return v


def _norm_outcome(v):
    if v in (None, ""):
        return None
    v = v.strip().lower()
    if v not in OPPORTUNITY_OUTCOMES:
        raise ValueError("outcome must be 'won' or 'lost'")
    return v


def _norm_currency(v):
    if v in (None, ""):
        return None
    return v.strip().upper()[:3] or None


def _norm_date(v):
    if v in (None, ""):
        return None
    try:
        return date.fromisoformat(v.strip()[:10]).isoformat()
    except ValueError:
        raise ValueError("last_checked must be an ISO date (YYYY-MM-DD)")


MAX_LINK = 20_000  # shared documents have links with long tokens; SQLite does not enforce the String(2000) of the column


class OpportunityPipelineFields(BaseModel):
    """Optional pipeline details; every field may be omitted (plain link entries)."""
    amount: Optional[float] = Field(None, ge=0)
    currency: Optional[str] = Field(None, max_length=3)
    stage: Optional[str] = None
    outcome: Optional[str] = None
    last_checked: Optional[str] = None  # ISO date (YYYY-MM-DD)

    _v_currency = field_validator("currency")(classmethod(lambda cls, v: _norm_currency(v)))
    _v_stage = field_validator("stage")(classmethod(lambda cls, v: _norm_stage(v)))
    _v_outcome = field_validator("outcome")(classmethod(lambda cls, v: _norm_outcome(v)))
    _v_date = field_validator("last_checked")(classmethod(lambda cls, v: _norm_date(v)))

    @model_validator(mode="after")
    def _outcome_needs_closed(self):
        if self.outcome and self.stage != "closed":
            raise ValueError("outcome is only allowed when stage is 'closed'")
        return self


class OpportunityBase(OpportunityPipelineFields):
    title: str = Field(..., min_length=1, max_length=500)
    link: str = Field(..., min_length=1, max_length=MAX_LINK)
    account_id: int
    note_ids: List[int] = Field(default_factory=list)
    archived: bool = False


class OpportunityCreate(OpportunityBase):
    pass


class OpportunityUpdate(BaseModel):
    """Partial update. Pipeline fields explicitly sent as null/"" are cleared."""
    title: Optional[str] = Field(None, min_length=1, max_length=500)
    link: Optional[str] = Field(None, min_length=1, max_length=MAX_LINK)
    account_id: Optional[int] = None
    note_ids: Optional[List[int]] = None
    # Link or unlink single notes: two windows that each change their own note do not undo each other
    add_note_ids: List[int] = Field(default_factory=list)
    remove_note_ids: List[int] = Field(default_factory=list)
    # Activities linked to the opportunity (e.g. the next step added in the pipeline review); replaces the list
    action_item_ids: Optional[List[int]] = None
    archived: Optional[bool] = None
    amount: Optional[float] = Field(None, ge=0)
    currency: Optional[str] = Field(None, max_length=3)
    stage: Optional[str] = None
    outcome: Optional[str] = None
    last_checked: Optional[str] = None

    _v_currency = field_validator("currency")(classmethod(lambda cls, v: _norm_currency(v)))
    _v_stage = field_validator("stage")(classmethod(lambda cls, v: _norm_stage(v)))
    _v_outcome = field_validator("outcome")(classmethod(lambda cls, v: _norm_outcome(v)))
    _v_date = field_validator("last_checked")(classmethod(lambda cls, v: _norm_date(v)))



class OpportunityResponse(OpportunityBase):
    id: int  # Stable row id (the old "account_id:index" form is still accepted in URLs)
    account_name: str
    account_color: Optional[str] = None
    account_icon: Optional[str] = None
    notes_count: int
    is_salesforce: bool
    sf_id: Optional[str] = None
    action_item_ids: List[int] = Field(default_factory=list)

    class Config:
        from_attributes = True


def is_salesforce_link(link: str) -> bool:
    """Check if a link is a Salesforce opportunity."""
    link_lower = link.lower()
    return any(domain in link_lower for domain in [
        'lightning.force.com',
        'salesforce.com',
        'my.salesforce.com',
        '.force.com'
    ])


def _build_response(opp: OpportunityModel) -> OpportunityResponse:
    account = opp.account
    note_ids = opp.note_ids
    return OpportunityResponse(
        id=opp.id,
        title=opp.title,
        link=opp.link,
        account_id=opp.account_id,
        account_name=account.name,
        account_color=account.color,
        account_icon=account.icon_name,
        note_ids=note_ids,
        notes_count=len(note_ids),
        action_item_ids=opp.action_item_ids,
        is_salesforce=is_salesforce_link(opp.link),
        sf_id=opp.sf_id,
        archived=bool(opp.archived),
        amount=opp.amount,
        currency=opp.currency,
        stage=opp.stage,
        outcome=opp.outcome,
        last_checked=opp.last_checked.isoformat() if opp.last_checked else None,
    )


def find_opportunity(db: Session, ref) -> Optional[OpportunityModel]:
    """Opportunity for a stable integer id (int or digit string); None when it does not exist.

    The legacy positional form ``"<account_id>:<index>"`` is still accepted for one release
    (the index counts the account's opportunities in order). Raises ValueError for anything else.
    """
    if isinstance(ref, int) and not isinstance(ref, bool):
        return db.get(OpportunityModel, ref)
    text_ref = str(ref).strip()
    if text_ref.isdigit():
        return db.get(OpportunityModel, int(text_ref))
    parts = text_ref.split(":")
    if len(parts) == 2 and all(p.isdigit() for p in parts):
        account_id, index = int(parts[0]), int(parts[1])
        rows = (
            db.query(OpportunityModel)
            .filter(OpportunityModel.account_id == account_id)
            .order_by(OpportunityModel.position, OpportunityModel.id)
            .all()
        )
        return rows[index] if index < len(rows) else None
    raise ValueError("opportunity id must be an integer (see list opportunities)")


def _get_or_404(db: Session, opportunity_id: str) -> OpportunityModel:
    try:
        opp = find_opportunity(db, opportunity_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid opportunity ID format")
    if not opp:
        raise HTTPException(status_code=404, detail="Opportunity not found")
    return opp


def _check_notes(db: Session, note_ids: List[int]) -> List[int]:
    wanted = list(dict.fromkeys(note_ids))
    found = {row[0] for row in db.query(NoteModel.id).filter(NoteModel.id.in_(wanted))} if wanted else set()
    missing = [i for i in wanted if i not in found]
    if missing:
        raise HTTPException(status_code=422, detail=f"Unknown note ids: {missing}")
    return wanted


def _next_position(db: Session, account_id: int) -> int:
    top = db.query(func.max(OpportunityModel.position)).filter(OpportunityModel.account_id == account_id).scalar()
    return 0 if top is None else top + 1


def purge_note_refs(db: Session, note_id: int) -> int:
    """Remove a deleted note from every opportunity; returns how many references went."""
    return db.query(OpportunityNoteModel).filter(OpportunityNoteModel.note_id == note_id).delete(synchronize_session=False)


def purge_action_item_refs(db: Session, action_item_id: int) -> int:
    """Remove a deleted action item from every opportunity; returns how many references went."""
    return (
        db.query(OpportunityActionItemModel)
        .filter(OpportunityActionItemModel.action_item_id == action_item_id)
        .delete(synchronize_session=False)
    )


def purge_account_refs(db: Session, account_id: int) -> int:
    """Remove the notes and activities of an account from every opportunity, on any account.

    Deleting an account cascades through the ORM to its notes and activities, which knows
    nothing about the opportunity join rows (they have no relationship to Note/ActionItem).
    A deal on ANOTHER account may link them, so purge the rows explicitly, before the delete,
    so nothing dangles with SQLite foreign keys off and nothing violates them with FKs on.
    """
    removed = (
        db.query(OpportunityNoteModel)
        .filter(OpportunityNoteModel.note_id.in_(select(NoteModel.id).where(NoteModel.account_id == account_id)))
        .delete(synchronize_session=False)
    )
    removed += (
        db.query(OpportunityActionItemModel)
        .filter(
            OpportunityActionItemModel.action_item_id.in_(
                select(ActionItemModel.id).where(ActionItemModel.account_id == account_id)
            )
        )
        .delete(synchronize_session=False)
    )
    # the loaded opportunities (and their selectin-loaded link lists) are stale now
    db.expire_all()
    return removed


def _is_stale(opp: dict, stale_days: int) -> bool:
    last = opp.get("last_checked")
    if not last:
        return True
    try:
        return date.fromisoformat(last) < date.today() - timedelta(days=stale_days)
    except ValueError:
        return True


def is_stale(opp: dict, stale_days: int) -> bool:
    """True when ``last_checked`` is missing or older than ``stale_days`` days (shared with the Today digest)."""
    return _is_stale(opp, stale_days)


def pipeline_summary(db: Session, account_id: Optional[int] = None, stale_days: int = 14, include_private: bool = False) -> dict:
    """Pipeline totals over non-archived Salesforce-style entries that have a stage.

    Returns per-stage and per-outcome count/amount, the open pipeline total and
    the number of stale entries. Amounts are summed per currency (no FX).
    Entries without any pipeline data are counted in ``untracked``.
    """
    query = db.query(OpportunityModel).filter(OpportunityModel.archived.is_(False))
    if account_id:
        query = query.filter(OpportunityModel.account_id == account_id)
    else:  # deals of archived accounts (and, unless include_private, personal accounts) are not part of the pipeline
        query = exclude_personal_accounts(exclude_archived_accounts(query, OpportunityModel.account_id), OpportunityModel.account_id, include_private)

    by_stage: Dict[str, dict] = {s: {"count": 0, "amount": {}} for s in OPPORTUNITY_STAGES}
    outcomes: Dict[str, dict] = {o: {"count": 0, "amount": {}} for o in OPPORTUNITY_OUTCOMES}
    open_total: Dict[str, float] = {}
    open_count = untracked = stale = 0

    def add(bucket: dict, opp: dict):
        bucket["count"] += 1
        if opp.get("amount") is not None:
            cur = opp.get("currency") or "EUR"
            bucket["amount"][cur] = bucket["amount"].get(cur, 0) + opp["amount"]

    for row in query.all():
        opp = row.to_dict()
        stage = opp.get("stage")
        if not stage:
            untracked += 1
            continue
        add(by_stage[stage], opp)
        if stage == "closed":
            if opp.get("outcome"):
                add(outcomes[opp["outcome"]], opp)
        else:
            open_count += 1
            if opp.get("amount") is not None:
                cur = opp.get("currency") or "EUR"
                open_total[cur] = open_total.get(cur, 0) + opp["amount"]
            if _is_stale(opp, stale_days):
                stale += 1

    return {
        "by_stage": by_stage,
        "outcomes": outcomes,
        "open": {"count": open_count, "amount": open_total},
        "stale": stale,
        "stale_days": stale_days,
        "untracked": untracked,
    }


@router.get("/opportunities/summary")
def opportunities_summary(
    account_id: Optional[int] = None,
    stale_days: int = Query(14, ge=1),
    include_private: bool = Query(False, description="Also count deals of personal accounts (left out by default)"),
    db: Session = Depends(get_db),
):
    """Pipeline totals per stage/outcome; see ``pipeline_summary``."""
    return pipeline_summary(db, account_id, stale_days, include_private)


@router.get("/opportunities", response_model=List[OpportunityResponse])
def list_opportunities(
    account_id: Optional[int] = None,
    search: Optional[str] = None,
    is_salesforce: Optional[bool] = None,
    archived: bool = False,
    include_archived_accounts: bool = False,
    include_private: bool = Query(False, description="Also deals of personal accounts when no account_id is given"),
    stage: Optional[str] = None,
    outcome: Optional[str] = None,
    stale_days: Optional[int] = Query(None, ge=1),
    skip: int = 0,
    limit: int = 1000,
    sort_by: Optional[str] = Query(None, regex="^(title|account|type|notes|stage|amount|checked)$"),
    sort_direction: Optional[str] = Query(None, regex="^(asc|desc)$"),
    db: Session = Depends(get_db),
):
    """List all opportunities/links across accounts with filtering and sorting."""
    # archived=True shows ONLY archived items, False ONLY non-archived
    query = (
        db.query(OpportunityModel)
        .options(joinedload(OpportunityModel.account))
        .filter(OpportunityModel.archived.is_(archived))
    )
    if account_id:
        query = query.filter(OpportunityModel.account_id == account_id)
    else:  # cross-account list: deals of archived accounts are hidden unless asked for
        query = exclude_personal_accounts(exclude_archived_accounts(query, OpportunityModel.account_id, include_archived_accounts), OpportunityModel.account_id, include_private)
    if stage:
        query = query.filter(OpportunityModel.stage == stage)
    if outcome:
        query = query.filter(OpportunityModel.outcome == outcome)

    opportunities = []
    for opp in query.order_by(OpportunityModel.account_id, OpportunityModel.position, OpportunityModel.id).all():
        if search:
            search_lower = search.lower()
            if search_lower not in opp.title.lower() and search_lower not in opp.link.lower():
                continue
        if is_salesforce is not None and is_salesforce_link(opp.link) != is_salesforce:
            continue
        if stale_days and (opp.stage == 'closed' or not _is_stale(opp.to_dict(), stale_days)):
            continue
        opportunities.append(_build_response(opp))

    if sort_by and sort_direction:
        reverse = sort_direction == 'desc'
        keys = {
            'title': lambda x: x.title.lower(),
            'account': lambda x: x.account_name.lower(),
            'type': lambda x: (1 if x.is_salesforce else 0),
            'notes': lambda x: x.notes_count,
            'stage': lambda x: OPPORTUNITY_STAGES.index(x.stage) if x.stage else -1,
            'amount': lambda x: x.amount if x.amount is not None else -1,
            'checked': lambda x: x.last_checked or '',
        }
        opportunities.sort(key=keys[sort_by], reverse=reverse)
    else:
        opportunities.sort(key=lambda x: (x.account_name.lower(), x.title.lower()))

    return opportunities[skip:skip + limit]


@router.get("/opportunities/{opportunity_id}", response_model=OpportunityResponse)
def get_opportunity(opportunity_id: str, db: Session = Depends(get_db)):
    """Get a single opportunity (used by the in-app detail page)."""
    return _build_response(_get_or_404(db, opportunity_id))


@router.post("/opportunities", response_model=OpportunityResponse)
def create_opportunity(
    opportunity: OpportunityCreate,
    db: Session = Depends(get_db),
):
    """Create a new opportunity/link."""
    account = db.query(AccountModel).filter(AccountModel.id == opportunity.account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    note_ids = _check_notes(db, opportunity.note_ids)
    new_opp = OpportunityModel(
        account_id=account.id,
        title=opportunity.title.strip(),
        link=opportunity.link.strip(),
        archived=opportunity.archived,
        position=_next_position(db, account.id),
        amount=opportunity.amount,
        currency=opportunity.currency,
        stage=opportunity.stage,
        outcome=opportunity.outcome,
        last_checked=date.fromisoformat(opportunity.last_checked) if opportunity.last_checked else None,
    )
    new_opp.set_note_ids(note_ids)
    db.add(new_opp)
    db.commit()
    db.refresh(new_opp)
    return _build_response(new_opp)


@router.put("/opportunities/{opportunity_id}", response_model=OpportunityResponse)
def update_opportunity(
    opportunity_id: str,
    opportunity: OpportunityUpdate,
    db: Session = Depends(get_db),
):
    """Update an existing opportunity/link."""
    opp = _get_or_404(db, opportunity_id)
    previous_stage = opp.stage

    sent = opportunity.model_fields_set
    if opportunity.title is not None:
        opp.title = opportunity.title.strip()
    if opportunity.link is not None:
        opp.link = opportunity.link.strip()
    if opportunity.note_ids is not None:
        opp.set_note_ids(_check_notes(db, opportunity.note_ids))
    if opportunity.add_note_ids or opportunity.remove_note_ids:
        opp.change_note_ids(_check_notes(db, opportunity.add_note_ids), opportunity.remove_note_ids)
    if opportunity.action_item_ids is not None:
        wanted = list(dict.fromkeys(opportunity.action_item_ids))
        found = {i for (i,) in db.query(ActionItemModel.id).filter(ActionItemModel.id.in_(wanted)).all()} if wanted else set()
        missing = [i for i in wanted if i not in found]
        if missing:
            db.rollback()
            raise HTTPException(status_code=404, detail=f"Activity not found: {missing[0]}")
        opp.set_action_item_ids(wanted)
    if opportunity.archived is not None:
        opp.archived = opportunity.archived
    # Pipeline fields: sent as null/"" clears the value, omitted leaves it
    for key in ("amount", "currency", "stage", "outcome", "last_checked"):
        if key in sent:
            value = getattr(opportunity, key)
            if key == "last_checked" and value is not None:
                value = date.fromisoformat(value)
            setattr(opp, key, value)
    if opp.outcome and opp.stage != "closed":
        db.rollback()
        raise HTTPException(status_code=422, detail="outcome is only allowed when stage is 'closed'")

    # If account_id changed, move to the other account (the id stays the same)
    if opportunity.account_id is not None and opportunity.account_id != opp.account_id:
        new_account = db.query(AccountModel).filter(AccountModel.id == opportunity.account_id).first()
        if not new_account:
            db.rollback()
            raise HTTPException(status_code=404, detail="New account not found")
        opp.account_id = new_account.id
        opp.position = _next_position(db, new_account.id)

    db.commit()
    db.refresh(opp)
    if opp.stage != previous_stage:
        from app.services import webhooks
        webhooks.emit(db, "opportunity.stage_changed", webhooks.opportunity_payload(opp, previous_stage))
    return _build_response(opp)


@router.delete("/opportunities/{opportunity_id}")
def delete_opportunity(
    opportunity_id: str,
    db: Session = Depends(get_db),
):
    """Delete an opportunity/link."""
    opp = _get_or_404(db, opportunity_id)
    db.delete(opp)  # the note / action item join rows go with it (ORM cascade)
    db.commit()

    return {"message": "Opportunity deleted successfully"}


@router.post("/opportunities/{opportunity_id}/archive")
def archive_opportunity(
    opportunity_id: str,
    db: Session = Depends(get_db),
):
    """Archive an opportunity/link."""
    return update_opportunity(opportunity_id, OpportunityUpdate(archived=True), db)


@router.post("/opportunities/{opportunity_id}/unarchive")
def unarchive_opportunity(
    opportunity_id: str,
    db: Session = Depends(get_db),
):
    """Unarchive an opportunity/link."""
    return update_opportunity(opportunity_id, OpportunityUpdate(archived=False), db)


@router.post("/opportunities/{opportunity_id}/checked", response_model=OpportunityResponse)
def mark_opportunity_checked(
    opportunity_id: str,
    db: Session = Depends(get_db),
):
    """Set last_checked to today."""
    return update_opportunity(
        opportunity_id,
        OpportunityUpdate(last_checked=date.today().isoformat()),
        db,
    )
