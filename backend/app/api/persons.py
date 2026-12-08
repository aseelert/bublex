"""Person API endpoints."""
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.account import Account as AccountModel
from app.models.note import Note as NoteModel
from app.models.person import Person as PersonModel
from app.services import archive_service
from app.services.archive_filter import apply_archive_flags, keep_archived_links
from app.schemas.person import Person, PersonCreate, PersonUpdate, PersonWithAccounts, PersonAccountSummary

router = APIRouter()


def _get_person_accounts(db: Session, person: PersonModel) -> List[PersonAccountSummary]:
    """Get all accounts a person is assigned to (via person_accounts join)."""
    return [
        PersonAccountSummary(
            id=account.id,
            name=account.name,
            regional_zuordnung=account.regional_zuordnung,
        )
        for account in person.accounts
        if account.archived_at is None  # an archived account is not shown on the person
    ]


@router.get("/persons", response_model=List[PersonWithAccounts])
def list_persons(
    skip: int = 0,
    limit: int = 100,
    role_type: str = None,
    include_archived: bool = False,
    archived_only: bool = False,
    db: Session = Depends(get_db),
):
    """List all persons with optional role filtering, including their assigned accounts.

    Archived people are hidden unless ``include_archived=true`` (all) or ``archived_only=true``.
    """
    query = apply_archive_flags(db.query(PersonModel), PersonModel, include_archived, archived_only)

    if role_type:
        query = query.filter(PersonModel.role_type == role_type)

    persons = query.order_by(PersonModel.id).offset(skip).limit(limit).all()

    result = []
    for person in persons:
        result.append(
            PersonWithAccounts(
                id=person.id,
                name=person.name,
                role_type=person.role_type,
                role_id=person.role_id,
                role=person.role,
                show_in_main_filter=person.show_in_main_filter,
                created_at=person.created_at,
                archived_at=person.archived_at,
                accounts=_get_person_accounts(db, person),
            )
        )

    return result


# NOTE: This static route MUST be declared BEFORE GET /persons/{person_id}
# so that "main-filter" is not captured as a person_id path parameter.
@router.get("/persons/main-filter", response_model=List[Person])
def get_main_filter_persons(db: Session = Depends(get_db)):
    """Get all persons marked to show in main page filter."""
    persons = (
        db.query(PersonModel)
        .filter(PersonModel.show_in_main_filter == True, PersonModel.archived_at.is_(None))
        .order_by(PersonModel.name)
        .all()
    )
    return persons


@router.get("/persons/{person_id}", response_model=PersonWithAccounts)
def get_person(person_id: int, db: Session = Depends(get_db)):
    """Get a single person by ID with assigned accounts."""
    person = db.query(PersonModel).filter(PersonModel.id == person_id).first()

    if not person:
        raise HTTPException(status_code=404, detail="Person not found")

    return PersonWithAccounts(
        id=person.id,
        name=person.name,
        role_type=person.role_type,
        role_id=person.role_id,
        role=person.role,
        show_in_main_filter=person.show_in_main_filter,
        created_at=person.created_at,
        archived_at=person.archived_at,
        accounts=_get_person_accounts(db, person),
    )


@router.post("/persons/{person_id}/archive", response_model=PersonWithAccounts)
def archive_person(person_id: int, db: Session = Depends(get_db)):
    """Archive a person: hidden from pickers and filters, stays on existing notes and activities. Idempotent."""
    return _set_archived(person_id, True, db)


@router.post("/persons/{person_id}/restore", response_model=PersonWithAccounts)
def restore_person(person_id: int, db: Session = Depends(get_db)):
    """Bring an archived person back. Idempotent."""
    return _set_archived(person_id, False, db)


def _set_archived(person_id: int, archived: bool, db: Session):
    person = db.query(PersonModel).filter(PersonModel.id == person_id).first()
    if not person:
        raise HTTPException(status_code=404, detail="Person not found")
    archive_service.set_archived(db, person, archived)
    return get_person(person_id, db)


@router.post("/persons", response_model=Person, status_code=201)
def create_person(person: PersonCreate, db: Session = Depends(get_db)):
    """Create a new person."""
    db_person = PersonModel(**person.model_dump())
    db.add(db_person)
    db.commit()
    db.refresh(db_person)
    return db_person


