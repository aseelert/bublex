"""
Recurrence Service
==================

Service for managing recurring action items and generating instances.

Key Functions:
    - generate_due_instances(): Generate action items for recurring templates
    - check_and_generate_all(): Check all active recurring items
    - update_next_due_date(): Calculate and update next due date

This service should be called periodically (e.g., daily cron job) to generate
new action item instances from recurring templates.

Usage:
    from app.services.recurrence_service import RecurrenceService
    
    service = RecurrenceService(db)
    generated = service.check_and_generate_all()
    print(f"Generated {len(generated)} action items")
"""
import logging
from datetime import date, datetime
from typing import List, Optional
from sqlalchemy.orm import Session

from app.models.recurring_action_item import RecurringActionItem
from app.models.action_item import ActionItem, ActionItemStatus, ActionItemNote, ActionItemPerson

logger = logging.getLogger(__name__)


class RecurrenceService:
    """Service for managing recurring action items."""
    
    def __init__(self, db: Session):
        self.db = db
    
    def generate_instance(
        self,
        recurring_item: RecurringActionItem,
        due_date: Optional[date] = None
    ) -> ActionItem:
        """
        Generate a single action item instance from a recurring template.
        
        Args:
            recurring_item: The recurring action item template
            due_date: Due date for the instance (default: next_due_date)
        
        Returns:
            Created ActionItem instance
        """
        if due_date is None:
            due_date = recurring_item.next_due_date
        
        # Create action item from template
        action_item = ActionItem(
            account_id=recurring_item.account_id,
            title=recurring_item.title,
            description=recurring_item.description,
            status=ActionItemStatus.OPEN,
            due_date=due_date,
            parent_recurring_id=recurring_item.id,
        )
        
        self.db.add(action_item)
        self.db.flush()  # Get the ID
        
        # Add person assignments
        if recurring_item.assigned_person_ids:
            for person_id in recurring_item.assigned_person_ids:
                assignment = ActionItemPerson(
                    action_item_id=action_item.id,
                    person_id=person_id
                )
                self.db.add(assignment)
        
        # Add note assignments
        if recurring_item.note_ids:
            for note_id in recurring_item.note_ids:
                assignment = ActionItemNote(
                    action_item_id=action_item.id,
                    note_id=note_id
                )
                self.db.add(assignment)
        
        # Update recurring item
        recurring_item.last_generated_date = due_date
        recurring_item.next_due_date = recurring_item.calculate_next_due_date(due_date)
        
        # If no more occurrences, deactivate
        if recurring_item.next_due_date is None:
            recurring_item.is_active = False
            logger.info(f"Recurring item {recurring_item.id} completed (no more occurrences)")
        
        self.db.commit()
        
        logger.info(
            f"Generated action item '{action_item.title}' (ID: {action_item.id}) "
            f"from recurring template {recurring_item.id}, due {due_date}"
        )
        
        return action_item
    
    def generate_due_instances(
        self,
        recurring_item: RecurringActionItem,
        check_date: Optional[date] = None
    ) -> List[ActionItem]:
        """
        Generate all due action item instances for a recurring template.
        
        Handles cases where multiple instances are due (e.g., if service hasn't
        run for several days).
        
        Args:
            recurring_item: The recurring action item template
            check_date: Date to check against (default: today)
        
        Returns:
            List of created ActionItem instances
        """
        if check_date is None:
            check_date = date.today()
        
        generated = []
        max_iterations = 100  # Safety limit
        iterations = 0
        
        while recurring_item.should_generate_instance(check_date) and iterations < max_iterations:
            action_item = self.generate_instance(recurring_item)
            generated.append(action_item)
            iterations += 1
            
            # Refresh to get updated next_due_date
            self.db.refresh(recurring_item)
        
        if iterations >= max_iterations:
            logger.warning(
                f"Hit max iterations ({max_iterations}) for recurring item {recurring_item.id}. "
                "This may indicate a configuration issue."
            )
        
        return generated
    
    def check_and_generate_all(
        self,
        account_id: Optional[int] = None,
        check_date: Optional[date] = None
    ) -> List[ActionItem]:
        """
        Check all active recurring items and generate due instances.
        
        This should be called periodically (e.g., daily cron job).
        
        Args:
            account_id: Only check recurring items for this account (optional)
            check_date: Date to check against (default: today)
        
        Returns:
            List of all created ActionItem instances
        """
        if check_date is None:
            check_date = date.today()
        
        # Query active recurring items
        query = self.db.query(RecurringActionItem).filter(
            RecurringActionItem.is_active == True,
            RecurringActionItem.is_archived == False,
            RecurringActionItem.start_date <= check_date
        )
        
        if account_id:
            query = query.filter(RecurringActionItem.account_id == account_id)
        
        recurring_items = query.all()
        
        logger.info(
            f"Checking {len(recurring_items)} active recurring items "
            f"for date {check_date}"
        )
        
        all_generated = []
        
        for recurring_item in recurring_items:
            try:
                generated = self.generate_due_instances(recurring_item, check_date)
                all_generated.extend(generated)
                
                if generated:
                    logger.info(
                        f"Generated {len(generated)} instance(s) for "
                        f"recurring item {recurring_item.id} ('{recurring_item.title}')"
                    )
            except Exception as e:
                logger.error(
                    f"Error generating instances for recurring item {recurring_item.id}: {e}",
                    exc_info=True
                )
                # Continue with other items
                continue
        
        logger.info(f"Total generated: {len(all_generated)} action items")
        
        return all_generated
    
    def update_next_due_date(self, recurring_item: RecurringActionItem) -> Optional[date]:
        """
        Recalculate and update the next due date for a recurring item.
        
        Useful after editing recurrence settings.
        
        Args:
            recurring_item: The recurring action item to update
        
        Returns:
            The new next_due_date, or None if no more occurrences
        """
        next_date = recurring_item.calculate_next_due_date()
        recurring_item.next_due_date = next_date
        
        if next_date is None:
            recurring_item.is_active = False
        
        self.db.commit()
        
        logger.info(
            f"Updated next due date for recurring item {recurring_item.id}: {next_date}"
        )
        
        return next_date
    
    def get_upcoming_instances(
        self,
        recurring_item: RecurringActionItem,
        count: int = 5
    ) -> List[date]:
        """
        Get the next N upcoming due dates for a recurring item.
        
        Useful for preview/display purposes.
        
        Args:
            recurring_item: The recurring action item
            count: Number of upcoming dates to return
        
        Returns:
            List of upcoming due dates
        """
        upcoming = []
        current_date = recurring_item.next_due_date or recurring_item.start_date
        
        for _ in range(count):
            if current_date is None:
                break
            
            # Check if within end date
            if recurring_item.end_date and current_date > recurring_item.end_date:
                break
            
            upcoming.append(current_date)
            current_date = recurring_item.calculate_next_due_date(current_date)
        
        return upcoming
    
    def pause_recurring_item(self, recurring_item: RecurringActionItem):
        """
        Pause a recurring item (stop generating instances).
        
        Args:
            recurring_item: The recurring action item to pause
        """
        recurring_item.is_active = False
        self.db.commit()
        logger.info(f"Paused recurring item {recurring_item.id}")
    
    def resume_recurring_item(self, recurring_item: RecurringActionItem):
        """
        Resume a paused recurring item.
        
        Args:
            recurring_item: The recurring action item to resume
        """
        recurring_item.is_active = True
        
        # Recalculate next due date if needed
        if not recurring_item.next_due_date:
            self.update_next_due_date(recurring_item)
        
        self.db.commit()
        logger.info(f"Resumed recurring item {recurring_item.id}")
    
    def get_generated_instances(
        self,
        recurring_item: RecurringActionItem,
        limit: int = 50
    ) -> List[ActionItem]:
        """
        Get action items generated from a recurring template.
        
        Args:
            recurring_item: The recurring action item template
            limit: Maximum number of instances to return
        
        Returns:
            List of generated ActionItem instances
        """
        instances = (
            self.db.query(ActionItem)
            .filter(ActionItem.parent_recurring_id == recurring_item.id)
            .order_by(ActionItem.due_date.desc())
            .limit(limit)
            .all()
        )
        
        return instances