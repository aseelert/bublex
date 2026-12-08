"""
Recurring Action Items Service
==============================

Background service for generating action items from recurring templates.

This service:
1. Checks for recurring action items that are due for generation
2. Creates new action items based on the templates
3. Updates the next generation date for the recurring template

Usage:
    Can be called manually or scheduled via cron/APScheduler
"""
from app.services.entity_history import as_source
import logging
from datetime import date
from typing import List

from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models.recurring_action_item import RecurringActionItem as RecurringActionItemModel
from app.models.action_item import ActionItem as ActionItemModel, ActionItemStatus

from app.services.archive_filter import exclude_archived_accounts

logger = logging.getLogger(__name__)


@as_source("system")
def generate_action_items_from_recurring(db: Session = None) -> int:
    """
    Generate action items from recurring templates that are due.
    
    Args:
        db: Database session (optional, will create one if not provided)
    
    Returns:
        Number of action items generated
    """
    should_close_db = False
    if db is None:
        db = SessionLocal()
        should_close_db = True
    
    try:
        today = date.today()
        generated_count = 0
        
        # Get all active, non-archived recurring items that are due
        recurring_items = exclude_archived_accounts(db.query(RecurringActionItemModel), RecurringActionItemModel.account_id).filter(
            RecurringActionItemModel.is_active == True,
            RecurringActionItemModel.is_archived == False,
            RecurringActionItemModel.next_generation_date <= today
        ).all()  # nothing is generated for archived accounts (the template stays due until restore)
        
        logger.info(f"Found {len(recurring_items)} recurring action items due for generation")
        
        for recurring_item in recurring_items:
            try:
                # Create new action item from template
                new_action_item = ActionItemModel(
                    account_id=recurring_item.account_id,
                    title=recurring_item.title,
                    description=recurring_item.description,
                    status=ActionItemStatus.OPEN,
                    due_date=today,  # Set due date to today
                    parent_recurring_id=recurring_item.id,
                )
                
                db.add(new_action_item)
                
                # Update recurring item's last and next generation dates
                recurring_item.last_generated_date = today
                recurring_item.next_generation_date = recurring_item.calculate_next_generation_date(today)
                
                generated_count += 1
                logger.info(
                    f"Generated action item '{new_action_item.title}' "
                    f"from recurring template {recurring_item.id}. "
                    f"Next generation: {recurring_item.next_generation_date}"
                )
                
            except Exception as e:
                logger.error(
                    f"Failed to generate action item from recurring template {recurring_item.id}: {e}",
                    exc_info=True
                )
                # Continue with other items even if one fails
                continue
        
        db.commit()
        logger.info(f"Successfully generated {generated_count} action items from recurring templates")
        return generated_count
        
    except Exception as e:
        logger.error(f"Error in generate_action_items_from_recurring: {e}", exc_info=True)
        db.rollback()
        return 0
    finally:
        if should_close_db:
            db.close()


def get_due_recurring_items(db: Session = None) -> List[RecurringActionItemModel]:
    """
    Get all recurring action items that are due for generation.
    
    Args:
        db: Database session (optional, will create one if not provided)
    
    Returns:
        List of due recurring action items
    """
    should_close_db = False
    if db is None:
        db = SessionLocal()
        should_close_db = True
    
    try:
        today = date.today()
        items = db.query(RecurringActionItemModel).filter(
            RecurringActionItemModel.is_active == True,
            RecurringActionItemModel.is_archived == False,
            RecurringActionItemModel.next_generation_date <= today
        ).all()
        return items
    finally:
        if should_close_db:
            db.close()


if __name__ == "__main__":
    # Can be run standalone for testing or via cron
    logging.basicConfig(level=logging.INFO)
    count = generate_action_items_from_recurring()
    print(f"Generated {count} action items")