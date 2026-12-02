"""
Conversation Context Manager
=============================

Manages conversation history and context for manager report chat sessions.

Purpose:
    - Store conversation history in memory (session-based)
    - Build cumulative context for AI follow-up questions
    - Track which accounts/dates were discussed
    - Provide context for AI responses

Key Features:
    - Session-based storage (not persisted to database)
    - Automatic context building from report data
    - Message history management
    - Context summarization for AI prompts

Related Files:
    - app/api/manager_report.py: Uses this for chat endpoints
    - app/services/ollama_service.py: Receives context for AI generation
"""
from typing import List, Dict, Optional, Any
from datetime import datetime
import json


class ConversationContext:
    """Manages conversation context for a single session."""
    
    def __init__(self, conversation_id: str):
        self.conversation_id = conversation_id
        self.messages: List[Dict[str, Any]] = []
        self.report_data: Optional[Dict[str, Any]] = None
        self.created_at = datetime.utcnow()
        self.last_activity = datetime.utcnow()
    
    def add_message(self, role: str, content: str) -> None:
        """Add a message to the conversation history."""
        self.messages.append({
            'role': role,
            'content': content,
            'timestamp': datetime.utcnow().isoformat()
        })
        self.last_activity = datetime.utcnow()
    
    def set_report_data(self, report_data: Dict[str, Any]) -> None:
        """Store the report data for context."""
        self.report_data = report_data
        self.last_activity = datetime.utcnow()
    
    def get_context_summary(self) -> str:
        """Build a context summary for AI prompts."""
        if not self.report_data:
            return "No report data available."
        
        summary_parts = []
        
        # Period information
        period = self.report_data.get('period', {})
        summary_parts.append(f"Report Period: {period.get('start')} to {period.get('end')}")
        
        # Summary statistics
        summary = self.report_data.get('summary', {})
        summary_parts.append(f"\nOverall Summary:")
        summary_parts.append(f"- Accounts: {summary.get('accounts_count', 0)}")
        summary_parts.append(f"- Total Notes: {summary.get('total_notes', 0)}")
        summary_parts.append(f"- Total Meetings: {summary.get('total_meetings', 0)}")
        summary_parts.append(f"- Action Items (Open): {summary.get('total_action_items_open', 0)}")
        summary_parts.append(f"- Action Items (Completed): {summary.get('total_action_items_completed', 0)}")
        
        # Account details
        accounts = self.report_data.get('accounts', [])
        if accounts:
            summary_parts.append(f"\nAccounts ({len(accounts)}):")
            for account in accounts:
                summary_parts.append(f"\n### {account.get('account_name')}")
                
                # Past activities
                past = account.get('past_activities', {})
                notes = past.get('notes', [])
                completed_items = past.get('completed_action_items', [])
                opportunities = past.get('opportunities', [])
                
                if notes:
                    summary_parts.append(f"  Past Activities:")
                    summary_parts.append(f"  - {len(notes)} notes/meetings")
                    for note in notes[:3]:  # Show first 3
                        summary_parts.append(f"    • {note.get('title')} ({note.get('created_at')})")
                
                if completed_items:
                    summary_parts.append(f"  - {len(completed_items)} completed action items")
                
                if opportunities:
                    summary_parts.append(f"  - Opportunities: {', '.join(opportunities[:3])}")
                
                # Future activities
                future = account.get('future_activities', {})
                open_items = future.get('open_action_items', [])
                upcoming_notes = future.get('upcoming_notes', [])
                
                overdue = [i for i in open_items if i.get('overdue')]
                upcoming = [i for i in open_items if not i.get('overdue')]
                if overdue:
                    summary_parts.append(f"  Overdue (open, due date already passed): {len(overdue)}")
                    for item in overdue[:3]:
                        summary_parts.append(f"    • {item.get('title')} (was due {item.get('due_date')})")
                if upcoming or upcoming_notes:
                    summary_parts.append(f"  Future Activities:")
                    if upcoming:
                        summary_parts.append(f"  - {len(upcoming)} open action items")
                        for item in upcoming[:3]:
                            due = item.get('due_date') or 'No due date'
                            summary_parts.append(f"    • {item.get('title')} (Due: {due})")
                    if upcoming_notes:
                        summary_parts.append(f"  - {len(upcoming_notes)} upcoming meetings")
        
        return '\n'.join(summary_parts)
    
    def get_conversation_history(self, max_messages: int = 10) -> List[Dict[str, Any]]:
        """Get recent conversation history."""
        return self.messages[-max_messages:]
    
    def build_ai_context(self) -> str:
        """Build full context for AI including report data and conversation history."""
        context_parts = []
        
        # Add report context
        context_parts.append("=== MANAGER REPORT CONTEXT ===")
        context_parts.append(self.get_context_summary())
        
        # Add conversation history
        if self.messages:
            context_parts.append("\n=== CONVERSATION HISTORY ===")
            for msg in self.get_conversation_history():
                role = msg['role'].upper()
                content = msg['content']
                context_parts.append(f"{role}: {content}")
        
        return '\n'.join(context_parts)


class ConversationManager:
    """Manages multiple conversation contexts."""
    
    def __init__(self):
        self._contexts: Dict[str, ConversationContext] = {}
        self._max_contexts = 100  # Limit memory usage
        self._context_timeout_minutes = 60  # Auto-cleanup after 1 hour
    
    def get_or_create_context(self, conversation_id: str) -> ConversationContext:
        """Get existing context or create new one."""
        if conversation_id not in self._contexts:
            # Cleanup old contexts if we're at the limit
            if len(self._contexts) >= self._max_contexts:
                self._cleanup_old_contexts()
            
            self._contexts[conversation_id] = ConversationContext(conversation_id)
        
        return self._contexts[conversation_id]
    
    def _cleanup_old_contexts(self) -> None:
        """Remove oldest inactive contexts."""
        if not self._contexts:
            return
        
        # Sort by last activity
        sorted_contexts = sorted(
            self._contexts.items(),
            key=lambda x: x[1].last_activity
        )
        
        # Remove oldest 20%
        remove_count = max(1, len(sorted_contexts) // 5)
        for conv_id, _ in sorted_contexts[:remove_count]:
            del self._contexts[conv_id]
    
    def remove_context(self, conversation_id: str) -> None:
        """Remove a specific context."""
        if conversation_id in self._contexts:
            del self._contexts[conversation_id]


# Global conversation manager instance
conversation_manager = ConversationManager()