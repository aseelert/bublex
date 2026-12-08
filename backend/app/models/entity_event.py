"""
Entity Event Model
==================

Append-only change history (the "History" popovers and ``bublex_get_history``). One row per create, update, archive,
restore or delete of an account, activity (action item), opportunity, person, customer contact, and per create /
archive / restore / delete of a note (notes keep their own versions, so their text changes are not repeated here).

Fields:
    - entity_type: ``account`` | ``activity`` | ``opportunity`` | ``person`` | ``customer`` | ``note`` | ``history``
      (``history`` rows record a retention sweep: how many old rows were removed)
    - entity_id: id of the record (no foreign key: the history outlives the record)
    - account_id: the account the record belongs to (NULL for people, customers and sweeps)
    - label: title or name of the record when the event happened (so a deleted record can still be named);
      ``(sensitive note)`` for sensitive notes
    - action: ``create`` | ``update`` | ``archive`` | ``restore`` | ``delete``
    - changed_fields: JSON ``{field: [old, new]}``; long text is cut. Never the text of a sensitive note.
    - source: ``ui`` | ``mcp`` | ``assistant`` | ``import`` | ``system``
    - created_at: naive UTC

Related Files:
    - app/services/entity_history.py: the single hook that writes the rows, the prune sweep and the query
    - app/api/history.py: GET /api/history
    - app/api/mcp.py: bublex_get_history
    - app/migrations/scripts/m0034_entity_events.py: creates the table on upgraded databases
"""
from sqlalchemy import JSON, Column, DateTime, Index, Integer, String

from app.database import Base


class EntityEvent(Base):
    """One change to one record."""

    __tablename__ = "entity_events"
    __table_args__ = (Index("ix_entity_events_entity", "entity_type", "entity_id"),)

    id = Column(Integer, primary_key=True, index=True)
    entity_type = Column(String(20), nullable=False)
    entity_id = Column(Integer, nullable=False)
    account_id = Column(Integer, nullable=True, index=True)
    label = Column(String(200), nullable=True)
    action = Column(String(10), nullable=False)
    changed_fields = Column(JSON, nullable=True)
    source = Column(String(10), nullable=False, default="ui")
    created_at = Column(DateTime, nullable=False, index=True)

    def __repr__(self):
        return f"<EntityEvent(id={self.id}, {self.entity_type}#{self.entity_id} {self.action} via {self.source})>"
