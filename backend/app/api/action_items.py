"""Action item API endpoints.

``GET /api/action-items`` filters: ``account_id``, ``note_id``, ``assigned_person_id`` (one person),
``person_ids`` (comma separated; activities assigned to ANY of them, union with ``assigned_person_id``,
empty entries ignored, non-integers answer 422), ``status``, ``due_date_from`` / ``due_date_to``,
``include_archived`` / ``archived``, ``include_private`` (activities of personal accounts, hidden in cross-account lists by default),
``order_by`` (position | due_date | created_at), ``skip`` / ``limit``.

``PUT /api/action-items/{id}`` accepts an optional body field ``expected_updated_at`` (the updated_at the
client loaded). A different stored value answers 409 with
``detail = {code: "edit_conflict", message, current_updated_at, current: <activity>}`` and changes
nothing; absent = last write wins (old behaviour).

``POST /api/action-items/bulk``: body ``{"ids": [..max 200], "action": archive | unarchive | set_status | set_due_date |
assign_person | unassign_person | move, "status", "due_date" (YYYY-MM-DD or null), "person_id", "account_id", "dry_run"}``.
One transaction, answer ``{action, dry_run, total, ok, failed, results: [{id, status: ok|failed, changed | reason}]}``;
unknown ids or an impossible due date fail per id, an invalid request answers 422. Status changes keep ``completed_at``
in step, archiving does not move ``updated_at``. Optional ``Idempotency-Key`` header (a repeat returns the first answer).
See app/services/bulk_actions.py.
"""
import logging
from typing import List, Optional
from datetime import date, datetime

from fastapi.encoders import jsonable_encoder
from app.services.optimistic_lock import EditConflict, check_expected
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, joinedload, selectinload
from sqlalchemy import or_, and_

from app.database import get_db
from app.features import is_enabled
from app.services.action_item_archive import set_archived
from app.services.action_item_status import linked_note_ids, set_status
from app.services.default_account import default_account_name, find_default_account, get_or_create_default_account
from app.models.account import Account as AccountModel
from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts
from app.models.note import Note as NoteModel
from app.models.note_visibility import shown
from app.models.person import Person as PersonModel
from app.models.customer import Customer as CustomerModel
from app.models.action_item import ActionItem as ActionItemModel, ActionItemStatus, ActionItemNote, ActionItemPerson
from app.services.person_filter import PERSON_IDS_DESCRIPTION, person_ids_or_422
from app.schemas.action_item import ActionItem, ActionItemCreate, ActionItemUpdate, check_due_times

router = APIRouter()
logger = logging.getLogger(__name__)


def _load_persons_or_404(person_ids: List[int], db: Session) -> List[PersonModel]:
    """Return persons for assignment payloads, rejecting unknown IDs."""
    unique_ids = list(dict.fromkeys(person_ids or []))
    if not unique_ids:
        return []
    persons = db.query(PersonModel).filter(PersonModel.id.in_(unique_ids)).all()
    found_ids = {person.id for person in persons}
    missing_ids = [person_id for person_id in unique_ids if person_id not in found_ids]
    if missing_ids:
        raise HTTPException(
            status_code=404,
            detail=f"One or more assigned persons not found: {missing_ids}",
        )
    return persons


def _load_customers_or_404(customer_ids: List[int], db: Session) -> List[CustomerModel]:
    """Return customer contacts for assignment payloads, rejecting unknown IDs."""
    unique_ids = list(dict.fromkeys(customer_ids or []))
    if not unique_ids:
        return []
    customers = db.query(CustomerModel).filter(CustomerModel.id.in_(unique_ids)).all()
    found_ids = {customer.id for customer in customers}
    missing_ids = [customer_id for customer_id in unique_ids if customer_id not in found_ids]
    if missing_ids:
        raise HTTPException(
            status_code=404,
            detail=f"One or more customers not found: {missing_ids}",
        )
    return customers


