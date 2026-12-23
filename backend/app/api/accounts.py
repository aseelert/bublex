"""
Account API Endpoints
=====================

REST API endpoints for account CRUD operations.

Endpoints:
    GET    /api/accounts           - List all accounts (with filters)
    GET    /api/accounts/health    - Health score of every account at once (see below)
    GET    /api/accounts/{id}      - Get single account with details
    POST   /api/accounts           - Create new account
    PUT    /api/accounts/{id}      - Update account
    POST   /api/accounts/bulk      - archive / restore up to 200 accounts in one transaction
                                     (body ids, action, dry_run; per-id results, see services/bulk_actions.py)
    DELETE /api/accounts/{id}      - Delete account (cascades to notes and their search vectors)

Query Parameters (GET /api/accounts):
    - regional_zuordnung: Filter by region (e.g., "Bayern", "NRW")
    - person_id: Filter by assigned person (any role)
    - person_ids: Comma separated person ids; accounts assigned to ANY of them. Combined with
      ``person_id`` as a union. Empty entries are ignored, non-integers answer 422.
    - include_archived / archived_only: archived accounts are hidden by default; ``include_archived=true``
      returns active and archived, ``archived_only=true`` only the archived ones
    - exclude_personal: ``true`` drops personal accounts. They are listed by default (the sidebar shows them in
      their own "Personal" group) and carry ``is_personal``; the "Hide personal accounts" preference uses this.
    - skip, limit: Pagination

Personal accounts:
    ``is_personal`` (create, update, response) marks a private space (migration 0030). Everything works inside it, but
    cross-account views (statistics, search, Today, clean-up, reports, AI across accounts, ...) leave it out unless the
    view is called with ``include_private=true``; an explicit ``account_id`` / ``account_ids`` always works.
    Personal accounts have no health colour (``/accounts/health`` answers ``no_data`` and ``personal: true``).

Archive and restore:
    POST /api/accounts/{id}/archive, POST /api/accounts/{id}/restore - set / clear ``archived_at`` (idempotent, returns the
    account). Nothing else changes, so restore is exact. GET /api/accounts/{id}/impact answers what archive / purge / delete
    touch (counts of notes, activities, opportunities, files, team ...). POST /api/accounts/{id}/purge-content permanently
    deletes the notes / activities / opportunities / files of an ARCHIVED account (409 otherwise) after the exact name
    is typed (``confirm_name``, 422 otherwise); an online database backup is taken first and its path returned.
    Direct GET by id keeps working for archived accounts. Archived clusters are left out of ``clusters`` of an account.

Response Includes:
    - Account fields (name, regional_zuordnung, location, etc.)
    - assigned_persons: Team members assigned to this account (each carries its
      own role via person.role) — populated via the person_accounts join table.
    - Computed fields:
      - notes_count: Number of notes
      - open_action_items_count: Open + in-progress activities that are not archived (the
        per-account share of the Activities badge in the top bar); 0 when there are none
      - opportunities_count: Number of linked opportunities
      - last_note_activity: Most recent note update timestamp

Account health (GET /api/accounts/health):
    Returns ``{"<account_id>": {score, level, reasons[]}}`` for all accounts (optional ``account_ids``
    comma list). ``score`` 0-100 (null for ``no_data``), ``level`` good | watch | risk | no_data,
    ``reasons`` up to 3 short sentences. Computed with a handful of grouped queries from the newest
    note (Settings, Activities: stale_account_days), overdue activities, stale open opportunities
    (stale_opportunity_days), open next steps and customer contacts; rules in
    app/services/account_health.py. The score is not stored; it is a separate endpoint so the list stays cheap.
    Each entry also has ``auto_level`` (without manual settings) and ``manual``
    ``{cadence_days, snooze_until, override_level, override_until, note}``; level ``snoozed`` = snoozed.

    PUT /api/accounts/{id}/health-settings: body ``{cadence_days?, snooze_until?, override_level?, override_until?,
    note?}``; only sent keys change, null clears. cadence_days 7-730, dates not in the past, override_level
    good | watch | risk. Returns the new health of that account. 404 unknown account, 422 invalid value.

Team Assignment:
    A person has exactly ONE role. Accounts are linked to persons through the
    person_accounts join table (person_id, account_id). The "role on an account"
    is always person.role. Create/update accept `assigned_person_ids`.

Salesforce Opportunities:
    Stored in the opportunities table (stable ids). `salesforce_opportunities` on the
    account is a computed list of {id, title, link, note_ids[], ...}; writing it syncs
    the rows (entries matched by id, else link). See app/api/opportunities.py.

Related Files:
    - app/models/account.py: Account model
    - app/models/person.py: Person model
    - app/schemas/account.py: Pydantic schemas
    - frontend/src/components/AccountList.tsx: Account listing
    - frontend/src/components/AccountDetail.tsx: Account detail view
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload, selectinload

from app.api.opportunities import purge_account_refs
from app.database import get_db, including_deleted_notes
from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem as ActionItemModel, ActionItemStatus
from app.models.note import Note as NoteModel
from app.models.person import Person as PersonModel
from app.models.customer import Customer as CustomerModel
from app.models.cluster import Cluster as ClusterModel
from app.schemas.account import Account, AccountCreate, AccountUpdate
from app.schemas.account_health import HealthSettingsUpdate
from app.schemas.person import PersonWithAccounts
from app.services import archive_service
from app.services.archive_filter import apply_archive_flags, keep_archived_links
from pydantic import BaseModel
from typing import List as _List
from app.services.person_filter import PERSON_IDS_DESCRIPTION, person_ids_or_422

router = APIRouter()


@router.get("/accounts/health")
def accounts_health(account_ids: Optional[str] = Query(default=None, description="Comma separated account ids; all when empty"),
                    include_private: bool = Query(default=False, description="Without account_ids: also list personal accounts (they are always level no_data)"),
                    db: Session = Depends(get_db)):
    """Health score, level and reasons per account (see the module docstring)."""
    from app.services.account_health import health_for_accounts

    ids = None
    if account_ids:
        try:
            ids = [int(part) for part in account_ids.split(",") if part.strip()]
        except ValueError:
            raise HTTPException(status_code=422, detail="account_ids must be a comma separated list of integers")
    result = health_for_accounts(db, ids)
    if ids is None and not include_private:
        result = {k: v for k, v in result.items() if not v.get("personal")}
    return result


@router.put("/accounts/{account_id}/health-settings")
def update_health_settings(account_id: int, body: HealthSettingsUpdate, db: Session = Depends(get_db)):
    """Set or clear the manual health settings of one account; returns its new health."""
    from app.services.account_health import apply_settings

    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    try:
        return apply_settings(db, account, body.model_dump(exclude_unset=True))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/accounts", response_model=List[Account])
def list_accounts(
    skip: int = 0,
    limit: int = 100,
    regional_zuordnung: Optional[str] = None,
    person_id: Optional[int] = None,
    person_ids: Optional[str] = Query(default=None, description=PERSON_IDS_DESCRIPTION),
    include_archived: bool = False,
    archived_only: bool = False,
    exclude_personal: bool = Query(default=False, description="Drop personal accounts (used by \"Hide personal accounts\"); they are listed by default"),
    db: Session = Depends(get_db),
):
    """List all accounts with optional filtering (one person, or any of several with ``person_ids``)."""
    query = apply_archive_flags(db.query(AccountModel), AccountModel, include_archived, archived_only)
    if exclude_personal:
        query = query.filter(AccountModel.is_personal.is_(False))
    wanted_people = person_ids_or_422(person_id, person_ids)

    if regional_zuordnung:
        query = query.filter(AccountModel.regional_zuordnung == regional_zuordnung)
    if wanted_people:
        # Accounts where any of these people is assigned (one EXISTS subquery via person_accounts)
        query = query.filter(AccountModel.assigned_persons.any(PersonModel.id.in_(wanted_people)))

    # Build options list - eagerly load assigned persons (and their roles)
    options = [
        selectinload(AccountModel.assigned_persons).joinedload(PersonModel.role),
        selectinload(AccountModel.opportunities),
    ]

    options.append(selectinload(AccountModel.clusters))
    options.append(selectinload(AccountModel.assigned_customers))

    accounts = (
        query.options(*options)
        .order_by(AccountModel.id)
        .offset(skip)
        .limit(limit)
        .all()
    )
    
    account_ids = [account.id for account in accounts]
    stats = {}
    if account_ids:
        stats_rows = (
            db.query(
                NoteModel.account_id,
                func.count(NoteModel.id).label("notes_count"),
                func.max(func.coalesce(NoteModel.updated_at, NoteModel.created_at)).label(
                    "last_note_activity"
                ),
            )
            .filter(NoteModel.account_id.in_(account_ids))
            .group_by(NoteModel.account_id)
            .all()
        )
        stats = {
            row.account_id: {
                "notes_count": row.notes_count,
                "last_note_activity": row.last_note_activity,
            }
            for row in stats_rows
        }

    open_counts = open_action_item_counts(db, account_ids)

    for account in accounts:
        account.open_action_items_count = open_counts.get(account.id, 0)
        account_stats = stats.get(account.id, {})
        account.notes_count = account_stats.get("notes_count", 0)
        account.last_note_activity = account_stats.get("last_note_activity")
        # Only count opportunities that are actually Salesforce links
        opportunities = account.salesforce_opportunities or []
        salesforce_opportunities = [
            opp for opp in opportunities
            if opp.get("link") and (
                "lightning.force.com" in opp["link"].lower() or
                "salesforce.com" in opp["link"].lower() or
                "my.salesforce.com" in opp["link"].lower() or
                ".force.com" in opp["link"].lower()
            )
        ]
        account.opportunities_count = len(salesforce_opportunities)

    return [_hide_archived_clusters(Account.model_validate(account), include_archived or archived_only) for account in accounts]


def _hide_archived_clusters(schema, keep: bool = False):
    """Archived clusters are not shown on the account (it looks ungrouped); restore brings the grouping back."""
    if not keep and schema.clusters:
        schema.clusters = [c for c in schema.clusters if c.archived_at is None]
    return schema


def open_action_item_counts(db: Session, account_ids: List[int]) -> dict:
    """Open + in-progress, non-archived activities per account (accounts without any are absent)."""
    if not account_ids:
        return {}
    from app.services.counts import open_per_account  # the one definition of "open" (services/counts.py)

    return open_per_account(db, account_ids)


def _attach_note_stats(db: Session, account) -> None:
    """Set notes_count / last_note_activity on a single account (the list endpoint does this in bulk)."""
    row = (
        db.query(
            func.count(NoteModel.id),
            func.max(func.coalesce(NoteModel.updated_at, NoteModel.created_at)),
        )
        .filter(NoteModel.account_id == account.id)
        .one()
    )
    account.notes_count = row[0] or 0
    account.last_note_activity = row[1]
    account.open_action_items_count = open_action_item_counts(db, [account.id]).get(account.id, 0)


@router.get("/accounts/{account_id}", response_model=Account)
def get_account(account_id: int, db: Session = Depends(get_db)):
    """Get a single account by ID."""
    # Build options list - eagerly load assigned persons (and their roles)
    options = [
        joinedload(AccountModel.assigned_persons).joinedload(PersonModel.role),
        selectinload(AccountModel.opportunities),
    ]

    options.append(joinedload(AccountModel.clusters))

    account = (
        db.query(AccountModel)
        .options(*options)
        .filter(AccountModel.id == account_id)
        .first()
    )
    
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    
    _attach_note_stats(db, account)
    return _hide_archived_clusters(Account.model_validate(account))


class AccountBulkRequest(BaseModel):
    ids: List[int]
    action: str  # archive | restore
    dry_run: bool = False


@router.post("/accounts/bulk")
def bulk_accounts_endpoint(request: AccountBulkRequest, db: Session = Depends(get_db)):
    """Archive or restore up to 200 accounts in one transaction; per-id result list."""
    from app.services import bulk_actions

    try:
        return bulk_actions.bulk_accounts(db, request.ids, request.action, request.dry_run)
    except bulk_actions.BulkError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.post("/accounts/{account_id}/archive", response_model=Account)
def archive_account(account_id: int, db: Session = Depends(get_db)):
    """Archive an account (hidden everywhere by default, data untouched). Idempotent."""
    return _set_account_archived(account_id, True, db)


@router.post("/accounts/{account_id}/restore", response_model=Account)
def restore_account(account_id: int, db: Session = Depends(get_db)):
    """Bring an archived account back exactly as it was. Idempotent."""
    return _set_account_archived(account_id, False, db)


def _set_account_archived(account_id: int, archived: bool, db: Session):
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    archive_service.set_archived(db, account, archived)
    return get_account(account_id, db)


@router.get("/accounts/{account_id}/impact")
def account_impact(account_id: int, db: Session = Depends(get_db)):
    """Counts of what archive / purge / delete of this account touch."""
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    return archive_service.account_impact(db, account)


class PurgeContentRequest(BaseModel):
    confirm_name: str
    include: Optional[_List[str]] = None


@router.post("/accounts/{account_id}/purge-content")
def purge_account_content(account_id: int, body: PurgeContentRequest, db: Session = Depends(get_db)):
    """Permanently delete notes/activities/opportunities/files of an archived account (backup first)."""
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    try:
        return archive_service.purge_account_content(db, account, body.confirm_name, body.include)
    except archive_service.PurgeError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.get("/accounts/{account_id}/persons", response_model=List[PersonWithAccounts])
def list_account_persons(account_id: int, db: Session = Depends(get_db)):
    """List persons assigned to a specific account with their account assignments."""
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()

    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    persons = account.assigned_persons
    if not persons:
        return []

    results = []
    for person in persons:
        results.append(
            {
                "id": person.id,
                "name": person.name,
                "role_type": person.role_type,
                "role_id": person.role_id,
                "role": person.role,
                "show_in_main_filter": person.show_in_main_filter,
                "created_at": person.created_at,
                "archived_at": person.archived_at,
                "accounts": [
                    {
                        "id": acct.id,
                        "name": acct.name,
                        "regional_zuordnung": acct.regional_zuordnung,
                    }
                    for acct in person.accounts
                    if acct.archived_at is None
                ],
            }
        )

    return results


@router.post("/accounts", response_model=Account, status_code=201)
def create_account(account: AccountCreate, db: Session = Depends(get_db)):
    """Create a new account."""
    # Extract relationship inputs before creating account
    cluster_ids = account.cluster_ids or []
    assigned_person_ids = account.assigned_person_ids or []
    assigned_customer_ids = account.assigned_customer_ids or []
    account_data = account.model_dump(exclude={"cluster_ids", "assigned_person_ids", "assigned_customer_ids"})
    # Set the opportunities once the account is in the session, so note/activity ids can be checked
    opportunities_input = account_data.pop("salesforce_opportunities", None)

    db_account = AccountModel(**account_data)
    db.add(db_account)
    db.flush()  # Flush to get the account ID
    if opportunities_input:
        db_account.salesforce_opportunities = opportunities_input

    # Assign persons (team) if provided
    if assigned_person_ids:
        persons = db.query(PersonModel).filter(PersonModel.id.in_(assigned_person_ids)).all()
        found_ids = {p.id for p in persons}
        invalid_ids = set(assigned_person_ids) - found_ids
        if invalid_ids:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid person IDs: {sorted(invalid_ids)}",
            )
        db_account.assigned_persons = persons

    # Assign customers (external contacts) if provided
    if assigned_customer_ids:
        customers = db.query(CustomerModel).filter(CustomerModel.id.in_(assigned_customer_ids)).all()
        found_ids = {c.id for c in customers}
        invalid_ids = set(assigned_customer_ids) - found_ids
        if invalid_ids:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid customer IDs: {sorted(invalid_ids)}",
            )
        db_account.assigned_customers = customers

    # Assign clusters if provided (unknown ids are a client error)
    if cluster_ids:
        clusters = db.query(ClusterModel).filter(ClusterModel.id.in_(cluster_ids)).all()
        if len(clusters) != len(cluster_ids):
            found_ids = {c.id for c in clusters}
            invalid_ids = set(cluster_ids) - found_ids
            raise HTTPException(
                status_code=400,
                detail=f"Invalid cluster IDs: {sorted(invalid_ids)}"
            )
        db_account.clusters = clusters

    db.commit()
    db.refresh(db_account)

    # Load relationships
    db.refresh(db_account, ["assigned_persons", "assigned_customers", "clusters"])

    return _hide_archived_clusters(Account.model_validate(db_account))


@router.put("/accounts/{account_id}", response_model=Account)
def update_account(
    account_id: int,
    account_update: AccountUpdate,
    db: Session = Depends(get_db),
):
    """Update an account."""
    db_account = db.query(AccountModel).filter(AccountModel.id == account_id).first()

    if not db_account:
        raise HTTPException(status_code=404, detail="Account not found")

    # Extract relationship inputs if provided
    cluster_ids = account_update.cluster_ids
    # Preserve whether assigned_person_ids was explicitly sent (vs omitted)
    assigned_person_ids = account_update.assigned_person_ids
    assigned_persons_provided = "assigned_person_ids" in account_update.model_dump(exclude_unset=True)
    assigned_customer_ids = account_update.assigned_customer_ids
    assigned_customers_provided = "assigned_customer_ids" in account_update.model_dump(exclude_unset=True)
    update_data = account_update.model_dump(
        exclude_unset=True, exclude={"cluster_ids", "assigned_person_ids", "assigned_customer_ids"}
    )

    # Indexed metadata (name, personal flag) is part of every chunk: a change re-indexes the account's notes.
    reindex_needed = any(
        field in update_data and update_data[field] != getattr(db_account, field, None)
        for field in ("name", "is_personal")
    ) or assigned_persons_provided

    # Update fields
    for field, value in update_data.items():
        setattr(db_account, field, value)

    # Update assigned persons (team) if provided (even if empty list -> clear)
    if assigned_persons_provided:
        ids = assigned_person_ids or []
        if ids:
            persons = db.query(PersonModel).filter(PersonModel.id.in_(ids)).all()
            found_ids = {p.id for p in persons}
            invalid_ids = set(ids) - found_ids
            if invalid_ids:
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid person IDs: {sorted(invalid_ids)}",
                )
            db_account.assigned_persons = keep_archived_links(db_account.assigned_persons, persons)
        else:
            db_account.assigned_persons = keep_archived_links(db_account.assigned_persons, [])

    # Update assigned customers (external contacts) if provided (even if empty list -> clear)
    if assigned_customers_provided:
        ids = assigned_customer_ids or []
        if ids:
            customers = db.query(CustomerModel).filter(CustomerModel.id.in_(ids)).all()
            found_ids = {c.id for c in customers}
            invalid_ids = set(ids) - found_ids
            if invalid_ids:
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid customer IDs: {sorted(invalid_ids)}",
                )
            db_account.assigned_customers = keep_archived_links(db_account.assigned_customers, customers)
        else:
            db_account.assigned_customers = keep_archived_links(db_account.assigned_customers, [])

    # Update clusters if cluster_ids is provided (even if empty list)
    if cluster_ids is not None:
        if cluster_ids:
            clusters = db.query(ClusterModel).filter(ClusterModel.id.in_(cluster_ids)).all()
            if len(clusters) != len(cluster_ids):
                found_ids = {c.id for c in clusters}
                invalid_ids = set(cluster_ids) - found_ids
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid cluster IDs: {sorted(invalid_ids)}"
                )
            db_account.clusters = keep_archived_links(db_account.clusters, clusters)
        else:
            # Empty list means remove all clusters
            db_account.clusters = keep_archived_links(db_account.clusters, [])

    db.commit()
    db.refresh(db_account)
    if reindex_needed:
        from app.services.embedding_queue import note_ids_of_account, requeue_notes

        requeue_notes(db, note_ids_of_account(db, account_id))

    # Load relationships
    db.refresh(db_account, ["assigned_persons", "assigned_customers", "clusters"])

    _attach_note_stats(db, db_account)
    return _hide_archived_clusters(Account.model_validate(db_account))


@router.delete("/accounts/{account_id}", status_code=204)
def delete_account(account_id: int, db: Session = Depends(get_db)):
    """Delete an account."""
    db_account = db.query(AccountModel).filter(AccountModel.id == account_id).first()

    if not db_account:
        raise HTTPException(status_code=404, detail="Account not found")

    # Notes/activities go with the account via the ORM cascade; deals on other accounts may link them
    purge_account_refs(db, account_id)
    # The account's notes go with it (ORM cascade): remember them so their vectors can be removed.
    from app.models.note import Note as NoteModel
    from app.services.embedding_queue import forget_notes
    from app.services.image_refs import rehome_shared_images

    with including_deleted_notes(db):  # those in Recently deleted go too
        note_ids = [row[0] for row in db.query(NoteModel.id).filter(NoteModel.account_id == account_id).all()]
    rehome_shared_images(db, note_ids)  # pictures that notes of other accounts use stay with those notes
    db.delete(db_account)
    db.commit()
    forget_notes(note_ids)  # after the commit; never raises
    return None
