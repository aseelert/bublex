"""
Report Formatter Utility
========================

Formats manager report data for AI consumption and export.

Purpose:
    - Format report data into structured text for AI
    - Generate markdown exports
    - Create account-grouped summaries
    - Extract opportunities from note content

Related Files:
    - app/services/manager_report_service.py: Uses this for formatting
    - app/api/manager_report.py: Uses for export endpoint
"""
import re
from typing import List, Dict, Any
from datetime import datetime


def extract_opportunities_from_notes(notes: List[Dict[str, Any]]) -> List[str]:
    """
    Extract opportunity mentions from note content.
    
    Looks for patterns like:
    - "Opportunity: XYZ"
    - "OI: ABC"
    - Links containing "opportunity"
    """
    opportunities = set()
    
    # Patterns to match
    patterns = [
        r'(?:opportunity|opp|oi):\s*([^\n,;]+)',
        r'(?:opportunity|opp)\s+(?:for|with|regarding)\s+([^\n,;]+)',
    ]
    
    for note in notes:
        content = note.get('content', '') or ''
        title = note.get('title', '') or ''
        
        # Search in both title and content
        text = f"{title}\n{content}"
        
        for pattern in patterns:
            matches = re.findall(pattern, text, re.IGNORECASE)
            for match in matches:
                # Clean up the match
                opp = match.strip()
                if len(opp) > 5 and len(opp) < 100:  # Reasonable length
                    opportunities.add(opp)
    
    return sorted(list(opportunities))


def format_account_section(account_data: Dict[str, Any]) -> str:
    """Format a single account's data into markdown."""
    lines = []
    
    account_name = account_data.get('account_name', 'Unknown Account')
    lines.append(f"## {account_name}")
    lines.append("")
    
    # Metrics
    metrics = account_data.get('metrics', {})
    if metrics:
        lines.append("**Metrics:**")
        lines.append(f"- Notes: {metrics.get('notes_count', 0)}")
        lines.append(f"- Meetings: {metrics.get('meetings_count', 0)}")
        lines.append(f"- Action Items Completed: {metrics.get('action_items_completed', 0)}")
        lines.append(f"- Action Items Open: {metrics.get('action_items_open', 0)}")
        lines.append("")
    
    # Past Activities
    past = account_data.get('past_activities', {})
    if past:
        lines.append("### Past Activities")
        lines.append("")
        
        # Notes
        notes = past.get('notes', [])
        if notes:
            lines.append("**Notes & Meetings:**")
            for note in notes:
                title = note.get('title', 'Untitled')
                date = note.get('created_at', '')
                meeting_type = note.get('meeting_type', 'internal')
                lines.append(f"- {title} ({meeting_type}, {date})")
                
                # Add preview if available
                preview = note.get('content_preview', '')
                if preview:
                    lines.append(f"  _{preview}_")
            lines.append("")
        
        # Completed Action Items
        completed = past.get('completed_action_items', [])
        if completed:
            lines.append("**Completed Action Items:**")
            for item in completed:
                title = item.get('title', 'Untitled')
                completed_at = item.get('completed_at', '')
                lines.append(f"- ✓ {title} (Completed: {completed_at})")
            lines.append("")
        
        # Opportunities
        opportunities = past.get('opportunities', [])
        if opportunities:
            lines.append("**Opportunities Mentioned:**")
            for opp in opportunities:
                lines.append(f"- {opp}")
            lines.append("")
    
    # Future Activities
    future = account_data.get('future_activities', {})
    if future:
        lines.append("### Upcoming Activities")
        lines.append("")
        
        # Open Action Items
        open_items = [i for i in future.get('open_action_items', []) if not i.get('overdue')]
        overdue = [i for i in future.get('open_action_items', []) if i.get('overdue')]
        if overdue:
            lines.append("**Overdue (open, due date passed):**")
            lines += [f"- [ ] {i.get('title', 'Untitled')} (was due {i.get('due_date')})" for i in overdue]
            lines.append("")
        if open_items:
            lines.append("**Open Action Items:**")
            for item in open_items:
                title = item.get('title', 'Untitled')
                due_date = item.get('due_date', 'No due date')
                status = item.get('status', 'open')
                lines.append(f"- [ ] {title} (Due: {due_date}, Status: {status})")
            lines.append("")
        
        # Upcoming Notes
        upcoming = future.get('upcoming_notes', [])
        if upcoming:
            lines.append("**Upcoming Meetings:**")
            for note in upcoming:
                title = note.get('title', 'Untitled')
                due_date = note.get('due_date', 'TBD')
                lines.append(f"- {title} (Scheduled: {due_date})")
            lines.append("")
    
    return '\n'.join(lines)


