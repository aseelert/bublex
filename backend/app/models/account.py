"""
Account Model
=============

SQLAlchemy ORM model for customer accounts.

Fields:
    - id: Primary key
    - name: Account/customer name (required)
    - regional_zuordnung: Regional assignment (e.g., "Bayern", "NRW")
    - location_city, location_address: Account location
    - salesforce_opportunities: legacy JSON column, frozen after migration 0011 (opportunities now live in the opportunities table)
    - created_at, updated_at: Timestamps

Relationships:
    - assigned_persons → Person (many-to-many via person_accounts join table).
      Each assigned person carries its own role via person.role.
    - notes → Note (one-to-many, cascade delete)
    - action_items → ActionItem (one-to-many, cascade delete)
    - opportunities → Opportunity (one-to-many, cascade delete)

Properties:
    - salesforce_opportunities: computed compat view of ``opportunities`` (list of dicts); the setter syncs rows
    - salesforce_opportunities_links: Legacy JSON getter/setter

Related Files:
    - app/api/accounts.py: CRUD operations for accounts
    - app/models/note.py: Notes belong to accounts
    - app/models/person.py: Persons assigned to accounts
    - app/models/action_item.py: Action items belong to accounts
    - app/schemas/account.py: Pydantic schemas for API

Used By:
    - Notes use account_id foreign key
    - Embeddings include account_name for context
    - AI chat can filter by account
"""
import json
import re
from datetime import date
from typing import List, Optional

from sqlalchemy import Boolean, Column, Date, Integer, String, DateTime, Table, ForeignKey, Text, func
from sqlalchemy.orm import relationship

from app.database import Base
from app.models.user_activity import ItemType, drop_with


OPPORTUNITY_STAGES = ("engage", "qualify", "design", "propose", "negotiate", "closing", "closed")
OPPORTUNITY_OUTCOMES = ("won", "lost")
_SF_ID_RE = re.compile(r"/Opportunity/(006[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?)", re.IGNORECASE)


def extract_sf_id(link: Optional[str]) -> Optional[str]:
    """Salesforce opportunity ID (006...) from a lightning/classic URL, if present."""
    if not link:
        return None
    match = _SF_ID_RE.search(link)
    return match.group(1) if match else None


def normalize_opportunity_extras(item: dict) -> dict:
    """Validate the optional pipeline keys of an opportunity entry.

    Used by the ``salesforce_opportunities`` compat setter. Invalid or empty
    values are dropped instead of raising so a bad entry never breaks reading
    an account. ``outcome`` is only kept for stage ``closed``.
    """
    extras: dict = {}
    stage = item.get("stage")
    if isinstance(stage, str) and stage.strip().lower() in OPPORTUNITY_STAGES:
        extras["stage"] = stage.strip().lower()
    outcome = item.get("outcome")
    if (
        extras.get("stage") == "closed"
        and isinstance(outcome, str)
        and outcome.strip().lower() in OPPORTUNITY_OUTCOMES
    ):
        extras["outcome"] = outcome.strip().lower()
    amount = item.get("amount")
    if isinstance(amount, (int, float)) and not isinstance(amount, bool) and amount >= 0:
        extras["amount"] = amount
    currency = item.get("currency")
    if isinstance(currency, str) and currency.strip():
        extras["currency"] = currency.strip().upper()[:3]
    last_checked = item.get("last_checked")
    if isinstance(last_checked, str):
        try:
            extras["last_checked"] = date.fromisoformat(last_checked.strip()[:10]).isoformat()
        except ValueError:
            pass
    return extras

# Association table for many-to-many relationship between persons and accounts.
# A person has exactly ONE role, so the "role on an account" is always
# person.role -> this join is person<->account only (not a 3-way table).
person_accounts = Table(
    'person_accounts',
    Base.metadata,
    Column('person_id', Integer, ForeignKey('persons.id', ondelete='CASCADE'), primary_key=True),
    Column('account_id', Integer, ForeignKey('accounts.id', ondelete='CASCADE'), primary_key=True),
)


