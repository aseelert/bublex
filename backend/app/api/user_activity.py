"""
User Activity API Endpoints
============================

REST API endpoints for managing favorites and recent items.

Endpoints:
    GET  /favorites                    - List all favorites
    POST /favorites                    - Add to favorites
    DELETE /favorites/{id}             - Remove from favorites
    GET  /recent-items                 - List recent items
    POST /recent-items/track           - Track item access
    DELETE /recent-items               - Clear recent items

Related Files:
    - app/models/user_activity.py: UserFavorite and RecentItem models
    - frontend/src/hooks/useFavorites.ts: Favorites hook
    - frontend/src/hooks/useRecentItems.ts: Recent items hook
"""
import logging
from typing import List
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import desc
from pydantic import BaseModel

from app.database import get_db
from app.models.user_activity import UserFavorite as UserFavoriteModel, RecentItem as RecentItemModel, ItemType
from app.models.account import Account as AccountModel
from app.models.note import Note as NoteModel
from app.models.action_item import ActionItem as ActionItemModel

router = APIRouter()
logger = logging.getLogger(__name__)


class FavoriteCreate(BaseModel):
    """Schema for creating a favorite."""
    item_type: str
    item_id: int


class FavoriteResponse(BaseModel):
    """Schema for favorite response."""
    id: int
    item_type: str
    item_id: int
    created_at: str
    item_title: str | None = None
    item_subtitle: str | None = None

    class Config:
        from_attributes = True


class RecentItemCreate(BaseModel):
    """Schema for tracking recent item."""
    item_type: str
    item_id: int


class RecentItemResponse(BaseModel):
    """Schema for recent item response."""
    id: int
    item_type: str
    item_id: int
    accessed_at: str
    item_title: str | None = None
    item_subtitle: str | None = None

    class Config:
        from_attributes = True


def _require_note(item_type: str, item_id: int, db: Session) -> None:
    """404 for a note that is gone or in Recently deleted."""
    if item_type == ItemType.NOTE.value and db.query(NoteModel.id).filter(NoteModel.id == item_id).first() is None:
        raise HTTPException(status_code=404, detail="Note not found")


def _get_item_details(item_type: str, item_id: int, db: Session) -> tuple[str | None, str | None]:
    """Get title and subtitle for an item."""
    try:
        if item_type == ItemType.ACCOUNT.value:
            account = db.query(AccountModel).filter(AccountModel.id == item_id).first()
            if account:
                return account.name, f"{account.notes_count or 0} notes"
        elif item_type == ItemType.NOTE.value:
            note = db.query(NoteModel).filter(NoteModel.id == item_id).first()
            if note:
                account = db.query(AccountModel).filter(AccountModel.id == note.account_id).first()
                return note.title, account.name if account else None
        elif item_type == ItemType.ACTION_ITEM.value:
            item = db.query(ActionItemModel).filter(ActionItemModel.id == item_id).first()
            if item:
                return item.title, item.status
    except Exception as e:
        logger.error(f"Error getting item details: {e}")
    
    return None, None


@router.get("/favorites", response_model=List[FavoriteResponse])
def list_favorites(
    user_id: str = "default_user",
    db: Session = Depends(get_db)
):
    """
    List all favorites for a user.
    
    Args:
        user_id: User identifier
        db: Database session
    
    Returns:
        List of favorites with item details
    """
    favorites = db.query(UserFavoriteModel).filter(
        UserFavoriteModel.user_id == user_id
    ).order_by(desc(UserFavoriteModel.created_at)).all()
    
    result = []
    for fav in favorites:
        title, subtitle = _get_item_details(fav.item_type, fav.item_id, db)
        result.append(FavoriteResponse(
            id=fav.id,
            item_type=fav.item_type,
            item_id=fav.item_id,
            created_at=fav.created_at.isoformat(),
            item_title=title,
            item_subtitle=subtitle
        ))
    
    return result