def format_report_as_markdown(report_data: Dict[str, Any]) -> str:
    """Format entire report as markdown."""
    lines = []
    
    # Header
    lines.append("# Manager Report")
    lines.append("")
    
    # Period
    period = report_data.get('period', {})
    start = period.get('start', '')
    end = period.get('end', '')
    lines.append(f"**Period:** {start} to {end}")
    lines.append("")
    
    # Summary
    summary = report_data.get('summary', {})
    lines.append("## Executive Summary")
    lines.append("")
    lines.append(f"- **Accounts Covered:** {summary.get('accounts_count', 0)}")
    lines.append(f"- **Total Notes:** {summary.get('total_notes', 0)}")
    lines.append(f"- **Total Meetings:** {summary.get('total_meetings', 0)}")
    lines.append(f"- **Action Items Completed:** {summary.get('total_action_items_completed', 0)}")
    lines.append(f"- **Action Items Open:** {summary.get('total_action_items_open', 0)}")
    lines.append("")
    lines.append("---")
    lines.append("")
    
    # Account Sections
    accounts = report_data.get('accounts', [])
    for account in accounts:
        lines.append(format_account_section(account))
        lines.append("---")
        lines.append("")
    
    # Footer
    lines.append(f"_Generated on {datetime.utcnow().strftime('%Y-%m-%d %H:%M UTC')}_")
    
    return '\n'.join(lines)


def format_for_ai_prompt(report_data: Dict[str, Any]) -> str:
    """Format report data for AI prompt context with clear account separation."""
    lines = []
    
    # Period
    period = report_data.get('period', {})
    lines.append(f"Report Period: {period.get('start')} to {period.get('end')}")
    lines.append("")
    
    # Summary
    summary = report_data.get('summary', {})
    lines.append("Overall Summary:")
    lines.append(f"- {summary.get('accounts_count', 0)} accounts")
    lines.append(f"- {summary.get('total_notes', 0)} notes")
    lines.append(f"- {summary.get('total_meetings', 0)} meetings")
    lines.append(f"- {summary.get('total_action_items_completed', 0)} action items completed")
    lines.append(f"- {summary.get('total_action_items_open', 0)} action items open")
    lines.append("")
    lines.append("=" * 80)
    lines.append("")
    
    # Accounts with clear separation
    accounts = report_data.get('accounts', [])
    for idx, account in enumerate(accounts, 1):
        account_name = account.get('account_name', 'Unknown')
        lines.append(f"[ACCOUNT {idx}: {account_name}]")
        lines.append("-" * 80)
        
        # Metrics
        metrics = account.get('metrics', {})
        lines.append(f"Metrics: {metrics.get('notes_count', 0)} notes, {metrics.get('action_items_open', 0)} open items, {metrics.get('action_items_completed', 0)} completed")
        lines.append("")
        
        # Past activities
        past = account.get('past_activities', {})
        notes = past.get('notes', [])
        if notes:
            lines.append(f"Past Activities ({len(notes)} notes):")
            for note in notes:
                title = note.get('title', 'Untitled')
                date = note.get('created_at', '')[:10] if note.get('created_at') else ''
                tags = note.get('tags', [])
                preview = note.get('content_preview', '')
                
                # Include tags/products if available
                tag_str = f" [Products/Tags: {', '.join(tags)}]" if tags else ""
                lines.append(f"  • {title} ({date}){tag_str}")
                if preview:
                    lines.append(f"    {preview[:150]}...")
        
        completed = past.get('completed_action_items', [])
        if completed:
            lines.append(f"Completed Action Items ({len(completed)}):")
            for item in completed:
                lines.append(f"  ✓ {item.get('title')}")
        
        opportunities = past.get('opportunities', [])
        if opportunities:
            lines.append(f"Opportunities Mentioned:")
            for opp in opportunities:
                lines.append(f"  • {opp}")
        
        # Future activities
        future = account.get('future_activities', {})
        overdue = [i for i in future.get('open_action_items', []) if i.get('overdue')]
        open_items = [i for i in future.get('open_action_items', []) if not i.get('overdue')]
        if overdue:
            lines.append(f"Overdue Action Items ({len(overdue)}; open, due date already passed, not future):")
            lines += [f"  ! {i.get('title', 'Untitled')} (was due {i.get('due_date')})" for i in overdue]
        if open_items:
            lines.append(f"Open Action Items ({len(open_items)}):")
            for item in open_items:
                title = item.get('title', 'Untitled')
                due = item.get('due_date', 'No due date')
                status = item.get('status', 'open')
                lines.append(f"  □ {title} (Due: {due}, Status: {status})")
        
        upcoming = future.get('upcoming_notes', [])
        if upcoming:
            lines.append(f"Upcoming Meetings:")
            for note in upcoming:
                lines.append(f"  • {note.get('title')} (Scheduled: {note.get('due_date')})")
        
        lines.append("")
        lines.append(f"[END OF ACCOUNT: {account_name}]")
        lines.append("=" * 80)
        lines.append("")
    
    lines.append("")
    lines.append("IMPORTANT: When answering questions, always specify which account each piece of information belongs to. Do not mix information between accounts.")
    
    return '\n'.join(lines)