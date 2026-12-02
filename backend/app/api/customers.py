"""Customer API endpoints.

CRUD + account assignment for the external customer-contact entity. Modeled
closely on app/api/persons.py.
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.account import Account as AccountModel
from app.models.customer import Customer as CustomerModel
from app.schemas.customer import (
    Customer,
    CustomerCreate,
    CustomerUpdate,
    CustomerWithAccounts,
    CustomerAccountSummary,
)

from app.services import archive_service
from app.services.archive_filter import apply_archive_flags, keep_archived_links

router = APIRouter()


def _get_customer_accounts(customer: CustomerModel) -> List[CustomerAccountSummary]:
    """Get all accounts a customer is assigned to (via customer_accounts join)."""
    return [
        CustomerAccountSummary(
            id=account.id,
            name=account.name,
            regional_zuordnung=account.regional_zuordnung,
        )
        for account in customer.accounts
        if account.archived_at is None  # an archived account is not shown on the customer
    ]


def _to_with_accounts(customer: CustomerModel) -> CustomerWithAccounts:
    return CustomerWithAccounts(
        id=customer.id,
        name=customer.name,
        title=customer.title,
        email=customer.email,
        phone=customer.phone,
        address=customer.address,
        created_at=customer.created_at,
        archived_at=customer.archived_at,
        accounts=_get_customer_accounts(customer),
    )


@router.get("/customers", response_model=List[CustomerWithAccounts])
def list_customers(
    skip: int = 0,
    limit: int = 100,
    account_id: Optional[int] = None,
    include_archived: bool = False,
    archived_only: bool = False,
    db: Session = Depends(get_db),
):
    """List all customers, optionally filtered by assigned account, including their accounts.

    Archived customers are hidden unless ``include_archived=true`` (all) or ``archived_only=true``.
    """
    query = apply_archive_flags(db.query(CustomerModel), CustomerModel, include_archived, archived_only)

    if account_id is not None:
        query = query.filter(CustomerModel.accounts.any(AccountModel.id == account_id))

    customers = query.order_by(CustomerModel.id).offset(skip).limit(limit).all()

    return [_to_with_accounts(customer) for customer in customers]


@router.get("/customers/{customer_id}", response_model=CustomerWithAccounts)
def get_customer(customer_id: int, db: Session = Depends(get_db)):
    """Get a single customer by ID with assigned accounts."""
    customer = db.query(CustomerModel).filter(CustomerModel.id == customer_id).first()

    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    return _to_with_accounts(customer)


@router.post("/customers/{customer_id}/archive", response_model=CustomerWithAccounts)
def archive_customer(customer_id: int, db: Session = Depends(get_db)):
    """Archive a customer contact: hidden from pickers, stays on existing notes and activities. Idempotent."""
    return _set_archived(customer_id, True, db)


@router.post("/customers/{customer_id}/restore", response_model=CustomerWithAccounts)
def restore_customer(customer_id: int, db: Session = Depends(get_db)):
    """Bring an archived customer back. Idempotent."""
    return _set_archived(customer_id, False, db)


def _set_archived(customer_id: int, archived: bool, db: Session):
    customer = db.query(CustomerModel).filter(CustomerModel.id == customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    archive_service.set_archived(db, customer, archived)
    return _to_with_accounts(customer)


@router.post("/customers", response_model=Customer, status_code=201)
def create_customer(customer: CustomerCreate, db: Session = Depends(get_db)):
    """Create a new customer."""
    db_customer = CustomerModel(**customer.model_dump())
    db.add(db_customer)
    db.commit()
    db.refresh(db_customer)
    return db_customer


@router.put("/customers/{customer_id}", response_model=Customer)
def update_customer(
    customer_id: int,
    customer_update: CustomerUpdate,
    db: Session = Depends(get_db),
):
    """Update a customer."""
    db_customer = db.query(CustomerModel).filter(CustomerModel.id == customer_id).first()

    if not db_customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    update_data = customer_update.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(db_customer, field, value)

    db.commit()
    db.refresh(db_customer)
    return db_customer


@router.delete("/customers/{customer_id}", status_code=204)
def delete_customer(customer_id: int, db: Session = Depends(get_db)):
    """Delete a customer."""
    db_customer = db.query(CustomerModel).filter(CustomerModel.id == customer_id).first()

    if not db_customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    db.delete(db_customer)
    db.commit()
    return None


@router.put("/customers/{customer_id}/accounts", response_model=CustomerWithAccounts)
def update_customer_accounts(
    customer_id: int,
    account_ids: List[int],
    db: Session = Depends(get_db),
):
    """Set the accounts a customer is assigned to (via customer_accounts).

    Replaces the full set of customer<->account links for this customer,
    mirroring the persons /accounts endpoint.
    """
    customer = db.query(CustomerModel).filter(CustomerModel.id == customer_id).first()

    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    if account_ids:
        accounts = db.query(AccountModel).filter(AccountModel.id.in_(account_ids)).all()
        found_ids = {a.id for a in accounts}
        invalid_ids = set(account_ids) - found_ids
        if invalid_ids:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid account IDs: {sorted(invalid_ids)}",
            )
        customer.accounts = keep_archived_links(customer.accounts, accounts)
    else:
        customer.accounts = keep_archived_links(customer.accounts, [])

    db.commit()
    db.refresh(customer)

    return _to_with_accounts(customer)