@router.get("/action-items", response_model=List[ActionItem])
def list_action_items(
    account_id: Optional[int] = None,
    note_id: Optional[int] = None,
    assigned_person_id: Optional[int] = None,
    person_ids: Optional[str] = Query(default=None, description=PERSON_IDS_DESCRIPTION),
    status: Optional[ActionItemStatus] = None,
    due_date_from: Optional[date] = None,
    due_date_to: Optional[date] = None,
    include_archived: bool = Query(default=False, description="Include archived activities (hidden by default)"),
    archived: Optional[bool] = Query(default=None, description="true = only archived, false = only active; overrides include_archived"),
    include_archived_accounts: bool = Query(default=False, description="Also list activities of archived accounts (hidden by default unless account_id is given)"),
    include_private: bool = Query(default=False, description="Also list activities of personal accounts (hidden in cross-account lists by default; an explicit account_id or note_id always works)"),
    order_by: str = Query(default="position", pattern="^(position|due_date|created_at)$"),
    skip: int = Query(default=0, ge=0, description="Number of records to skip"),
    limit: int = Query(default=100, ge=1, le=500, description="Maximum number of records to return"),
    db: Session = Depends(get_db),
):
    """
    List action items with optional filters and pagination.
    
    Args:
        account_id: Filter by account ID
        note_id: Filter by note ID
        assigned_person_id: Filter by assigned person ID
        person_ids: Comma separated person IDs; assigned to any of them (union with assigned_person_id)
        status: Filter by status
        due_date_from: Filter by due date from
        due_date_to: Filter by due date to
        include_archived: Include archived activities (default False: they are hidden)
        include_archived_accounts: Also list activities of archived accounts (cross-account views only)
        archived: true = only archived, false = only active (overrides include_archived)
        include_private: Also list activities of personal accounts (cross-account views only)
        order_by: Sort order (position, due_date, created_at)
        skip: Number of records to skip (for pagination)
        limit: Maximum number of records to return (1-500, default 100)
        db: Database session
    
    Returns:
        List of action items with pagination applied
    """
    wanted_people = person_ids_or_422(assigned_person_id, person_ids)
    try:
        query = db.query(ActionItemModel).options(
            selectinload(ActionItemModel.person_assignments).joinedload(ActionItemPerson.person),
            selectinload(ActionItemModel.note_assignments).joinedload(ActionItemNote.note),
            selectinload(ActionItemModel.assigned_customers),
        )

        if account_id:
            query = query.filter(ActionItemModel.account_id == account_id)
        else:
            # cross-account view: activities of archived accounts are hidden (they stay unchanged for restore)
            query = exclude_archived_accounts(query, ActionItemModel.account_id, include_archived_accounts)
            if not note_id:  # an explicit note selection also works for notes of a personal account
                query = exclude_personal_accounts(query, ActionItemModel.account_id, include_private)
        if note_id:
            # Filter by note using the many-to-many relationship
            query = query.join(ActionItemNote).filter(ActionItemNote.note_id == note_id)
        if wanted_people:
            # Any of these people (EXISTS, so an activity with several matching people is listed once)
            query = query.filter(ActionItemModel.person_assignments.any(ActionItemPerson.person_id.in_(wanted_people)))
        if status:
            query = query.filter(ActionItemModel.status == status)
        if due_date_from:
            query = query.filter(ActionItemModel.due_date >= due_date_from)
        if due_date_to:
            query = query.filter(ActionItemModel.due_date <= due_date_to)
        # Archived activities are hidden unless asked for (same vocabulary as notes)
        if archived is True:
            query = query.filter(ActionItemModel.is_archived.is_(True))
        elif archived is False or not include_archived:
            query = query.filter(ActionItemModel.is_archived.is_(False))

        # Ordering
        if order_by == "due_date":
            query = query.order_by(
                ActionItemModel.due_date.asc().nullslast(),
                ActionItemModel.position.asc(),
                ActionItemModel.id.asc(),
            )
        elif order_by == "created_at":
            query = query.order_by(ActionItemModel.created_at.desc(), ActionItemModel.id.desc())
        else:  # position (default)
            query = query.order_by(ActionItemModel.position.asc(), ActionItemModel.id.asc())

        action_items = query.offset(skip).limit(limit).all()

        # Format response
        result = []
        for item in action_items:
            note_ids = [assignment.note_id for assignment in item.note_assignments]
            person_ids = [assignment.person_id for assignment in item.person_assignments]
            assigned_persons = [
                {
                    "id": assignment.person.id,
                    "name": assignment.person.name,
                    "role_type": assignment.person.role_type,
                }
                for assignment in item.person_assignments
                if assignment.person
            ]
            notes = [
                {
                    "id": assignment.note.id,
                    "title": assignment.note.title,
                    "account_id": assignment.note.account_id,
                }
                for assignment in item.note_assignments
                if assignment.note
            ]
            assigned_customers = list(item.assigned_customers)
            customer_ids = [c.id for c in assigned_customers]
            result.append({
                "id": item.id,
                "account_id": item.account_id,
                "note_ids": note_ids,
                "title": item.title,
                "description": item.description,
                "status": item.status,
                "assigned_person_ids": person_ids,
                "assigned_persons": assigned_persons,
                "customer_ids": customer_ids,
                "assigned_customers": assigned_customers,
                "notes": notes,
                "due_date": item.due_date,
                "due_time": item.due_time,
                "due_end_time": item.due_end_time,
                "include_in_calendar": item.include_in_calendar is not False,
                "position": item.position,
                "is_archived": bool(item.is_archived),
                "archived_at": item.archived_at.isoformat() if item.archived_at else None,
                "archived_by": item.archived_by,
                "completed_at": item.completed_at.isoformat() if item.completed_at else None,
                "auto_archive_exempt": bool(item.auto_archive_exempt),
                "created_at": item.created_at.isoformat() if item.created_at else None,
                "updated_at": item.updated_at.isoformat() if item.updated_at else None,
            })

        return result
    except Exception as e:
        logger.error(f"Error listing action items: {e}", exc_info=True)
        raise


