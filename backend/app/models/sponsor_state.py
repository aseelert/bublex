"""
Sponsor State Model
===================

Two numbers per database for the free note limit (``app/sponsor.py``, migration 0039):

    - ``grandfathered_notes``: how many notes the database held when the limit arrived. Such a database keeps
      that count as its limit.
    - ``starter_notes``: notes that came with a starter database; they are not counted against the free limit.

A key/value table. The sponsor token itself is NOT stored here (it lives in ``~/.config/bublex/sponsor.json``),
so a backup or an export never carries it.
"""
from sqlalchemy import Column, String

from app.database import Base


class SponsorState(Base):
    __tablename__ = "sponsor_state"

    key = Column(String(50), primary_key=True)
    value = Column(String(200), nullable=False)

    def __repr__(self):
        return f"<SponsorState({self.key}={self.value})>"