class Account(Base):
    """Account model representing customer accounts."""

    __tablename__ = "accounts"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, index=True)
    regional_zuordnung = Column(String, nullable=True, index=True)
    location_city = Column(String, nullable=True)
    location_address = Column(String, nullable=True)
    salesforce_opportunities_link = Column(String, nullable=True)
    _salesforce_opportunities_links = Column("salesforce_opportunities_links", Text, nullable=True)
    # Legacy JSON list: read-only since migration 0011 (kept one release as a rollback copy; nothing writes it)
    _salesforce_opportunities = Column("salesforce_opportunities", Text, nullable=True)
    icon_name = Column(String, nullable=True)  # Icon name from lucide-react (e.g., "Building2", "Shield")
    color = Column(String, nullable=True)  # Background hex color code (e.g., "#00634B")
    icon_color = Column(String, nullable=True)  # Icon hex color code (e.g., "#FFFFFF")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    archived_at = Column(DateTime(timezone=True), nullable=True, index=True)  # NULL = active; set = archived (hidden, restorable)

    # Personal account (migration 0030): a private space; cross-account views leave it out unless include_private
    is_personal = Column(Boolean, nullable=False, default=False, server_default="0")

    # Manual health settings (migration 0029); all NULL = automatic. See app/services/account_health.py.
    health_cadence_days = Column(Integer, nullable=True)  # expected contact rhythm; replaces stale_account_days for this account
    health_snooze_until = Column(Date, nullable=True)  # shown as "snoozed" (neutral) until this date
    health_override_level = Column(String, nullable=True)  # good | watch | risk
    health_override_until = Column(Date, nullable=True)  # NULL = until removed
    health_note = Column(Text, nullable=True)

    # NOTE: The 9 legacy per-role slot FK columns (cross_sales_manager_id,
    # sales_professional_id, atl_id, data_platform_sales_id, ai_techsales_id,
    # data_techsales_id, business_automation_techsales_id, security_techsales_id,
    # architect_id) still exist physically in the SQLite table but are no longer
    # mapped by the ORM. Assignment now happens via the person_accounts join
    # table (see assigned_persons below). The migration in database.py reads the
    # legacy columns once to backfill person_accounts.

    # Relationships
    notes = relationship("Note", back_populates="account", cascade="all, delete-orphan", order_by="Note.position")
    action_items = relationship("ActionItem", back_populates="account", cascade="all, delete-orphan", order_by="ActionItem.position")
    recurring_action_items = relationship("RecurringActionItem", back_populates="account", cascade="all, delete-orphan")
    # Opportunities & links (stable ids); salesforce_opportunities below is the computed compat view.
    opportunities = relationship("Opportunity", back_populates="account", cascade="all, delete-orphan", order_by="Opportunity.position, Opportunity.id")
    
    # Many-to-many relationship with clusters
    # Use lazy='select' to avoid eager loading issues if table doesn't exist
    clusters = relationship(
        "Cluster",
        secondary="account_clusters",  # String reference - SQLAlchemy will resolve it
        back_populates="accounts",
        lazy='select'  # Lazy load to avoid errors if table doesn't exist
    )

    # Many-to-many relationship with persons (team assignment) via person_accounts
    # Use lazy='select' to avoid eager loading issues if table doesn't exist
    assigned_persons = relationship(
        "Person",
        secondary=person_accounts,
        back_populates="accounts",
        lazy='select'
    )

    # Many-to-many relationship with external customer contacts via
    # customer_accounts (mirrors assigned_persons / person_accounts).
    assigned_customers = relationship(
        "Customer",
        secondary="customer_accounts",
        back_populates="accounts",
        lazy='select'
    )

    def __repr__(self):
        return f"<Account(id={self.id}, name='{self.name}')>"

    @property
    def salesforce_opportunities_links(self) -> List[str]:
        if self._salesforce_opportunities_links:
            try:
                data = json.loads(self._salesforce_opportunities_links)
                if isinstance(data, list):
                    return [item for item in data if isinstance(item, str)]
            except json.JSONDecodeError:
                pass
        if self.salesforce_opportunities_link:
            return [self.salesforce_opportunities_link]
        return []

    @salesforce_opportunities_links.setter
    def salesforce_opportunities_links(self, value: Optional[List[str]]):
        if not value:
            self._salesforce_opportunities_links = None
            return
        filtered = [item for item in value if isinstance(item, str) and item.strip()]
        self._salesforce_opportunities_links = json.dumps(filtered)

    @property
    def salesforce_opportunities(self) -> List[dict]:
        """Computed view of the ``opportunities`` rows in the old JSON entry shape (plus ``id``).

        Kept so existing readers (account responses, embedding text, the UI's
        whole-list account update) keep working; new code should use ``opportunities``.
        """
        return [opp.to_dict() for opp in self.opportunities]

    @salesforce_opportunities.setter
    def salesforce_opportunities(self, value: Optional[List[dict]]):
        """Replace the account's opportunities with ``value`` (the old whole-list semantics).

        Entries are matched to existing rows by ``id`` (when it belongs to this account),
        else by link, so ids stay stable across a list round trip; unmatched rows are
        deleted and unmatched entries created. ``note_ids`` / ``action_item_ids`` are only
        touched when the entry carries them. Unknown note/action item ids are dropped; on an
        account that is not in a session yet (cannot be checked) all of them are dropped.
        """
        from sqlalchemy.orm import object_session

        from app.models.action_item import ActionItem
        from app.models.note import Note
        from app.models.opportunity import Opportunity

        existing = list(self.opportunities)
        by_id = {opp.id: opp for opp in existing if opp.id is not None}
        by_link = {}
        for opp in existing:
            by_link.setdefault(opp.link, opp)
        session = object_session(self)

        def known(model, ids):
            ids = [i for i in ids if isinstance(i, int) and not isinstance(i, bool)]
            if not ids:
                return ids
            if session is None:
                # Transient account: nothing can be checked against the database, and an
                # unchecked id would become a dangling join row. Drop them; assign the
                # opportunities again once the account is in a session to keep the links.
                return []
            found = {row[0] for row in session.query(model.id).filter(model.id.in_(ids))}
            return [i for i in ids if i in found]

        used, result = set(), []
        for item in value or []:
            if not isinstance(item, dict):
                continue
            title, link = item.get("title"), item.get("link")
            if not (isinstance(title, str) and title.strip() and isinstance(link, str) and link.strip()):
                continue
            link = link.strip()
            item_id = item.get("id")
            opp = by_id.get(item_id) if isinstance(item_id, int) else None
            if opp is None or id(opp) in used:
                opp = by_link.get(link)
            if opp is None or id(opp) in used:
                opp = Opportunity()
            used.add(id(opp))
            opp.title = title.strip()
            opp.link = link
            opp.archived = bool(item.get("archived", False))
            extras = normalize_opportunity_extras(item)
            opp.stage = extras.get("stage")
            opp.outcome = extras.get("outcome")
            opp.amount = extras.get("amount")
            opp.currency = extras.get("currency")
            opp.last_checked = date.fromisoformat(extras["last_checked"]) if "last_checked" in extras else None
            if isinstance(item.get("note_ids"), list):
                opp.set_note_ids(known(Note, item["note_ids"]))
            elif isinstance(item.get("note_id"), int):
                opp.set_note_ids(known(Note, [item["note_id"]]))
            if isinstance(item.get("action_item_ids"), list):
                opp.set_action_item_ids(known(ActionItem, item["action_item_ids"]))
            result.append(opp)
        for position, opp in enumerate(result):
            opp.position = position
        self.opportunities = result


drop_with(Account, ItemType.ACCOUNT)