@router.get("/action-items/counts")
def get_action_item_counts(
    account_id: Optional[int] = None,
    include_private: bool = Query(default=False, description="Also count activities of personal accounts (cross-account only; an explicit account_id always works)"),
    include_archived_accounts: bool = Query(default=False, description="Also count activities of archived accounts (cross-account only)"),
    db: Session = Depends(get_db),
):
    """The one set of activity numbers (open, overdue, due soon, completed, cancelled, archived, total) every screen shows.

    Definitions live in ``app/services/counts.py``: open = open + in progress and not archived.
    """
    from app.services import counts as shared_counts
    from app.services.notifications import get_thresholds

    due_soon_days = get_thresholds(db)["due_soon_days"]
    result = shared_counts.activity_counts(
        db, account_id=account_id, include_private=include_private,
        include_archived_accounts=include_archived_accounts, due_soon_days=due_soon_days,
    )
    result["due_soon_days"] = due_soon_days
    return result


class BulkRequest(BaseModel):
    ids: List[int] = Field(..., description="Activity ids, 1 to 200")
    action: str
    status: Optional[str] = None
    due_date: Optional[str] = None
    person_id: Optional[int] = None
    account_id: Optional[int] = None
    dry_run: bool = False


@router.post("/action-items/bulk")
def bulk_action_items_endpoint(
    request: BulkRequest,
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
):
    """Apply one action to many activities in one transaction; per-id result list."""
    from app.services import bulk_actions

    def run():
        try:
            return bulk_actions.bulk_action_items(
                db, request.ids, request.action,
                {"status": request.status, "due_date": request.due_date, "person_id": request.person_id, "account_id": request.account_id},
                request.dry_run,
            )
        except bulk_actions.BulkError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

    return bulk_actions.idempotent(None if request.dry_run else idempotency_key, "action-items", run)


@router.get("/action-items/default-account")
def get_default_activity_account(db: Session = Depends(get_db)):
    """Account used for activities created without an account. ``id`` is null until the first one creates it."""
    account = find_default_account(db)
    return {"id": account.id if account else None, "name": account.name if account else default_account_name()}


