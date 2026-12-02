"""
Saved View Model
================

A named, reusable filter preset ("saved view" / smart list), stored on the server so it follows
the user across browsers instead of living in one browser's localStorage (BL-032).

Fields:
    - scope: which list the view belongs to: ``accounts`` (the Filters menu), ``notes`` or
      ``activities``
    - name: label shown in the UI, unique per scope (ignoring case)
    - filters: JSON object with the filter values; the keys depend on the scope (see
      app/api/saved_views.py)
    - position: order inside the scope (lowest first)

Related Files:
    - app/api/saved_views.py: REST endpoints and filter documentation
    - app/api/mcp_manage.py: bublex_*_saved_view(s) tools
    - app/migrations/scripts/m0018_saved_views.py: creates the table on upgraded databases
"""
from sqlalchemy import JSON, Column, DateTime, Integer, String, UniqueConstraint, func

from app.database import Base

SAVED_VIEW_SCOPES = ("accounts", "notes", "activities")


class SavedView(Base):
    """A saved filter combination."""

    __tablename__ = "saved_views"
    __table_args__ = (UniqueConstraint("scope", "name", name="uq_saved_views_scope_name"),)

    id = Column(Integer, primary_key=True, index=True)
    scope = Column(String(20), nullable=False, index=True)
    name = Column(String(80), nullable=False)
    filters = Column(JSON, nullable=False, default=dict)
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<SavedView(id={self.id}, scope='{self.scope}', name='{self.name}')>"
