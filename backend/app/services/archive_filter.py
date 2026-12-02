"""
Archive filter helpers
======================

One place that decides what "archived" means for accounts, people, customers and clusters
(``archived_at`` set = archived, NULL = active), so every list, count and cross-account view
hides archived rows the same way.

Personal accounts (``is_personal``) are handled the same way here: :func:`exclude_personal_accounts`,
:func:`scope_account_ids` (``include_private``). Cross-account views leave them out unless ``include_private``
is true; an explicit account selection always works.

Rules:
    - Archiving only sets ``archived_at`` on the entity. Its notes, activities and opportunities are NOT
      flipped one by one (so restore is exact); cross-account views exclude them with
      :func:`exclude_archived_accounts`.
    - Direct GET by id keeps working for archived rows.
    - List endpoints hide archived entities unless ``include_archived`` / ``archived_only`` is passed
      (:func:`apply_archive_flags`).
"""
from datetime import datetime, timezone
from typing import Iterable, Optional, Set

from sqlalchemy import or_, true
from sqlalchemy.orm import Session

from app.models.account import Account


def _archived_account_ids_subquery():
    return Account.__table__.select().with_only_columns(Account.__table__.c.id).where(
        Account.__table__.c.archived_at.isnot(None)
    )


def exclude_archived_accounts(query, account_column, include_archived: bool = False):
    """Hide rows that belong to an archived account (rows without an account stay visible).

    ``account_column`` is e.g. ``NoteModel.account_id`` or ``AccountModel.id``.
    """
    if include_archived:
        return query
    return query.filter(or_(account_column.is_(None), account_column.notin_(_archived_account_ids_subquery())))


def archived_account_ids(db: Session) -> Set[int]:
    """Ids of all archived accounts."""
    return {row[0] for row in db.query(Account.id).filter(Account.archived_at.isnot(None)).all()}


def is_account_archived(db: Session, account_id: Optional[int]) -> bool:
    if account_id is None:
        return False
    return db.query(Account.id).filter(Account.id == account_id, Account.archived_at.isnot(None)).first() is not None


def apply_archive_flags(query, model, include_archived: bool = False, archived_only: bool = False):
    """Entity list filter: active only (default), everything, or archived only."""
    if archived_only:
        return query.filter(model.archived_at.isnot(None))
    if include_archived:
        return query
    return query.filter(model.archived_at.is_(None))


def filter_active(items: Iterable):
    """In-memory variant for already loaded ORM objects."""
    return [item for item in items if getattr(item, "archived_at", None) is None]


def keep_archived_links(current: Iterable, new: Iterable) -> list:
    """``new`` plus the archived members of ``current`` that the (picker-filtered) ``new`` could not contain,
    so editing a list never silently drops links to archived rows (restore stays exact)."""
    result = list(new)
    ids = {item.id for item in result}
    result += [item for item in current if getattr(item, "archived_at", None) is not None and item.id not in ids]
    return result


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def personal_account_ids(db: Session) -> Set[int]:
    """Ids of all personal (private) accounts."""
    return {row[0] for row in db.query(Account.id).filter(Account.is_personal.is_(True)).all()}


def _personal_account_ids_subquery():
    return Account.__table__.select().with_only_columns(Account.__table__.c.id).where(
        Account.__table__.c.is_personal.is_(True)
    )


def exclude_personal_accounts(query, account_column, include_private: bool = False):
    """Hide rows that belong to a personal account (rows without an account stay visible).

    Use it in cross-account views only. A view scoped to one explicit account (``account_id`` /
    ``account_ids``) must not call it: an explicitly selected personal account always works.
    """
    if include_private:
        return query
    return query.filter(or_(account_column.is_(None), account_column.notin_(_personal_account_ids_subquery())))


def not_personal_clause(account_column, include_private: bool = False):
    """Same rule as :func:`exclude_personal_accounts` as a filter expression (for ``.filter(...)`` lists)."""
    if include_private:
        return true()
    return or_(account_column.is_(None), account_column.notin_(_personal_account_ids_subquery()))


def is_account_personal(db: Session, account_id: Optional[int]) -> bool:
    if account_id is None:
        return False
    return db.query(Account.id).filter(Account.id == account_id, Account.is_personal.is_(True)).first() is not None


def scope_account_ids(db: Session, account_ids: Optional[Iterable[int]], include_private: bool = False) -> Optional[list]:
    """Scope a (possibly empty) account id filter to active accounts.

    Archived accounts are always dropped. Personal accounts are dropped from the "all accounts" case unless
    ``include_private`` is true; an explicitly listed personal account stays (it is "explicitly selected").
    Nothing to exclude: returned unchanged (None stays None, so nothing changes for the common case).
    Otherwise: None becomes "all allowed ids", an explicit list loses the archived ids. Never returns an
    empty list (callers treat falsy as "no filter"): when nothing is left it is ``[0]`` which matches no row.
    """
    archived = archived_account_ids(db)
    explicit = list(account_ids) if account_ids else None
    personal = set() if (include_private or explicit) else personal_account_ids(db)
    if not archived and not personal:
        return explicit
    if explicit:
        scoped = [i for i in explicit if i not in archived]
    else:
        q = db.query(Account.id).filter(Account.archived_at.is_(None))
        if not include_private:
            q = q.filter(Account.is_personal.is_(False))
        scoped = [row[0] for row in q.all()]
    return scoped or [0]
