"""
Opportunity Models
==================

SQLAlchemy ORM models for the opportunities & links of an account (Salesforce
opportunities, Box folders, Mural boards, ...). They used to be a JSON list on
``accounts.salesforce_opportunities`` addressed by position ("account_id:index"),
so a delete or reorder shifted every later id. They are now real rows with a stable
integer id (migration 0011 copied the JSON across).

Models:
    - Opportunity: one link/opportunity of an account
    - OpportunityNote: join opportunity <-> note
    - OpportunityActionItem: join opportunity <-> action item (activity)

Opportunity Fields:
    - id: Primary key (stable, never reused for another deal)
    - account_id: Foreign key to accounts (cascade delete)
    - title, link: Display name and URL (required)
    - archived: Hidden from the default lists when true
    - stage, outcome, amount, currency, last_checked: Optional pipeline details
      (outcome only with stage 'closed'; amount without FX, currency e.g. EUR)
    - sf_id: Salesforce 006... id parsed from the link (kept in sync on link change)
    - position: Order within the account (the old list index)
    - created_at, updated_at: Timestamps

Related Files:
    - app/models/account.py: Account.opportunities and the computed
      Account.salesforce_opportunities compat view
    - app/api/opportunities.py: REST API
    - app/api/mcp_manage.py: MCP tools
    - app/migrations/scripts/m0011_opportunities_table.py: JSON -> table copy
"""
from sqlalchemy import Boolean, Column, Date, DateTime, Float, ForeignKey, Index, Integer, String, func
from sqlalchemy.orm import relationship, validates

from app.database import Base
from app.models.account import extract_sf_id


class OpportunityNote(Base):
    """Many-to-many relationship between opportunities and notes."""

    __tablename__ = "opportunity_notes"

    opportunity_id = Column(Integer, ForeignKey("opportunities.id", ondelete="CASCADE"), primary_key=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True, index=True)

    opportunity = relationship("Opportunity", back_populates="note_links")


class OpportunityActionItem(Base):
    """Many-to-many relationship between opportunities and action items (activities).

    The old ``note_ids`` JSON array could hold activity ids next to note ids; a
    separate join keeps both kinds addressable without ambiguous ids.
    """

    __tablename__ = "opportunity_action_items"

    opportunity_id = Column(Integer, ForeignKey("opportunities.id", ondelete="CASCADE"), primary_key=True)
    action_item_id = Column(Integer, ForeignKey("action_items.id", ondelete="CASCADE"), primary_key=True, index=True)

    opportunity = relationship("Opportunity", back_populates="action_item_links")


class Opportunity(Base):
    """An opportunity or external link of an account."""

    __tablename__ = "opportunities"
    # AUTOINCREMENT: without it SQLite hands the id of a deleted newest row to the next new deal,
    # so a stale client/LLM holding the old id would edit or delete the wrong one.
    __table_args__ = (
        Index("ix_opportunities_stage", "stage"),
        Index("ix_opportunities_archived_stage", "archived", "stage"),
        Index("ix_opportunities_last_checked", "last_checked"),
        {"sqlite_autoincrement": True},
    )

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(500), nullable=False)
    link = Column(String(2000), nullable=False)
    archived = Column(Boolean, nullable=False, default=False, server_default="0")
    stage = Column(String, nullable=True)
    outcome = Column(String, nullable=True)
    amount = Column(Float, nullable=True)
    currency = Column(String(3), nullable=True)
    last_checked = Column(Date, nullable=True)
    sf_id = Column(String, nullable=True, index=True)
    position = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    account = relationship("Account", back_populates="opportunities")
    note_links = relationship(
        "OpportunityNote", back_populates="opportunity", cascade="all, delete-orphan",
        order_by="OpportunityNote.note_id", lazy="selectin",
    )
    action_item_links = relationship(
        "OpportunityActionItem", back_populates="opportunity", cascade="all, delete-orphan",
        order_by="OpportunityActionItem.action_item_id", lazy="selectin",
    )

    def __repr__(self):
        return f"<Opportunity(id={self.id}, account_id={self.account_id}, title='{self.title}')>"

    @validates("link")
    def _sync_sf_id(self, _key, value):
        self.sf_id = extract_sf_id(value)
        return value

    @property
    def note_ids(self):
        return sorted(link.note_id for link in self.note_links)

    @property
    def action_item_ids(self):
        return sorted(link.action_item_id for link in self.action_item_links)

    def set_note_ids(self, note_ids):
        """Make the linked notes exactly ``note_ids`` (callers validate that they exist)."""
        wanted = list(dict.fromkeys(note_ids))
        keep = set(wanted)
        self.note_links = [link for link in self.note_links if link.note_id in keep]
        have = {link.note_id for link in self.note_links}
        self.note_links.extend(OpportunityNote(note_id=nid) for nid in wanted if nid not in have)

    def change_note_ids(self, add, remove):
        """Link ``add`` and unlink ``remove``; every other linked note stays."""
        gone = set(remove)
        self.set_note_ids([nid for nid in self.note_ids if nid not in gone] + list(add))

    def set_action_item_ids(self, action_item_ids):
        wanted = list(dict.fromkeys(action_item_ids))
        keep = set(wanted)
        self.action_item_links = [link for link in self.action_item_links if link.action_item_id in keep]
        have = {link.action_item_id for link in self.action_item_links}
        self.action_item_links.extend(OpportunityActionItem(action_item_id=aid) for aid in wanted if aid not in have)

    def to_dict(self):
        """The entry shape of the old JSON list (plus ``id``): optional pipeline keys only when set."""
        entry = {
            "id": self.id,
            "title": self.title,
            "link": self.link,
            "note_ids": self.note_ids,
            "archived": bool(self.archived),
        }
        if self.stage:
            entry["stage"] = self.stage
        if self.outcome:
            entry["outcome"] = self.outcome
        if self.amount is not None:
            entry["amount"] = self.amount
        if self.currency:
            entry["currency"] = self.currency
        if self.last_checked:
            entry["last_checked"] = self.last_checked.isoformat()
        return entry