@router.get("/action-items/{action_item_id}", response_model=ActionItem)
def get_action_item(action_item_id: int, db: Session = Depends(get_db)):
    """Get a single action item by ID."""
    action_item = (
        db.query(ActionItemModel)
        .options(
            joinedload(ActionItemModel.person_assignments).joinedload(ActionItemPerson.person),
            joinedload(ActionItemModel.note_assignments).joinedload(ActionItemNote.note),
            joinedload(ActionItemModel.assigned_customers),
        )
        .filter(ActionItemModel.id == action_item_id)
        .first()
    )

    if not action_item:
        raise HTTPException(status_code=404, detail="Action item not found")

    note_ids = [assignment.note_id for assignment in action_item.note_assignments]
    person_ids = [assignment.person_id for assignment in action_item.person_assignments]
    assigned_persons = [
        {
            "id": assignment.person.id,
            "name": assignment.person.name,
            "role_type": assignment.person.role_type,
        }
        for assignment in action_item.person_assignments
        if assignment.person
    ]
    notes = [
        {
            "id": assignment.note.id,
            "title": assignment.note.title,
            "account_id": assignment.note.account_id,
        }
        for assignment in action_item.note_assignments
        if assignment.note
    ]
    assigned_customers = list(action_item.assigned_customers)
    customer_ids = [c.id for c in assigned_customers]
    return {
        "id": action_item.id,
        "account_id": action_item.account_id,
        "note_ids": note_ids,
        "title": action_item.title,
        "description": action_item.description,
        "status": action_item.status,
        "assigned_person_ids": person_ids,
        "assigned_persons": assigned_persons,
        "customer_ids": customer_ids,
        "assigned_customers": assigned_customers,
        "notes": notes,
        "due_date": action_item.due_date,
        "due_time": action_item.due_time,
        "due_end_time": action_item.due_end_time,
        "include_in_calendar": action_item.include_in_calendar is not False,
        "position": action_item.position,
        "is_archived": bool(action_item.is_archived),
        "archived_at": action_item.archived_at.isoformat() if action_item.archived_at else None,
        "archived_by": action_item.archived_by,
        "completed_at": action_item.completed_at.isoformat() if action_item.completed_at else None,
        "auto_archive_exempt": bool(action_item.auto_archive_exempt),
        "created_at": action_item.created_at.isoformat() if action_item.created_at else None,
        "updated_at": action_item.updated_at.isoformat() if action_item.updated_at else None,
    }


