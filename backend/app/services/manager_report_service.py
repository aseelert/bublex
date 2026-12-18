"""
Manager Report Service
======================

Core business logic for generating manager reports.

Purpose:
    - Aggregate notes, action items, and activities by account and date range
    - Extract opportunities from note content
    - Calculate metrics and summaries
    - Prepare data for AI consumption

Related Files:
    - app/api/manager_report.py: Uses this service
    - app/services/report_formatter.py: Formats the output
    - app/services/conversation_context.py: Stores context
"""
from typing import List, Dict, Any, Optional
from datetime import datetime, timedelta
from sqlalchemy.orm import Session
from sqlalchemy import and_, or_, func

from app.models.note import Note
from app.models.action_item import ActionItem
from app.models.account import Account
from app.services.report_formatter import extract_opportunities_from_notes
from app.services.milvus_service import MilvusService
from app.services.note_redaction import redact_note_fields, visible_content


class ManagerReportService:
    """Service for generating manager reports."""
    
    def __init__(self, db: Session):
        self.db = db
    
    def generate_report(
        self,
        start_date: str,
        end_date: str,
        account_ids: Optional[List[int]] = None,
        include_opportunities: bool = True,
        include_action_items: bool = True,
        action_item_statuses: Optional[List[str]] = None,
        use_milvus: bool = False,
        include_archived: bool = False,
        include_private: bool = False,
    ) -> Dict[str, Any]:
        """
        Generate a comprehensive manager report.
        
        Args:
            start_date: Start date (YYYY-MM-DD)
            end_date: End date (YYYY-MM-DD)
            account_ids: Optional list of account IDs to filter
            include_opportunities: Whether to extract opportunities
            include_action_items: Whether to include action items
            action_item_statuses: List of action item statuses to include (open, in_progress, completed)
            use_milvus: Whether to fetch full note content from Milvus (richer AI context)
            include_archived: Whether to include archived notes (default: False)
            include_private: Without ``account_ids`` (all accounts): also report personal accounts (default: False).
                A personal account named in ``account_ids`` is always reported (explicitly selected).
        
        Returns:
            Report data dictionary
        """
        # Default to all statuses if not specified
        if action_item_statuses is None:
            action_item_statuses = ['open', 'in_progress', 'completed']
        # Parse dates - set end_dt to end of day to include all notes created on that day
        start_dt = datetime.fromisoformat(start_date)
        end_dt = datetime.fromisoformat(end_date).replace(hour=23, minute=59, second=59, microsecond=999999)
        
        # Get accounts
        accounts_query = self.db.query(Account).filter(Account.archived_at.is_(None))  # archived accounts are not reported
        if account_ids:
            accounts_query = accounts_query.filter(Account.id.in_(account_ids))
        elif not include_private:  # personal accounts only when explicitly selected (or include_private)
            accounts_query = accounts_query.filter(Account.is_personal.is_(False))
        accounts = accounts_query.all()
        
        # Build report for each account
        account_reports = []
        total_notes = 0
        total_meetings = 0
        total_action_items_completed = 0
        total_action_items_open = 0
        
        for account in accounts:
            account_report = self._build_account_report(
                account,
                start_dt,
                end_dt,
                include_opportunities,
                include_action_items,
                action_item_statuses,
                use_milvus,
                include_archived
            )
            
            # Only include accounts with activity (notes or action items)
            metrics = account_report.get('metrics', {})
            has_notes = metrics.get('notes_count', 0) > 0
            has_action_items = (metrics.get('action_items_completed', 0) + metrics.get('action_items_open', 0)) > 0
            
            if has_notes or has_action_items:
                account_reports.append(account_report)
                
                # Aggregate totals
                total_notes += metrics.get('notes_count', 0)
                total_meetings += metrics.get('meetings_count', 0)
                total_action_items_completed += metrics.get('action_items_completed', 0)
                total_action_items_open += metrics.get('action_items_open', 0)
        
        # Build final report
        report = {
            'period': {
                'start': start_date,
                'end': end_date
            },
            'accounts': account_reports,
            'summary': {
                'accounts_count': len(account_reports),  # Use filtered count, not total accounts
                'total_notes': total_notes,
                'total_meetings': total_meetings,
                'total_action_items_completed': total_action_items_completed,
                'total_action_items_open': total_action_items_open
            }
        }
        
        return report
    
    def _build_account_report(
        self,
        account: Account,
        start_dt: datetime,
        end_dt: datetime,
        include_opportunities: bool,
        include_action_items: bool,
        action_item_statuses: List[str],
        use_milvus: bool,
        include_archived: bool
    ) -> Dict[str, Any]:
        """Build report for a single account."""
        
        # Get notes in date range (filter archived by default). A note's date is its meeting date (due_date) when it
        # has one, else when it was written: an imported or synced note about a May meeting belongs to May, not to
        # the day it was imported.
        past_notes_query = self.db.query(Note).filter(
            and_(
                Note.account_id == account.id,
                or_(
                    and_(Note.due_date.isnot(None), Note.due_date >= start_dt.date(), Note.due_date <= end_dt.date()),
                    and_(Note.due_date.is_(None), Note.created_at >= start_dt, Note.created_at <= end_dt),
                ),
            )
        )
        if not include_archived:
            past_notes_query = past_notes_query.filter(Note.is_archived == False)
        past_notes = past_notes_query.order_by(func.coalesce(Note.due_date, Note.created_at).desc()).all()
        
        # Get upcoming notes (future due dates, filter archived by default)
        upcoming_notes_query = self.db.query(Note).filter(
            and_(
                Note.account_id == account.id,
                Note.due_date.isnot(None),
                Note.due_date > end_dt
            )
        )
        if not include_archived:
            upcoming_notes_query = upcoming_notes_query.filter(Note.is_archived == False)
        upcoming_notes = upcoming_notes_query.order_by(Note.due_date).limit(10).all()
        
        # Format past notes - with optional Milvus full content
        past_notes_data = []
        
        # If Milvus enabled, fetch full content for all notes
        milvus_contents = {}
        from app.services import vector_store

        if use_milvus and past_notes and vector_store.enabled():  # off (#114): the note text from the database
            try:
                milvus = MilvusService()
                note_ids = [note.id for note in past_notes if not note.is_sensitive]
                
                # Get full content from Milvus (all chunks for each note)
                for note_id in note_ids:
                    try:
                        results = milvus.query(
                            f"note_id == {note_id}",
                            ["note_id", "chunk_index", "chunk_text"],
                            limit=100,  # Get all chunks
                        )
                        if results:
                            # Combine all chunks in order
                            sorted_chunks = sorted(results, key=lambda x: x.get('chunk_index', 0))
                            full_text = ' '.join([chunk.get('chunk_text', '') for chunk in sorted_chunks])
                            milvus_contents[note_id] = full_text
                    except Exception as e:
                        print(f"Failed to fetch Milvus content for note {note_id}: {e}")
            except Exception as e:
                print(f"Milvus service error: {e}")
        
        for note in past_notes:
            note_data = {
                'id': note.id,
                'title': note.title,
                'created_at': note.created_at.isoformat() if note.created_at else None,
                'meeting_type': note.meeting_type,
                'tags': note.tags or []
            }
            
            # Add content based on mode
            if use_milvus and note.id in milvus_contents:
                # Full content from Milvus
                full_content = milvus_contents[note.id]
                note_data['content_full'] = full_content
                note_data['content_preview'] = (full_content[:200] + '...') if len(full_content) > 200 else full_content
            elif use_milvus and not vector_store.enabled() and note.content:
                # Search by meaning off (#114): the full text from the database instead of the vector store
                note_data['content_full'] = note.content
                note_data['content_preview'] = (note.content[:200] + '...') if len(note.content) > 200 else note.content
            else:
                # Preview only from SQLite
                note_data['content_preview'] = (note.content[:200] + '...') if note.content and len(note.content) > 200 else note.content
            
            redact_note_fields(note_data, note)
            past_notes_data.append(note_data)
        
        # Format upcoming notes
        upcoming_notes_data = []
        for note in upcoming_notes:
            upcoming_notes_data.append({
                'id': note.id,
                'title': note.title,
                'due_date': note.due_date.isoformat() if note.due_date else None
            })
        
        # Extract opportunities if requested
        opportunities = []
        if include_opportunities and past_notes:
            opportunities = extract_opportunities_from_notes([
                {'title': n.title, 'content': visible_content(n)} for n in past_notes
            ])
        
        # Get action items if requested
        completed_action_items = []
        open_action_items = []
        
        if include_action_items:
            # Completed action items in date range (only if 'completed' is in filter)
            if 'completed' in action_item_statuses:
                completed = self.db.query(ActionItem).filter(
                    and_(
                        ActionItem.account_id == account.id,
                        ActionItem.status == 'completed',
                        ActionItem.updated_at >= start_dt,
                        ActionItem.updated_at <= end_dt
                    )
                ).all()
                
                for item in completed:
                    completed_action_items.append({
                        'id': item.id,
                        'title': item.title,
                        'completed_at': item.updated_at.isoformat() if item.updated_at else None
                    })
            
            # Open/In Progress action items (filter by selected statuses)
            open_statuses = [s for s in action_item_statuses if s in ['open', 'in_progress']]
            if open_statuses:
                open_items = self.db.query(ActionItem).filter(
                    and_(
                        ActionItem.account_id == account.id,
                        ActionItem.is_archived == False,
                        ActionItem.status.in_(open_statuses)
                    )
                ).order_by(ActionItem.due_date.nullslast()).all()
                
                today = datetime.now().date()  # local date: an open item due before today is overdue, not upcoming
                for item in open_items:
                    open_action_items.append({
                        'id': item.id,
                        'title': item.title,
                        'due_date': item.due_date.isoformat() if item.due_date else None,
                        'status': item.status,
                        'overdue': bool(item.due_date and item.due_date < today),
                    })
        
        # Calculate metrics
        meetings_count = sum(1 for n in past_notes if n.meeting_type in ['online', 'onsite'])
        
        return {
            'account_id': account.id,
            'account_name': account.name,
            'past_activities': {
                'notes': past_notes_data,
                'completed_action_items': completed_action_items,
                'opportunities': opportunities
            },
            'future_activities': {
                'open_action_items': open_action_items,
                'upcoming_notes': upcoming_notes_data
            },
            'metrics': {
                'notes_count': len(past_notes),
                'meetings_count': meetings_count,
                'action_items_completed': len(completed_action_items),
                'action_items_open': len(open_action_items)
            }
        }
    
    def get_report_summary_text(self, report_data: Dict[str, Any]) -> str:
        """Generate a text summary of the report for AI."""
        from app.services.report_formatter import format_for_ai_prompt
        return format_for_ai_prompt(report_data)