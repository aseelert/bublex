"""Recurring action item API endpoints."""
import logging
from typing import List
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import and_

from app.database import get_db
from app.models.recurring_action_item import RecurringActionItem as RecurringActionItemModel
from app.schemas.recurring_action_item import (
    RecurringActionItem,
    RecurringActionItemCreate,
    RecurringActionItemUpdate,
)

from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts

router = APIRouter()
logger = logging.getLogger(__name__)


@router.get("/recurring-action-items", response_model=List[RecurringActionItem])
def list_recurring_action_items(
    account_id: int = Query(None, description="Filter by account ID"),
    is_active: bool = Query(None, description="Filter by active status"),
    include_archived: bool = Query(False, description="Include archived templates (hidden by default)"),
    archived: bool = Query(None, description="true = only archived, false = only active; overrides include_archived"),
    include_private: bool = Query(False, description="Also templates of personal accounts when no account_id is given (hidden by default)"),
    db: Session = Depends(get_db),
):
    """
    List recurring action items with optional filters.
    
    Args:
        account_id: Filter by account ID
        is_active: Filter by active status
        include_archived: Include archived templates (default False: they are hidden)
        archived: true = only archived, false = only active (overrides include_archived)
        db: Database session
    
    Returns:
        List of recurring action items
    """
    query = db.query(RecurringActionItemModel)
    
    if account_id is not None:
        query = query.filter(RecurringActionItemModel.account_id == account_id)
    else:
        query = exclude_personal_accounts(exclude_archived_accounts(query, RecurringActionItemModel.account_id), RecurringActionItemModel.account_id, include_private)
    
    if is_active is not None:
        query = query.filter(RecurringActionItemModel.is_active == is_active)

    if archived is True:
        query = query.filter(RecurringActionItemModel.is_archived.is_(True))
    elif archived is False or not include_archived:
        query = query.filter(RecurringActionItemModel.is_archived.is_(False))
    
    items = query.order_by(RecurringActionItemModel.next_generation_date).all()
    return items


@router.get("/recurring-action-items/{item_id}", response_model=RecurringActionItem)
def get_recurring_action_item(
    item_id: int,
    db: Session = Depends(get_db),
):
    """
    Get a specific recurring action item by ID.
    
    Args:
        item_id: Recurring action item ID
        db: Database session
    
    Returns:
        Recurring action item
    """
    item = db.query(RecurringActionItemModel).filter(RecurringActionItemModel.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Recurring action item not found")
    return item


@router.post("/recurring-action-items", response_model=RecurringActionItem, status_code=201)
def create_recurring_action_item(
    item: RecurringActionItemCreate,
    db: Session = Depends(get_db),
):
    """
    Create a new recurring action item.
    
    Args:
        item: Recurring action item data
        db: Database session
    
    Returns:
        Created recurring action item
    """
    # Calculate next generation date if not provided
    next_gen_date = item.next_generation_date
    if next_gen_date is None:
        next_gen_date = date.today()
    
    db_item = RecurringActionItemModel(
        account_id=item.account_id,
        title=item.title,
        description=item.description,
        recurrence_pattern=item.recurrence_pattern,
        recurrence_day=item.recurrence_day,
        is_active=item.is_active,
        is_archived=item.is_archived,
        next_generation_date=next_gen_date,
    )
    
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    
    logger.info(f"Created recurring action item {db_item.id}: {db_item.title}")
    return db_item


@router.patch("/recurring-action-items/{item_id}", response_model=RecurringActionItem)
def update_recurring_action_item(
    item_id: int,
    item_update: RecurringActionItemUpdate,
    db: Session = Depends(get_db),
):
    """
    Update a recurring action item.
    
    Args:
        item_id: Recurring action item ID
        item_update: Updated data
        db: Database session
    
    Returns:
        Updated recurring action item
    """
    db_item = db.query(RecurringActionItemModel).filter(RecurringActionItemModel.id == item_id).first()
    if not db_item:
        raise HTTPException(status_code=404, detail="Recurring action item not found")
    
    # Update fields
    was_running, was_planned = db_item.is_running, (db_item.next_generation_date, db_item.recurrence_pattern)
    update_data = item_update.model_dump(exclude_unset=True)
    if update_data.get("recurrence_day", 0) is None:
        del update_data["recurrence_day"]  # "no day" means the day follows the date, it does not clear a stored 31
    empty = [field for field, value in update_data.items() if value is None and field != "description"]
    if empty:
        raise HTTPException(status_code=422, detail=f"{empty[0]} cannot be empty; leave it out to keep it.")
    for field, value in update_data.items():
        setattr(db_item, field, value)
    if update_data.get("recurrence_day") is None and db_item.next_generation_date:
        db_item.follow_date(*was_planned)
    if db_item.is_running and not was_running and "next_generation_date" not in update_data:
        db_item.resume()
    
    db.commit()
    db.refresh(db_item)
    
    logger.info(f"Updated recurring action item {db_item.id}")
    return db_item


@router.delete("/recurring-action-items/{item_id}", status_code=204)
def delete_recurring_action_item(
    item_id: int,
    db: Session = Depends(get_db),
):
    """
    Delete a recurring action item.
    
    Args:
        item_id: Recurring action item ID
        db: Database session
    """
    db_item = db.query(RecurringActionItemModel).filter(RecurringActionItemModel.id == item_id).first()
    if not db_item:
        raise HTTPException(status_code=404, detail="Recurring action item not found")
    
    db.delete(db_item)
    db.commit()
    
    logger.info(f"Deleted recurring action item {item_id}")
    return None


@router.get("/recurring-action-items/due/today", response_model=List[RecurringActionItem])
def get_due_recurring_action_items(
    db: Session = Depends(get_db),
):
    """
    Get recurring action items that are due for generation today.
    
    Args:
        db: Database session
    
    Returns:
        List of due recurring action items
    """
    today = date.today()
    items = db.query(RecurringActionItemModel).filter(
        and_(
            RecurringActionItemModel.is_active == True,
            RecurringActionItemModel.is_archived == False,
            RecurringActionItemModel.next_generation_date <= today
        )
    ).all()
    
    return items