@router.post("/action-items", response_model=ActionItem, status_code=201)
def create_action_item(action_item: ActionItemCreate, db: Session = Depends(get_db)):
    """Create a new action item. Without an account it goes on the default account."""
    if action_item.account_id is None:
        if not is_enabled(db, "accountless_activities"):
            raise HTTPException(status_code=400, detail="Activities without an account are disabled in Settings → Admin")
        account = get_or_create_default_account(db)
        action_item.account_id = account.id
    else:
        # Verify account exists
        account = db.query(AccountModel).filter(AccountModel.id == action_item.account_id).first()
        if not account:
            raise HTTPException(status_code=404, detail="Account not found")

    # Verify notes exist if provided
    note_ids = action_item.note_ids or []
    if note_ids:
        notes = db.query(NoteModel).filter(NoteModel.id.in_(note_ids)).all()
        if len(notes) != len(note_ids):
            raise HTTPException(status_code=404, detail="One or more notes not found")
        for note in notes:
            if note.account_id != action_item.account_id:
                raise HTTPException(status_code=400, detail=f"Note {note.id} does not belong to the specified account")

    # Verify assigned persons exist. Activities can be assigned to people who
    # are not on the selected account team, for example internal owners or
    # partner contacts tracked in the global people list.
    person_ids = action_item.assigned_person_ids or []
    if person_ids:
        _load_persons_or_404(person_ids, db)

    # Get max position for ordering
    max_position = (
        db.query(ActionItemModel)
        .filter(ActionItemModel.account_id == action_item.account_id)
        .order_by(ActionItemModel.position.desc())
        .first()
    )
    position = (max_position.position + 1) if max_position else 0

    # Create action item
    db_action_item = ActionItemModel(
        account_id=action_item.account_id,
        title=action_item.title,
        description=action_item.description,
        due_date=action_item.due_date,
        due_time=action_item.due_time,
        due_end_time=action_item.due_end_time,
        include_in_calendar=action_item.include_in_calendar,
        position=position,
    )
    set_status(db_action_item, action_item.status)  # also stamps completed_at when created as completed
    db.add(db_action_item)
    db.flush()  # Flush to get the ID

    # Add note assignments
    if note_ids:
        for note_id in note_ids:
            assignment = ActionItemNote(action_item_id=db_action_item.id, note_id=note_id)
            db.add(assignment)

    # Add person assignments
    if person_ids:
        for person_id in person_ids:
            assignment = ActionItemPerson(action_item_id=db_action_item.id, person_id=person_id)
            db.add(assignment)

    # Add customer (external contact) assignments
    customer_ids = action_item.customer_ids or []
    if customer_ids:
        db_action_item.assigned_customers = _load_customers_or_404(customer_ids, db)

    db.commit()
    db.refresh(db_action_item)

    # Load relationships
    db.refresh(db_action_item, ["person_assignments", "note_assignments", "assigned_customers"])

    note_ids_result = [assignment.note_id for assignment in db_action_item.note_assignments]
    person_ids_result = [assignment.person_id for assignment in db_action_item.person_assignments]
    assigned_persons_result = [
        {
            "id": assignment.person.id,
            "name": assignment.person.name,
            "role_type": assignment.person.role_type,
        }
        for assignment in db_action_item.person_assignments
        if assignment.person
    ]
    assigned_customers_result = list(db_action_item.assigned_customers)
    customer_ids_result = [c.id for c in assigned_customers_result]
    if db_action_item.status == ActionItemStatus.COMPLETED:  # a done activity may count for a yearly goal
        from app.services import goal_matching

        goal_matching.schedule_if_goals(db, db_action_item.id, kind="activity")
    return {
        "id": db_action_item.id,
        "account_id": db_action_item.account_id,
        "note_ids": note_ids_result,
        "title": db_action_item.title,
        "description": db_action_item.description,
        "status": db_action_item.status,
        "assigned_person_ids": person_ids_result,
        "assigned_persons": assigned_persons_result,
        "customer_ids": customer_ids_result,
        "assigned_customers": assigned_customers_result,
        "due_date": db_action_item.due_date,
        "due_time": db_action_item.due_time,
        "due_end_time": db_action_item.due_end_time,
        "include_in_calendar": db_action_item.include_in_calendar is not False,
        "position": db_action_item.position,
        "is_archived": bool(db_action_item.is_archived),
        "archived_at": db_action_item.archived_at.isoformat() if db_action_item.archived_at else None,
        "archived_by": db_action_item.archived_by,
        "completed_at": db_action_item.completed_at.isoformat() if db_action_item.completed_at else None,
        "auto_archive_exempt": bool(db_action_item.auto_archive_exempt),
        "created_at": db_action_item.created_at.isoformat() if db_action_item.created_at else None,
        "updated_at": db_action_item.updated_at.isoformat() if db_action_item.updated_at else None,
    }


