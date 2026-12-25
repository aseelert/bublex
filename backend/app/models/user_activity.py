"""
User Activity Models
====================

SQLAlchemy ORM models for tracking user activity and favorites.

Models:
    - UserFavorite: Bookmarked accounts and notes
    - RecentItem: Recently accessed items

UserFavorite Fields:
    - id: Primary key
    - user_id: User identifier (for multi-user support)
    - item_type: Type of item (account, note, action_item)
    - item_id: ID of the favorited item
    - created_at: When favorited

RecentItem Fields:
    - id: Primary key
    - user_id: User identifier
    - item_type: Type of item (account, note, action_item)
    - item_id: ID of the accessed item
    - accessed_at: Last access timestamp

Related Files:
    - app/api/user_activity.py: CRUD operations
    - frontend/src/hooks/useRecentItems.ts: Recent items hook
    - frontend/src/hooks/useFavorites.ts: Favorites hook
"""
from sqlalchemy import Column, Integer, String, DateTime, event, func, UniqueConstraint
from sqlalchemy.orm import relationship
import enum

from app.database import Base


class ItemType(str, enum.Enum):
    """Enum for item types."""
    ACCOUNT = "account"
    NOTE = "note"
    ACTION_ITEM = "action_item"


class UserFavorite(Base):
    """User favorites/bookmarks model."""

    __tablename__ = "user_favorites"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String, default="default_user", nullable=False, index=True)
    item_type = Column(String, nullable=False)
    item_id = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # Ensure no duplicate favorites
    __table_args__ = (
        UniqueConstraint('user_id', 'item_type', 'item_id', name='unique_favorite'),
    )

    def __repr__(self):
        return f"<UserFavorite(user={self.user_id}, type='{self.item_type}', id={self.item_id})>"


class RecentItem(Base):
    """Recently accessed items model."""

    __tablename__ = "recent_items"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String, default="default_user", nullable=False, index=True)
    item_type = Column(String, nullable=False)
    item_id = Column(Integer, nullable=False)
    accessed_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Ensure no duplicate recent items (update accessed_at instead)
    __table_args__ = (
        UniqueConstraint('user_id', 'item_type', 'item_id', name='unique_recent_item'),
    )

    def __repr__(self):
        return f"<RecentItem(user={self.user_id}, type='{self.item_type}', id={self.item_id})>"


def drop_with(model, item_type: ItemType) -> None:
    """These tables have no foreign key: the rows about an item go when the item is deleted, whoever deletes it."""

    @event.listens_for(model, "after_delete")
    def _drop(mapper, connection, item):
        for table in (UserFavorite.__table__, RecentItem.__table__):
            connection.execute(table.delete().where(table.c.item_type == item_type.value, table.c.item_id == item.id))