@router.post("/favorites", response_model=FavoriteResponse)
def add_favorite(
    favorite: FavoriteCreate,
    user_id: str = "default_user",
    db: Session = Depends(get_db)
):
    """
    Add an item to favorites.
    
    Args:
        favorite: Favorite data
        user_id: User identifier
        db: Database session
    
    Returns:
        Created favorite
    """
    # Validate item type
    if favorite.item_type not in [t.value for t in ItemType]:
        raise HTTPException(status_code=400, detail=f"Invalid item type: {favorite.item_type}")
    
    _require_note(favorite.item_type, favorite.item_id, db)

    # Check if already favorited
    existing = db.query(UserFavoriteModel).filter(
        UserFavoriteModel.user_id == user_id,
        UserFavoriteModel.item_type == favorite.item_type,
        UserFavoriteModel.item_id == favorite.item_id
    ).first()
    
    if existing:
        raise HTTPException(status_code=400, detail="Item already in favorites")
    
    # Create favorite
    new_favorite = UserFavoriteModel(
        user_id=user_id,
        item_type=favorite.item_type,
        item_id=favorite.item_id
    )
    
    db.add(new_favorite)
    db.commit()
    db.refresh(new_favorite)
    
    title, subtitle = _get_item_details(favorite.item_type, favorite.item_id, db)
    
    logger.info(f"Added favorite: {favorite.item_type} {favorite.item_id}")
    
    return FavoriteResponse(
        id=new_favorite.id,
        item_type=new_favorite.item_type,
        item_id=new_favorite.item_id,
        created_at=new_favorite.created_at.isoformat(),
        item_title=title,
        item_subtitle=subtitle
    )


@router.delete("/favorites/{favorite_id}")
def remove_favorite(
    favorite_id: int,
    user_id: str = "default_user",
    db: Session = Depends(get_db)
):
    """
    Remove an item from favorites.
    
    Args:
        favorite_id: Favorite ID
        user_id: User identifier
        db: Database session
    
    Returns:
        Success message
    """
    favorite = db.query(UserFavoriteModel).filter(
        UserFavoriteModel.id == favorite_id,
        UserFavoriteModel.user_id == user_id
    ).first()
    
    if not favorite:
        raise HTTPException(status_code=404, detail="Favorite not found")
    
    db.delete(favorite)
    db.commit()
    
    logger.info(f"Removed favorite: {favorite_id}")
    
    return {"message": "Favorite removed successfully"}


@router.get("/recent-items", response_model=List[RecentItemResponse])
def list_recent_items(
    limit: int = 20,
    user_id: str = "default_user",
    db: Session = Depends(get_db)
):
    """
    List recently accessed items for a user.
    
    Args:
        limit: Maximum number of items to return
        user_id: User identifier
        db: Database session
    
    Returns:
        List of recent items with details
    """
    recent = db.query(RecentItemModel).filter(
        RecentItemModel.user_id == user_id
    ).order_by(desc(RecentItemModel.accessed_at)).limit(limit).all()
    
    result = []
    for item in recent:
        title, subtitle = _get_item_details(item.item_type, item.item_id, db)
        if title is None:
            continue  # deleted before its recent item went with it
        result.append(RecentItemResponse(
            id=item.id,
            item_type=item.item_type,
            item_id=item.item_id,
            accessed_at=item.accessed_at.isoformat(),
            item_title=title,
            item_subtitle=subtitle
        ))
    
    return result


@router.post("/recent-items/track")
def track_recent_item(
    item: RecentItemCreate,
    user_id: str = "default_user",
    db: Session = Depends(get_db)
):
    """
    Track an item access (add to recent items or update timestamp).
    
    Args:
        item: Item to track
        user_id: User identifier
        db: Database session
    
    Returns:
        Success message
    """
    # Validate item type
    if item.item_type not in [t.value for t in ItemType]:
        raise HTTPException(status_code=400, detail=f"Invalid item type: {item.item_type}")
    
    _require_note(item.item_type, item.item_id, db)

    # Check if already in recent items
    existing = db.query(RecentItemModel).filter(
        RecentItemModel.user_id == user_id,
        RecentItemModel.item_type == item.item_type,
        RecentItemModel.item_id == item.item_id
    ).first()
    
    if existing:
        # Update accessed_at
        existing.accessed_at = datetime.utcnow()
        db.commit()
    else:
        # Create new recent item
        new_recent = RecentItemModel(
            user_id=user_id,
            item_type=item.item_type,
            item_id=item.item_id
        )
        db.add(new_recent)
        db.commit()
    
    # Clean up old recent items (keep only last 100)
    old_items = db.query(RecentItemModel).filter(
        RecentItemModel.user_id == user_id
    ).order_by(desc(RecentItemModel.accessed_at)).offset(100).all()
    
    for old_item in old_items:
        db.delete(old_item)
    
    db.commit()
    
    return {"message": "Item tracked successfully"}


@router.delete("/recent-items")
def clear_recent_items(
    user_id: str = "default_user",
    db: Session = Depends(get_db)
):
    """
    Clear all recent items for a user.
    
    Args:
        user_id: User identifier
        db: Database session
    
    Returns:
        Success message
    """
    db.query(RecentItemModel).filter(
        RecentItemModel.user_id == user_id
    ).delete()
    
    db.commit()
    
    logger.info(f"Cleared recent items for user: {user_id}")
    
    return {"message": "Recent items cleared successfully"}