@router.put("/action-items/{action_item_id}", response_model=ActionItem)
def update_action_item(
    action_item_id: int,
    action_item_update: ActionItemUpdate,
    db: Session = Depends(get_db),
):
    """Update an action item."""
    db_action_item = db.query(ActionItemModel).filter(ActionItemModel.id == action_item_id).first()

    if not db_action_item:
        raise HTTPException(status_code=404, detail="Action item not found")

    # Optimistic locking: refuse when the activity changed since the client loaded it.
    try:
        check_expected(action_item_update.expected_updated_at, db_action_item.updated_at)
    except EditConflict as conflict:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "edit_conflict",
                "message": str(conflict),
                "current_updated_at": conflict.current_updated_at,
                "current": jsonable_encoder(get_action_item(action_item_id, db)),
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    # Handle account_id change if provided
    if "account_id" in action_item_update.model_dump(exclude_unset=True):
        new_account_id = action_item_update.account_id
        if new_account_id is None:
            if not is_enabled(db, "accountless_activities"):
                raise HTTPException(status_code=400, detail="Activities without an account are disabled in Settings → Admin")
            new_account_id = get_or_create_default_account(db).id
        if new_account_id != db_action_item.account_id:
            # Verify new account exists
            new_account = db.query(AccountModel).filter(AccountModel.id == new_account_id).first()
            if not new_account:
                raise HTTPException(status_code=404, detail=f"Account {new_account_id} not found")
            
            # Update account_id
            db_action_item.account_id = new_account_id
            
            # Note: When changing accounts, existing note and person assignments remain
            # The user may need to update those separately if they should also change

    # Handle note_ids and person_ids separately (many-to-many relationships)
    note_ids = None
    if "note_ids" in action_item_update.model_dump(exclude_unset=True):
        note_ids = action_item_update.note_ids

    person_ids = None
    if "assigned_person_ids" in action_item_update.model_dump(exclude_unset=True):
        person_ids = action_item_update.assigned_person_ids

    customer_ids = None
    if "customer_ids" in action_item_update.model_dump(exclude_unset=True):
        customer_ids = action_item_update.customer_ids

    # Update fields (excluding note_ids, assigned_person_ids, customer_ids, and account_id which was handled above)
    update_data = action_item_update.model_dump(exclude_unset=True, exclude={"note_ids", "assigned_person_ids", "customer_ids", "account_id", "is_archived", "expected_updated_at"})
    new_status = update_data.pop("status", None)
    was_completed = db_action_item.status == ActionItemStatus.COMPLETED
    if update_data.get("include_in_calendar", True) is None:
        update_data.pop("include_in_calendar")  # a boolean cannot be cleared
    for field, value in update_data.items():
        setattr(db_action_item, field, value)
    if "due_date" in update_data and update_data["due_date"] is None:
        db_action_item.due_time = db_action_item.due_end_time = None  # no date, no time
    if "due_time" in update_data and update_data["due_time"] is None and "due_end_time" not in update_data:
        db_action_item.due_end_time = None  # an end time without a start is meaningless
    try:
        check_due_times(db_action_item.due_date, db_action_item.due_time, db_action_item.due_end_time)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if new_status is not None:
        set_status(db_action_item, new_status)  # keeps completed_at in step

    # Archive flag is applied separately so archived_at is maintained and updated_at is untouched
    archive_flag = action_item_update.is_archived

    # Update note assignments if note_ids provided
    if note_ids is not None:
        linked = linked_note_ids(db, action_item_id)
        # Delete existing note assignments
        db.query(ActionItemNote).filter(ActionItemNote.action_item_id == action_item_id, shown(ActionItemNote)).delete(synchronize_session=False)
        
        # Verify notes exist and belong to same account; one that was moved away later stays linked
        if note_ids:
            notes = db.query(NoteModel).filter(NoteModel.id.in_(note_ids)).all()
            if len(notes) != len(note_ids):
                raise HTTPException(status_code=404, detail="One or more notes not found")
            for note in notes:
                if note.account_id != db_action_item.account_id and note.id not in linked:
                    raise HTTPException(status_code=400, detail=f"Note {note.id} does not belong to the same account")
            
            # Add new note assignments
            for note_id in note_ids:
                assignment = ActionItemNote(action_item_id=action_item_id, note_id=note_id)
                db.add(assignment)

    # Update person assignments if person_ids provided
    if person_ids is not None:
        # Get account to verify persons belong to it
        account = db.query(AccountModel).filter(AccountModel.id == db_action_item.account_id).first()
        if not account:
            raise HTTPException(status_code=404, detail="Account not found")
        
        # Verify persons exist. Assignments are intentionally not restricted to
        # account-team members so global people can own account-related work.
        if person_ids:
            _load_persons_or_404(person_ids, db)
        
        # Delete existing person assignments
        db.query(ActionItemPerson).filter(ActionItemPerson.action_item_id == action_item_id).delete()
        
        # Add new person assignments
        if person_ids:
            for person_id in person_ids:
                assignment = ActionItemPerson(action_item_id=action_item_id, person_id=person_id)
                db.add(assignment)

    # Update customer (external contact) assignments if customer_ids provided
    if customer_ids is not None:
        if customer_ids:
            db_action_item.assigned_customers = _load_customers_or_404(customer_ids, db)
        else:
            db_action_item.assigned_customers = []

    if action_item_update.model_dump(exclude_unset=True, exclude={"is_archived", "expected_updated_at"}):
        # The column default has whole-second precision; a finer stamp lets two edits in the same
        # second be told apart (optimistic locking). Archiving alone leaves updated_at untouched.
        db_action_item.updated_at = datetime.utcnow()

    db.commit()
    if archive_flag is not None and archive_flag != bool(db_action_item.is_archived):
        set_archived(db, action_item_id, archive_flag)
        db.commit()
    db.refresh(db_action_item)
    if db_action_item.status == ActionItemStatus.COMPLETED and not was_completed:
        from app.services import webhooks
        webhooks.emit(db, "activity.completed", webhooks.activity_payload(db_action_item))

    # Load relationships
    db.refresh(db_action_item, ["person_assignments", "note_assignments", "assigned_customers"])

    note_ids_result = [assignment.note_id for assignment in db_action_item.note_assignments]
    person_ids_result = [assignment.person_id for assignment in db_action_item.person_assignments]
    assigned_persons_result = [
        {
            "id": assignment.person.id,
            "name": assignment.person.name,
            "role_type": assignment.person.role_type,
        }
        for assignment in db_action_item.person_assignments
        if assignment.person
    ]
    assigned_customers_result = list(db_action_item.assigned_customers)
    customer_ids_result = [c.id for c in assigned_customers_result]
    if db_action_item.status == ActionItemStatus.COMPLETED:  # a done activity may count for a yearly goal
        from app.services import goal_matching

        goal_matching.schedule_if_goals(db, db_action_item.id, kind="activity")
    return {
        "id": db_action_item.id,
        "account_id": db_action_item.account_id,
        "note_ids": note_ids_result,
        "title": db_action_item.title,
        "description": db_action_item.description,
        "status": db_action_item.status,
        "assigned_person_ids": person_ids_result,
        "assigned_persons": assigned_persons_result,
        "customer_ids": customer_ids_result,
        "assigned_customers": assigned_customers_result,
        "due_date": db_action_item.due_date,
        "due_time": db_action_item.due_time,
        "due_end_time": db_action_item.due_end_time,
        "include_in_calendar": db_action_item.include_in_calendar is not False,
        "position": db_action_item.position,
        "is_archived": bool(db_action_item.is_archived),
        "archived_at": db_action_item.archived_at.isoformat() if db_action_item.archived_at else None,
        "archived_by": db_action_item.archived_by,
        "completed_at": db_action_item.completed_at.isoformat() if db_action_item.completed_at else None,
        "auto_archive_exempt": bool(db_action_item.auto_archive_exempt),
        "created_at": db_action_item.created_at.isoformat() if db_action_item.created_at else None,
        "updated_at": db_action_item.updated_at.isoformat() if db_action_item.updated_at else None,
    }