@router.put("/persons/{person_id}", response_model=Person)
def update_person(
    person_id: int,
    person_update: PersonUpdate,
    db: Session = Depends(get_db),
):
    """Update a person."""
    db_person = db.query(PersonModel).filter(PersonModel.id == person_id).first()

    if not db_person:
        raise HTTPException(status_code=404, detail="Person not found")

    update_data = person_update.model_dump(exclude_unset=True)
    renamed = any(f in update_data and update_data[f] != getattr(db_person, f, None) for f in ("name", "role_id", "role_type"))
    for field, value in update_data.items():
        setattr(db_person, field, value)

    db.commit()
    db.refresh(db_person)
    if renamed:  # the name and role are part of the indexed text of the person's notes
        from app.services.embedding_queue import note_ids_of_person, requeue_notes

        requeue_notes(db, note_ids_of_person(db, person_id))
    return db_person


@router.delete("/persons/{person_id}", status_code=204)
def delete_person(person_id: int, db: Session = Depends(get_db)):
    """Delete a person."""
    db_person = db.query(PersonModel).filter(PersonModel.id == person_id).first()

    if not db_person:
        raise HTTPException(status_code=404, detail="Person not found")

    from app.services.embedding_queue import note_ids_of_person, requeue_notes

    affected = note_ids_of_person(db, person_id)  # read before the links are gone
    db.delete(db_person)
    db.commit()
    requeue_notes(db, affected)
    return None


@router.get("/persons/{person_id}/notes", response_model=List[dict])
def get_person_notes(person_id: int, db: Session = Depends(get_db)):
    """Get all notes assigned to a person."""
    person = db.query(PersonModel).filter(PersonModel.id == person_id).first()

    if not person:
        raise HTTPException(status_code=404, detail="Person not found")

    notes = (
        db.query(NoteModel)
        .join(NoteModel.assignments)
        .filter(NoteModel.assignments.any(person_id=person_id))
        .all()
    )

    return [
        {
            "id": note.id,
            "title": note.title,
            "account_id": note.account_id,
            "account_name": note.account.name,
            "created_at": note.created_at,
            "updated_at": note.updated_at,
        }
        for note in notes
    ]


@router.get("/persons/{person_id}/accounts", response_model=List[dict])
def get_person_accounts(person_id: int, db: Session = Depends(get_db)):
    """Get all accounts a person is assigned to (via person_accounts)."""
    person = db.query(PersonModel).filter(PersonModel.id == person_id).first()

    if not person:
        raise HTTPException(status_code=404, detail="Person not found")

    return [
        {
            "id": account.id,
            "name": account.name,
            "regional_zuordnung": account.regional_zuordnung,
        }
        for account in person.accounts
        if account.archived_at is None
    ]


@router.put("/persons/{person_id}/accounts", response_model=PersonWithAccounts)
def update_person_accounts(
    person_id: int,
    account_ids: List[int],
    db: Session = Depends(get_db),
):
    """Set the accounts a person is assigned to (via person_accounts).

    The person's role on each account is implicit from person.role, so this
    simply replaces the set of person<->account links for this person.
    """
    person = db.query(PersonModel).filter(PersonModel.id == person_id).first()

    if not person:
        raise HTTPException(status_code=404, detail="Person not found")

    if account_ids:
        accounts = db.query(AccountModel).filter(AccountModel.id.in_(account_ids)).all()
        found_ids = {a.id for a in accounts}
        invalid_ids = set(account_ids) - found_ids
        if invalid_ids:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid account IDs: {sorted(invalid_ids)}",
            )
        person.accounts = keep_archived_links(person.accounts, accounts)
    else:
        person.accounts = keep_archived_links(person.accounts, [])

    db.commit()
    db.refresh(person)

    return PersonWithAccounts(
        id=person.id,
        name=person.name,
        role_type=person.role_type,
        role_id=person.role_id,
        role=person.role,
        show_in_main_filter=person.show_in_main_filter,
        created_at=person.created_at,
        archived_at=person.archived_at,
        accounts=_get_person_accounts(db, person),
    )


@router.put("/persons/{person_id}/main-filter", response_model=Person)
def update_main_filter_flag(
    person_id: int,
    show_in_filter: bool,
    db: Session = Depends(get_db),
):
    """Update whether a person should show in main page filter."""
    person = db.query(PersonModel).filter(PersonModel.id == person_id).first()

    if not person:
        raise HTTPException(status_code=404, detail="Person not found")

    person.show_in_main_filter = show_in_filter
    db.commit()
    db.refresh(person)

    return person
