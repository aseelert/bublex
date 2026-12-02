"""
Default account for account-less activities
===========================================

Activities (action items) are stored with a required ``account_id`` so every
existing account-based workflow keeps working. General or internal activities
that do not belong to a customer are represented by a configurable *default
account* instead of a nullable column, which avoids any schema change.

Configuration:
    DEFAULT_ACTIVITY_ACCOUNT_NAME  Name of the default account (default
                                   "General Activities"). Looked up
                                   case-insensitively and created in the
                                   "Global" region on first use.

Analytics:
    The default account is excluded from per-account (customer) rankings via
    ``default_account_id`` so general work does not distort account analytics.
"""
import os
from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel

DEFAULT_ACCOUNT_REGION = "Global"


def default_account_name() -> str:
    return os.getenv("DEFAULT_ACTIVITY_ACCOUNT_NAME", "").strip() or "General Activities"


def find_default_account(db: Session) -> Optional[AccountModel]:
    """Return the default account if it already exists."""
    return (
        db.query(AccountModel)
        .filter(func.lower(AccountModel.name) == default_account_name().lower())
        .order_by(AccountModel.id)
        .first()
    )


def get_or_create_default_account(db: Session) -> AccountModel:
    """Return the default account, creating it on first use."""
    account = find_default_account(db)
    if account is None:
        account = AccountModel(name=default_account_name(), regional_zuordnung=DEFAULT_ACCOUNT_REGION)
        db.add(account)
        db.flush()
    return account


def default_account_id(db: Session) -> Optional[int]:
    """ID of the default account, or None if it has not been created yet."""
    account = find_default_account(db)
    return account.id if account else None