@router.put("/action-items/{action_item_id}/position", response_model=ActionItem)
def update_action_item_position(
    action_item_id: int,
    position: int,
    db: Session = Depends(get_db),
):
    """Update action item position for drag-and-drop ordering."""
    db_action_item = db.query(ActionItemModel).filter(ActionItemModel.id == action_item_id).first()

    if not db_action_item:
        raise HTTPException(status_code=404, detail="Action item not found")

    db_action_item.position = position
    db.commit()
    db.refresh(db_action_item)

    # Load note and person assignments
    db.refresh(db_action_item, ["note_assignments", "person_assignments"])
    note_ids = [assignment.note_id for assignment in db_action_item.note_assignments]
    person_ids = [assignment.person_id for assignment in db_action_item.person_assignments]
    assigned_persons = [
        {
            "id": assignment.person.id,
            "name": assignment.person.name,
            "role_type": assignment.person.role_type,
        }
        for assignment in db_action_item.person_assignments
        if assignment.person
    ]

    return {
        "id": db_action_item.id,
        "account_id": db_action_item.account_id,
        "note_ids": note_ids,
        "title": db_action_item.title,
        "description": db_action_item.description,
        "status": db_action_item.status,
        "assigned_person_ids": person_ids,
        "assigned_persons": assigned_persons,
        "due_date": db_action_item.due_date,
        "due_time": db_action_item.due_time,
        "due_end_time": db_action_item.due_end_time,
        "include_in_calendar": db_action_item.include_in_calendar is not False,
        "position": db_action_item.position,
        "is_archived": bool(db_action_item.is_archived),
        "archived_at": db_action_item.archived_at.isoformat() if db_action_item.archived_at else None,
        "archived_by": db_action_item.archived_by,
        "completed_at": db_action_item.completed_at.isoformat() if db_action_item.completed_at else None,
        "auto_archive_exempt": bool(db_action_item.auto_archive_exempt),
        "created_at": db_action_item.created_at.isoformat() if db_action_item.created_at else None,
        "updated_at": db_action_item.updated_at.isoformat() if db_action_item.updated_at else None,
    }


@router.put("/action-items/{action_item_id}/archive", response_model=ActionItem)
def archive_action_item(action_item_id: int, db: Session = Depends(get_db)):
    """Archive an activity (hide it from lists and counts but keep it, whatever its status)."""
    return _archive_response(action_item_id, True, db)


@router.put("/action-items/{action_item_id}/unarchive", response_model=ActionItem)
def unarchive_action_item(action_item_id: int, db: Session = Depends(get_db)):
    """Unarchive an activity (restore it to the lists)."""
    return _archive_response(action_item_id, False, db)


def _archive_response(action_item_id: int, archived: bool, db: Session):
    db_action_item = db.query(ActionItemModel).filter(ActionItemModel.id == action_item_id).first()
    if not db_action_item:
        raise HTTPException(status_code=404, detail="Action item not found")

    set_archived(db, action_item_id, archived)
    db.commit()
    logger.info(f"{'Archived' if archived else 'Unarchived'} action item {action_item_id}")
    return get_action_item(action_item_id, db)


@router.delete("/action-items/{action_item_id}", status_code=204)
def delete_action_item(action_item_id: int, db: Session = Depends(get_db)):
    """Delete an action item with its opportunity links (app/services/permanent_delete.py)."""
    from app.services.permanent_delete import delete_action_item_row

    db_action_item = db.query(ActionItemModel).filter(ActionItemModel.id == action_item_id).first()

    if not db_action_item:
        raise HTTPException(status_code=404, detail="Action item not found")

    delete_action_item_row(db, db_action_item)
    db.commit()
    return None


@router.post("/action-items/{action_item_id}/summarize")
def summarize_action_item(action_item_id: int, db: Session = Depends(get_db)):
    """Summarize an action item using AI."""
    from app.services.ollama_service import OllamaService
    from app.services.text_generation import TextGenerationError, complete, model_used
    
    # Get action item with all relationships
    action_item = (
        db.query(ActionItemModel)
        .options(
            joinedload(ActionItemModel.person_assignments).joinedload(ActionItemPerson.person),
            joinedload(ActionItemModel.note_assignments).joinedload(ActionItemNote.note),
        )
        .filter(ActionItemModel.id == action_item_id)
        .first()
    )
    
    if not action_item:
        raise HTTPException(status_code=404, detail="Action item not found")
    
    # Get account
    account = db.query(AccountModel).filter(AccountModel.id == action_item.account_id).first()
    
    # Build context for summarization
    context_parts = []
    context_parts.append(f"Action Item Title: {action_item.title}")
    
    if action_item.description:
        context_parts.append(f"Description: {action_item.description}")
    
    context_parts.append(f"Status: {action_item.status.value}")
    
    if action_item.due_date:
        context_parts.append(f"Due Date: {action_item.due_date}")
    
    if account:
        context_parts.append(f"Account: {account.name}")
    
    # Add assigned persons
    if action_item.person_assignments:
        persons = [assignment.person.name for assignment in action_item.person_assignments if assignment.person]
        if persons:
            context_parts.append(f"Assigned to: {', '.join(persons)}")
    
    # Add linked notes context
    if action_item.note_assignments:
        context_parts.append("\nRelated Notes:")
        for assignment in action_item.note_assignments:
            if assignment.note:
                context_parts.append(f"- {assignment.note.title}")
                if assignment.note.content:
                    # Include first 200 chars of note content
                    preview = assignment.note.content[:200] + "..." if len(assignment.note.content) > 200 else assignment.note.content
                    context_parts.append(f"  {preview}")
    
    context = "\n".join(context_parts)
    
    # Generate summary using Ollama (prompt editable via AISettings)
    ollama_service = OllamaService()

    from app.models.ai_settings import DEFAULT_ACTION_ITEM_SUMMARY_PROMPT
    prompt = ollama_service.get_prompt(
        "action_item_summary_prompt", DEFAULT_ACTION_ITEM_SUMMARY_PROMPT
    )

    try:
        summary = complete(prompt, feature="activity_summary", context=context)
        
        return {
            "summary": summary,
            "llm_model_used": model_used("activity_summary", ollama_service.model)
        }
    except TextGenerationError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        logger.error(f"Failed to generate summary for action item {action_item_id}: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to generate summary: {str(e)}")
