"""
Statistics API Endpoints
========================

REST API endpoints for analytics and performance metrics.

Endpoints:
    GET /statistics/overview - Get overall statistics
    GET /statistics/notes - Get detailed note statistics
    GET /statistics/activities - Get activity breakdown by type

Personal accounts: every endpoint leaves them out of the "all accounts" case unless ``include_private=true``;
an explicit ``account_ids`` selection that names a personal account always works.

Statistics Include:
    - Total notes, activities, and action items
    - Notes per week (current, last 4 weeks)
    - Activity breakdown by meeting type (internal, online, onsite, partner)
    - Notes by account
    - Performance metrics over time
"""
import logging
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends
from sqlalchemy import func, extract
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.note import Note as NoteModel, MeetingType, NoteTag
from app.models.action_item import ActionItem as ActionItemModel
from app.models.account import Account as AccountModel
from app.services.archive_filter import scope_account_ids
from app.services.default_account import default_account_id

router = APIRouter()
logger = logging.getLogger(__name__)


def _get_week_start(date: datetime) -> datetime:
    """
    Get the start of the week (Monday) for a given date.
    Week runs Monday-Sunday, so Sunday belongs to the week that started on the previous Monday.
    """
    # weekday(): Monday=0, Sunday=6
    days_since_monday = date.weekday()
    # If it's Sunday (6), we want to go back 6 days to get to Monday
    # If it's Monday (0), we want to stay on Monday (go back 0 days)
    return date - timedelta(days=days_since_monday)


def _get_date_range_from_period(period: str) -> tuple[datetime, datetime]:
    """
    Get start and end dates for a given period.
    Periods: 'this_week', 'last_week', 'this_month', 'this_year', 'all'
    Returns dates in UTC.
    """
    berlin_tz = ZoneInfo("Europe/Berlin")
    now_berlin = datetime.now(berlin_tz)
    
    if period == 'this_week':
        week_start = _get_week_start(now_berlin)
        week_end = week_start + timedelta(days=7)
        return week_start.astimezone(timezone.utc), week_end.astimezone(timezone.utc)
    
    elif period == 'last_week':
        current_week_start = _get_week_start(now_berlin)
        last_week_start = current_week_start - timedelta(weeks=1)
        last_week_end = current_week_start
        return last_week_start.astimezone(timezone.utc), last_week_end.astimezone(timezone.utc)
    
    elif period == 'this_month':
        month_start = now_berlin.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        if month_start.month == 12:
            month_end = month_start.replace(year=month_start.year + 1, month=1)
        else:
            month_end = month_start.replace(month=month_start.month + 1)
        return month_start.astimezone(timezone.utc), month_end.astimezone(timezone.utc)
    
    elif period == 'this_year':
        year_start = now_berlin.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        year_end = year_start.replace(year=year_start.year + 1)
        return year_start.astimezone(timezone.utc), year_end.astimezone(timezone.utc)
    
    else:  # 'all' or any other value
        # Return a very old date to current date + 1 day
        return datetime(2000, 1, 1, tzinfo=timezone.utc), datetime.now(timezone.utc) + timedelta(days=1)


def _get_custom_date_range(start_date: str, end_date: str) -> tuple[datetime, datetime]:
    """
    Parse custom date range from ISO format strings (YYYY-MM-DD).
    Converts from Berlin timezone to UTC for database comparison.
    
    Args:
        start_date: Start date in ISO format (YYYY-MM-DD)
        end_date: End date in ISO format (YYYY-MM-DD)
    
    Returns:
        Tuple of (start_datetime_utc, end_datetime_utc)
    """
    berlin_tz = ZoneInfo("Europe/Berlin")
    
    # Parse dates and set to start of day in Berlin timezone
    start_dt = datetime.strptime(start_date, "%Y-%m-%d").replace(
        hour=0, minute=0, second=0, microsecond=0, tzinfo=berlin_tz
    )
    
    # End date should include the entire day, so set to start of next day
    end_dt = datetime.strptime(end_date, "%Y-%m-%d").replace(
        hour=0, minute=0, second=0, microsecond=0, tzinfo=berlin_tz
    ) + timedelta(days=1)
    
    # Convert to UTC for database comparison
    return start_dt.astimezone(timezone.utc), end_dt.astimezone(timezone.utc)


def _resolve_date_range(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    date_range: Optional[str] = 'all'
) -> tuple[datetime, datetime]:
    """
    Resolve date range from either custom dates or preset period.
    Priority: custom dates (start_date/end_date) > preset (date_range)
    
    Args:
        start_date: Custom start date in ISO format (YYYY-MM-DD)
        end_date: Custom end date in ISO format (YYYY-MM-DD)
        date_range: Preset period ('this_week', 'last_week', etc.)
    
    Returns:
        Tuple of (start_datetime_utc, end_datetime_utc)
    """
    # If both custom dates are provided, use them
    if start_date and end_date:
        return _get_custom_date_range(start_date, end_date)
    
    # Otherwise, fall back to preset period
    return _get_date_range_from_period(date_range or 'all')


def _get_date_range(weeks_ago: int = 0) -> tuple[datetime, datetime]:
    """
    Get start and end dates for a week range.
    Week runs Monday 00:00:00 to Sunday 23:59:59.
    Uses Berlin timezone for week calculation, then converts to UTC for database comparison.
    """
    # Get current time in Berlin timezone
    berlin_tz = ZoneInfo("Europe/Berlin")
    today_berlin = datetime.now(berlin_tz)
    
    # Get the Monday of the target week in Berlin time
    current_week_monday = _get_week_start(today_berlin)
    week_start_berlin = current_week_monday - timedelta(weeks=weeks_ago)
    
    # Week ends on Sunday at 23:59:59, which is the same as Monday 00:00:00 of next week
    week_end_berlin = week_start_berlin + timedelta(days=7)
    
    # Convert to UTC for database comparison (database stores in UTC)
    week_start_utc = week_start_berlin.astimezone(timezone.utc)
    week_end_utc = week_end_berlin.astimezone(timezone.utc)
    
    return week_start_utc, week_end_utc


@router.get("/statistics/overview")
def get_statistics_overview(
    account_ids: Optional[str] = None,
    date_range: Optional[str] = 'all',
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    include_private: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get overall statistics overview.
    
    Query params:
        - account_ids: Comma-separated account IDs to filter by
        - date_range: Time period filter (this_week, last_week, this_month, this_year, all)
        - start_date: Custom start date in ISO format (YYYY-MM-DD) - takes priority over date_range
        - end_date: Custom end date in ISO format (YYYY-MM-DD) - takes priority over date_range
    
    Returns:
        - total_notes: Total number of notes
        - total_action_items: Total number of action items (with status breakdown)
        - total_accounts: Total number of accounts
        - notes_current_week: Notes created this week
        - notes_last_week: Notes created last week
        - notes_last_4_weeks: Notes created in last 4 weeks
        - avg_notes_per_week: Average notes per week (last 4 weeks)
    """
    # Parse account IDs filter
    account_id_list = None
    if account_ids:
        try:
            account_id_list = [int(id.strip()) for id in account_ids.split(',') if id.strip()]
        except ValueError:
            pass
    account_id_list = scope_account_ids(db, account_id_list, include_private)
    
    # Get date range filter (custom dates take priority)
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    
    # Build base queries with optional account and date filters
    notes_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    action_items_query = db.query(func.count(ActionItemModel.id)).filter(
        ActionItemModel.created_at >= range_start,
        ActionItemModel.created_at < range_end
    )
    
    if account_id_list:
        notes_query = notes_query.filter(NoteModel.account_id.in_(account_id_list))
        action_items_query = action_items_query.filter(ActionItemModel.account_id.in_(account_id_list))
    
    # Total counts
    total_notes = notes_query.scalar()
    total_action_items = action_items_query.scalar()
    accounts_count_query = db.query(func.count(AccountModel.id)).filter(AccountModel.archived_at.is_(None))
    if account_id_list:
        accounts_count_query = accounts_count_query.filter(AccountModel.id.in_(account_id_list))
    elif not include_private:
        accounts_count_query = accounts_count_query.filter(AccountModel.is_personal.is_(False))
    total_accounts = accounts_count_query.scalar()
    
    # Action items by status (with date range filter); archived ones no longer count as open work
    action_items_open = db.query(func.count(ActionItemModel.id)).filter(
        ActionItemModel.status == 'open',
        ActionItemModel.is_archived.is_(False),
        ActionItemModel.created_at >= range_start,
        ActionItemModel.created_at < range_end
    )
    action_items_in_progress = db.query(func.count(ActionItemModel.id)).filter(
        ActionItemModel.status == 'in_progress',
        ActionItemModel.is_archived.is_(False),
        ActionItemModel.created_at >= range_start,
        ActionItemModel.created_at < range_end
    )
    action_items_completed = db.query(func.count(ActionItemModel.id)).filter(
        ActionItemModel.status == 'completed',
        ActionItemModel.created_at >= range_start,
        ActionItemModel.created_at < range_end
    )
    
    if account_id_list:
        action_items_open = action_items_open.filter(ActionItemModel.account_id.in_(account_id_list))
        action_items_in_progress = action_items_in_progress.filter(ActionItemModel.account_id.in_(account_id_list))
        action_items_completed = action_items_completed.filter(ActionItemModel.account_id.in_(account_id_list))
    
    # Current week
    current_week_start, current_week_end = _get_date_range(0)
    logger.info(f"Current week range: {current_week_start} to {current_week_end}")
    notes_current_week_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.created_at >= current_week_start,
        NoteModel.created_at < current_week_end
    )
    if account_id_list:
        notes_current_week_query = notes_current_week_query.filter(NoteModel.account_id.in_(account_id_list))
    notes_current_week = notes_current_week_query.scalar()
    logger.info(f"Notes this week: {notes_current_week}")
    
    # Debug: Check the most recent note
    recent_note = db.query(NoteModel.created_at).order_by(NoteModel.created_at.desc()).first()
    if recent_note:
        logger.info(f"Most recent note created at: {recent_note[0]}")
    
    # Last week
    last_week_start, last_week_end = _get_date_range(1)
    notes_last_week_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.created_at >= last_week_start,
        NoteModel.created_at < last_week_end
    )
    if account_id_list:
        notes_last_week_query = notes_last_week_query.filter(NoteModel.account_id.in_(account_id_list))
    notes_last_week = notes_last_week_query.scalar()
    
    # Last 4 weeks
    four_weeks_start, _ = _get_date_range(4)
    notes_last_4_weeks_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.created_at >= four_weeks_start
    )
    if account_id_list:
        notes_last_4_weeks_query = notes_last_4_weeks_query.filter(NoteModel.account_id.in_(account_id_list))
    notes_last_4_weeks = notes_last_4_weeks_query.scalar()
    
    # Average per week (last 4 weeks)
    avg_notes_per_week = round(notes_last_4_weeks / 4, 2) if notes_last_4_weeks > 0 else 0
    
    return {
        "total_notes": total_notes or 0,
        "total_action_items": total_action_items or 0,
        "action_items_open": action_items_open.scalar() or 0,
        "action_items_in_progress": action_items_in_progress.scalar() or 0,
        "action_items_completed": action_items_completed.scalar() or 0,
        "total_accounts": total_accounts or 0,
        "notes_current_week": notes_current_week or 0,
        "notes_last_week": notes_last_week or 0,
        "notes_last_4_weeks": notes_last_4_weeks or 0,
        "avg_notes_per_week": avg_notes_per_week,
    }


@router.get("/statistics/recent-activity")
def get_recent_activity(
    account_ids: Optional[str] = None,
    date_range: Optional[str] = 'all',
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    include_private: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get recent notes and activities from the current week and rest (top 10).
    
    Query params:
        - account_ids: Comma-separated account IDs to filter by
        - date_range: Time period filter (this_week, last_week, this_month, this_year, all)
        - start_date: Custom start date in ISO format (YYYY-MM-DD) - takes priority over date_range
        - end_date: Custom end date in ISO format (YYYY-MM-DD) - takes priority over date_range
    
    Returns:
        - this_week_notes: Top 5 most recent notes from this week (or within date range)
        - this_week_activities: Top 5 most recent action items from this week (open/in_progress only)
        - rest_notes: Top 10 most recent notes from before this week (or outside date range)
        - rest_activities: Top 10 most recent action items from before this week (open/in_progress only)
    """
    from zoneinfo import ZoneInfo
    
    # Parse account IDs filter
    account_id_list = None
    if account_ids:
        try:
            account_id_list = [int(id.strip()) for id in account_ids.split(',') if id.strip()]
        except ValueError:
            pass
    account_id_list = scope_account_ids(db, account_id_list, include_private)
    
    # Get date range filter (custom dates take priority)
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    
    # Get current week range for splitting "this week" vs "rest"
    current_week_start, current_week_end = _get_date_range(0)
    
    # If custom date range is used, use it as the "this week" range
    if start_date and end_date:
        this_week_start = range_start
        this_week_end = range_end
    else:
        this_week_start = current_week_start
        this_week_end = current_week_end
    
    # Get top 5 most recent notes from "this week" (or custom range)
    this_week_notes_query = db.query(NoteModel).filter(
        NoteModel.created_at >= this_week_start,
        NoteModel.created_at < this_week_end
    )
    if account_id_list:
        this_week_notes_query = this_week_notes_query.filter(NoteModel.account_id.in_(account_id_list))
    this_week_notes = this_week_notes_query.order_by(NoteModel.created_at.desc()).limit(5).all()
    
    # Get top 10 most recent notes from before "this week" (or outside custom range)
    rest_notes_query = db.query(NoteModel).filter(
        NoteModel.created_at < this_week_start
    )
    if account_id_list:
        rest_notes_query = rest_notes_query.filter(NoteModel.account_id.in_(account_id_list))
    rest_notes = rest_notes_query.order_by(NoteModel.created_at.desc()).limit(10).all()
    
    # Get top 5 most recent action items from this week (open/in_progress only)
    this_week_activities_query = db.query(ActionItemModel).filter(
        ActionItemModel.created_at >= current_week_start,
        ActionItemModel.created_at < current_week_end,
        ActionItemModel.status.in_(['open', 'in_progress']),
        ActionItemModel.is_archived.is_(False)
    )
    if account_id_list:
        this_week_activities_query = this_week_activities_query.filter(ActionItemModel.account_id.in_(account_id_list))
    this_week_activities = this_week_activities_query.order_by(ActionItemModel.created_at.desc()).limit(5).all()
    
    # Get top 10 most recent action items from before this week (open/in_progress only)
    rest_activities_query = db.query(ActionItemModel).filter(
        ActionItemModel.created_at < current_week_start,
        ActionItemModel.status.in_(['open', 'in_progress']),
        ActionItemModel.is_archived.is_(False)
    )
    if account_id_list:
        rest_activities_query = rest_activities_query.filter(ActionItemModel.account_id.in_(account_id_list))
    rest_activities = rest_activities_query.order_by(ActionItemModel.created_at.desc()).limit(10).all()
    
    # Convert to dict format
    def format_notes(notes):
        return [
            {
                "id": note.id,
                "account_id": note.account_id,
                "title": note.title,
                "created_at": note.created_at.isoformat() if note.created_at else None,
                "updated_at": note.updated_at.isoformat() if note.updated_at else None,
            }
            for note in notes
        ]
    
    def format_activities(activities):
        return [
            {
                "id": activity.id,
                "account_id": activity.account_id,
                "title": activity.title,
                "status": activity.status,
                "created_at": activity.created_at.isoformat() if activity.created_at else None,
                "updated_at": activity.updated_at.isoformat() if activity.updated_at else None,
            }
            for activity in activities
        ]
    
    return {
        "this_week_notes": format_notes(this_week_notes),
        "this_week_activities": format_activities(this_week_activities),
        "rest_notes": format_notes(rest_notes),
        "rest_activities": format_activities(rest_activities),
    }


@router.get("/statistics/notes")
def get_notes_statistics(
    account_ids: Optional[str] = None,
    date_range: Optional[str] = 'all',
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    include_private: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get detailed note statistics.
    
    Query params:
        - account_ids: Comma-separated account IDs to filter by
        - date_range: Time period filter (this_week, last_week, this_month, this_year, all)
        - start_date: Custom start date in ISO format (YYYY-MM-DD) - takes priority over date_range
        - end_date: Custom end date in ISO format (YYYY-MM-DD) - takes priority over date_range
    
    Returns:
        - by_meeting_type: Breakdown by meeting type (internal, online, onsite, partner)
        - by_week: Notes per week for last 12 weeks
        - by_account: Top 10 accounts by note count
        - by_month: Notes per month for last 6 months
    """
    # Parse account IDs filter
    account_id_list = None
    if account_ids:
        try:
            account_id_list = [int(id.strip()) for id in account_ids.split(',') if id.strip()]
        except ValueError:
            pass
    account_id_list = scope_account_ids(db, account_id_list, include_private)
    
    # Get date range filter (custom dates take priority)
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    
    # By meeting type (with filters)
    meeting_type_query = db.query(
        NoteModel.meeting_type,
        func.count(NoteModel.id).label('count')
    ).filter(
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    
    if account_id_list:
        meeting_type_query = meeting_type_query.filter(NoteModel.account_id.in_(account_id_list))
    
    meeting_type_stats = meeting_type_query.group_by(NoteModel.meeting_type).all()

    # Seed with the current taxonomy so the response always exposes these keys,
    # then accumulate counts for whatever values actually exist in the DB
    # (including any legacy/unknown values) without rejecting them.
    by_meeting_type = {
        "customer": 0,
        "onsite": 0,
        "email": 0,
        "partner": 0,
        "internal": 0,
        "generic": 0,
    }
    for stat in meeting_type_stats:
        key = stat.meeting_type if stat.meeting_type is not None else "generic"
        by_meeting_type[key] = by_meeting_type.get(key, 0) + (stat.count or 0)
    
    # By week (last 12 weeks) - with filters
    by_week = []
    for week_offset in range(11, -1, -1):
        week_start, week_end = _get_date_range(week_offset)
        count_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end
        )
        if account_id_list:
            count_query = count_query.filter(NoteModel.account_id.in_(account_id_list))
        count = count_query.scalar()
        
        by_week.append({
            "week_start": week_start.strftime("%Y-%m-%d"),
            "week_end": (week_end - timedelta(days=1)).strftime("%Y-%m-%d"),
            "count": count or 0,
            "label": f"Week {week_start.strftime('%b %d')}"
        })
    
    # By account (top 10) - with date filter
    account_query = db.query(
        AccountModel.name,
        func.count(NoteModel.id).label('count')
    ).join(NoteModel, AccountModel.id == NoteModel.account_id)\
     .filter(
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    
    if account_id_list:
        account_query = account_query.filter(NoteModel.account_id.in_(account_id_list))
    
    # General (account-less) work lives on the default account; keep it out of the
    # customer ranking.
    general_account_id = default_account_id(db)
    if general_account_id is not None:
        account_query = account_query.filter(AccountModel.id != general_account_id)

    account_query = account_query.group_by(AccountModel.name)\
     .order_by(func.count(NoteModel.id).desc())\
     .limit(10)
    
    account_stats = account_query.all()
    
    by_account = [
        {"account_name": stat.name, "count": stat.count}
        for stat in account_stats
    ]
    
    # By month (last 6 months) - with filters
    by_month = []
    today = datetime.now()
    for month_offset in range(5, -1, -1):
        target_date = today - timedelta(days=30 * month_offset)
        month_start = target_date.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        
        # Calculate next month start
        if month_start.month == 12:
            month_end = month_start.replace(year=month_start.year + 1, month=1)
        else:
            month_end = month_start.replace(month=month_start.month + 1)
        
        count_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= month_start,
            NoteModel.created_at < month_end
        )
        if account_id_list:
            count_query = count_query.filter(NoteModel.account_id.in_(account_id_list))
        count = count_query.scalar()
        
        by_month.append({
            "month": month_start.strftime("%Y-%m"),
            "label": month_start.strftime("%B %Y"),
            "count": count or 0
        })
    
    return {
        "by_meeting_type": by_meeting_type,
        "by_week": by_week,
        "by_account": by_account,
        "by_month": by_month
    }


@router.get("/statistics/activities")
def get_activities_statistics(
    account_ids: Optional[str] = None,
    date_range: Optional[str] = 'all',
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    include_private: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get activity statistics breakdown.
    
    Query params:
        - account_ids: Comma-separated account IDs to filter by
        - date_range: Time period filter (this_week, last_week, this_month, this_year, all)
        - start_date: Custom start date in ISO format (YYYY-MM-DD) - takes priority over date_range
        - end_date: Custom end date in ISO format (YYYY-MM-DD) - takes priority over date_range
    
    Returns detailed breakdown of activities:
        - customer_calls: Online meetings count
        - onsite_visits: Onsite meetings count
        - internal_discussions: Internal notes count
        - by_week: Activity breakdown per week (last 8 weeks)
    """
    # Parse account IDs filter
    account_id_list = None
    if account_ids:
        try:
            account_id_list = [int(id.strip()) for id in account_ids.split(',') if id.strip()]
        except ValueError:
            pass
    account_id_list = scope_account_ids(db, account_id_list, include_private)
    
    # Get date range filter (custom dates take priority)
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    
    # Overall counts by type (with filters)
    internal_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.meeting_type == MeetingType.INTERNAL.value,
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    online_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.meeting_type == MeetingType.CUSTOMER.value,
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    onsite_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.meeting_type == 'onsite',
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    partner_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.meeting_type == MeetingType.PARTNER.value,
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    
    if account_id_list:
        internal_query = internal_query.filter(NoteModel.account_id.in_(account_id_list))
        online_query = online_query.filter(NoteModel.account_id.in_(account_id_list))
        onsite_query = onsite_query.filter(NoteModel.account_id.in_(account_id_list))
        partner_query = partner_query.filter(NoteModel.account_id.in_(account_id_list))
    
    internal_count = internal_query.scalar()
    online_count = online_query.scalar()
    onsite_count = onsite_query.scalar()
    partner_count = partner_query.scalar()
    
    # By week breakdown (last 8 weeks) - with filters
    by_week = []
    for week_offset in range(7, -1, -1):
        week_start, week_end = _get_date_range(week_offset)
        
        internal_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end,
            NoteModel.meeting_type == MeetingType.INTERNAL.value
        )
        online_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end,
            NoteModel.meeting_type == MeetingType.CUSTOMER.value
        )
        onsite_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end,
            NoteModel.meeting_type == 'onsite'
        )
        partner_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end,
            NoteModel.meeting_type == MeetingType.PARTNER.value
        )
        
        if account_id_list:
            internal_query = internal_query.filter(NoteModel.account_id.in_(account_id_list))
            online_query = online_query.filter(NoteModel.account_id.in_(account_id_list))
            onsite_query = onsite_query.filter(NoteModel.account_id.in_(account_id_list))
            partner_query = partner_query.filter(NoteModel.account_id.in_(account_id_list))
        
        internal = internal_query.scalar()
        online = online_query.scalar()
        onsite = onsite_query.scalar()
        partner = partner_query.scalar()
        
        by_week.append({
            "week_start": week_start.strftime("%Y-%m-%d"),
            "week_label": f"Week {week_start.strftime('%b %d')}",
            "internal": internal or 0,
            "online": online or 0,
            "onsite": onsite or 0,
            "partner": partner or 0,
            "total": (internal or 0) + (online or 0) + (onsite or 0) + (partner or 0)
        })
    
    return {
        "internal_discussions": internal_count or 0,
        "customer_calls": online_count or 0,
        "onsite_visits": onsite_count or 0,
        "partner_meetings": partner_count or 0,
        "total_activities": (internal_count or 0) + (online_count or 0) + (onsite_count or 0) + (partner_count or 0),
        "by_week": by_week
    }


@router.get("/statistics/performance")
def get_performance_metrics(
    account_ids: Optional[str] = None,
    date_range: Optional[str] = 'all',
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    include_private: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get performance metrics for management reporting.
    
    Query params:
        - account_ids: Comma-separated account IDs to filter by
        - date_range: Time period filter (this_week, last_week, this_month, this_year, all)
        - start_date: Custom start date in ISO format (YYYY-MM-DD) - takes priority over date_range
        - end_date: Custom end date in ISO format (YYYY-MM-DD) - takes priority over date_range
    
    Returns:
        - weekly_summary: Summary for current and last 4 weeks
        - activity_distribution: Percentage breakdown by type
    """
    # Parse account IDs filter
    account_id_list = None
    if account_ids:
        try:
            account_id_list = [int(id.strip()) for id in account_ids.split(',') if id.strip()]
        except ValueError:
            pass
    account_id_list = scope_account_ids(db, account_id_list, include_private)
    
    # Get date range filter (custom dates take priority)
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    
    # Weekly summary (current + last 4 weeks) - with filters
    weekly_summary = []
    for week_offset in range(4, -1, -1):
        week_start, week_end = _get_date_range(week_offset)
        
        total_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end
        )
        if account_id_list:
            total_query = total_query.filter(NoteModel.account_id.in_(account_id_list))
        total = total_query.scalar()
        
        internal_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end,
            NoteModel.meeting_type == MeetingType.INTERNAL.value
        )
        if account_id_list:
            internal_query = internal_query.filter(NoteModel.account_id.in_(account_id_list))
        internal = internal_query.scalar()
        
        online_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end,
            NoteModel.meeting_type == MeetingType.CUSTOMER.value
        )
        if account_id_list:
            online_query = online_query.filter(NoteModel.account_id.in_(account_id_list))
        online = online_query.scalar()
        
        onsite_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end,
            NoteModel.meeting_type == 'onsite'
        )
        if account_id_list:
            onsite_query = onsite_query.filter(NoteModel.account_id.in_(account_id_list))
        onsite = onsite_query.scalar()
        
        partner_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= week_start,
            NoteModel.created_at < week_end,
            NoteModel.meeting_type == MeetingType.PARTNER.value
        )
        if account_id_list:
            partner_query = partner_query.filter(NoteModel.account_id.in_(account_id_list))
        partner = partner_query.scalar()
        
        weekly_summary.append({
            "week_start": week_start.strftime("%Y-%m-%d"),
            "week_label": week_start.strftime("%b %d, %Y"),
            "is_current_week": week_offset == 0,
            "total_notes": total or 0,
            "internal": internal or 0,
            "customer_calls": online or 0,
            "onsite_visits": onsite or 0,
            "partner_meetings": partner or 0
        })
    
    # Calculate activity distribution percentages - with filters
    total_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        total_query = total_query.filter(NoteModel.account_id.in_(account_id_list))
    total_all = total_query.scalar() or 0
    
    internal_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.meeting_type == MeetingType.INTERNAL.value,
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        internal_query = internal_query.filter(NoteModel.account_id.in_(account_id_list))
    internal_all = internal_query.scalar() or 0
    
    online_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.meeting_type == MeetingType.CUSTOMER.value,
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        online_query = online_query.filter(NoteModel.account_id.in_(account_id_list))
    online_all = online_query.scalar() or 0
    
    onsite_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.meeting_type == 'onsite',
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        onsite_query = onsite_query.filter(NoteModel.account_id.in_(account_id_list))
    onsite_all = onsite_query.scalar() or 0
    
    partner_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.meeting_type == MeetingType.PARTNER.value,
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        partner_query = partner_query.filter(NoteModel.account_id.in_(account_id_list))
    partner_all = partner_query.scalar() or 0
    
    activity_distribution = {
        "internal_percentage": round((internal_all / total_all * 100), 1) if total_all > 0 else 0,
        "customer_calls_percentage": round((online_all / total_all * 100), 1) if total_all > 0 else 0,
        "onsite_visits_percentage": round((onsite_all / total_all * 100), 1) if total_all > 0 else 0,
        "partner_meetings_percentage": round((partner_all / total_all * 100), 1) if total_all > 0 else 0
    }
    
    return {
        "weekly_summary": weekly_summary,
        "activity_distribution": activity_distribution
    }


@router.get("/statistics/accounts")
def get_account_statistics(
    account_ids: Optional[str] = None,
    date_range: Optional[str] = 'all',
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    include_private: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get statistics by account showing notes and activities per account.
    
    Query params:
        - account_ids: Comma-separated account IDs to filter by
        - date_range: Time period filter (this_week, last_week, this_month, this_year, all)
        - start_date: Custom start date in ISO format (YYYY-MM-DD) - takes priority over date_range
        - end_date: Custom end date in ISO format (YYYY-MM-DD) - takes priority over date_range
    
    Returns:
        - accounts: List of accounts with note counts and activity breakdown
    """
    # Parse account IDs filter
    account_id_list = None
    if account_ids:
        try:
            account_id_list = [int(id.strip()) for id in account_ids.split(',') if id.strip()]
        except ValueError:
            pass
    account_id_list = scope_account_ids(db, account_id_list, include_private)
    
    # Get date range filter (custom dates take priority)
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    
    # Build query for accounts with note counts (filtered by date)
    accounts_query = db.query(
        AccountModel.id,
        AccountModel.name,
        func.count(NoteModel.id).label('total_notes')
    ).outerjoin(
        NoteModel,
        (AccountModel.id == NoteModel.account_id) &
        (NoteModel.created_at >= range_start) &
        (NoteModel.created_at < range_end)
    ).group_by(AccountModel.id, AccountModel.name)
    
    if account_id_list:
        accounts_query = accounts_query.filter(AccountModel.id.in_(account_id_list))

    general_account_id = default_account_id(db)
    if general_account_id is not None:
        accounts_query = accounts_query.filter(AccountModel.id != general_account_id)
    
    accounts_query = accounts_query.order_by(func.count(NoteModel.id).desc())
    
    accounts_data = accounts_query.all()
    
    # Get activity breakdown for each account (with date filter)
    result = []
    for account in accounts_data:
        # Count by meeting type (with date filter)
        internal = db.query(func.count(NoteModel.id)).filter(
            NoteModel.account_id == account.id,
            NoteModel.meeting_type == MeetingType.INTERNAL.value,
            NoteModel.created_at >= range_start,
            NoteModel.created_at < range_end
        ).scalar() or 0
        
        online = db.query(func.count(NoteModel.id)).filter(
            NoteModel.account_id == account.id,
            NoteModel.meeting_type == MeetingType.CUSTOMER.value,
            NoteModel.created_at >= range_start,
            NoteModel.created_at < range_end
        ).scalar() or 0
        
        onsite = db.query(func.count(NoteModel.id)).filter(
            NoteModel.account_id == account.id,
            NoteModel.meeting_type == 'onsite',
            NoteModel.created_at >= range_start,
            NoteModel.created_at < range_end
        ).scalar() or 0
        
        partner = db.query(func.count(NoteModel.id)).filter(
            NoteModel.account_id == account.id,
            NoteModel.meeting_type == MeetingType.PARTNER.value,
            NoteModel.created_at >= range_start,
            NoteModel.created_at < range_end
        ).scalar() or 0
        
        # Count action items for this account (with date filter)
        action_items = db.query(func.count(ActionItemModel.id)).filter(
            ActionItemModel.account_id == account.id,
            ActionItemModel.created_at >= range_start,
            ActionItemModel.created_at < range_end
        ).scalar() or 0
        
        result.append({
            "account_id": account.id,
            "account_name": account.name,
            "total_notes": account.total_notes,
            "customer_calls": online,
            "onsite_visits": onsite,
            "internal_discussions": internal,
            "partner_meetings": partner,
            "action_items": action_items,
            "total_activities": account.total_notes + action_items,
        })
    
    return {
        "accounts": result
    }


@router.get("/statistics/advanced")
def get_advanced_statistics(
    account_ids: Optional[str] = None,
    date_range: Optional[str] = 'all',
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    include_private: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get advanced analytics for comprehensive dashboard.
    
    Query params:
        - account_ids: Comma-separated account IDs to filter by
        - date_range: Time period filter (this_week, last_week, this_month, this_year, all)
        - start_date: Custom start date in ISO format (YYYY-MM-DD) - takes priority over date_range
        - end_date: Custom end date in ISO format (YYYY-MM-DD) - takes priority over date_range
    
    Returns:
        - notes_by_day_of_week: Activity patterns by weekday
        - notes_by_hour: Activity patterns by hour of day
        - avg_notes_per_account: Average notes per account
        - accounts_with_most_growth: Accounts with increasing activity
        - activity_heatmap: Monthly activity heatmap data
        - person_activity: Notes per person/role
        - tags_frequency: Most used tags
        - response_time_metrics: Time between notes per account
        - quarterly_comparison: Quarter-over-quarter comparison
        - engagement_score: Account engagement metrics
    """
    from datetime import datetime, timedelta
    from collections import defaultdict
    
    # Parse account IDs filter
    account_id_list = None
    if account_ids:
        try:
            account_id_list = [int(id.strip()) for id in account_ids.split(',') if id.strip()]
        except ValueError:
            pass
    account_id_list = scope_account_ids(db, account_id_list, include_private)
    
    # Get date range filter (custom dates take priority)
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    
    # 1. Notes by day of week - with filters
    notes_query = db.query(NoteModel).filter(
        NoteModel.created_at.isnot(None),
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        notes_query = notes_query.filter(NoteModel.account_id.in_(account_id_list))
    
    notes_with_dates = notes_query.all()
    day_counts = defaultdict(int)
    for note in notes_with_dates:
        day_name = note.created_at.strftime('%A')
        day_counts[day_name] += 1
    
    days_order = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    notes_by_day = [{"day": day, "count": day_counts.get(day, 0)} for day in days_order]
    
    # 2. Average notes per account - with filters
    accounts_query = db.query(AccountModel)
    if account_id_list:
        accounts_query = accounts_query.filter(AccountModel.id.in_(account_id_list))
    total_accounts = accounts_query.count() or 1
    
    notes_count_query = db.query(func.count(NoteModel.id)).filter(
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        notes_count_query = notes_count_query.filter(NoteModel.account_id.in_(account_id_list))
    total_notes = notes_count_query.scalar() or 0
    avg_notes_per_account = round(total_notes / total_accounts, 2)
    
    # 3. Activity growth - respects date filter
    # Calculate the duration of the selected range and split it in half for comparison
    from zoneinfo import ZoneInfo
    berlin_tz = ZoneInfo("Europe/Berlin")
    now = datetime.now(berlin_tz)
    
    accounts_growth = []
    accounts_query = db.query(AccountModel)
    if account_id_list:
        accounts_query = accounts_query.filter(AccountModel.id.in_(account_id_list))
    accounts = accounts_query.all()
    
    # Calculate midpoint of the selected date range
    range_duration = range_end - range_start
    midpoint = range_start + (range_duration / 2)
    
    for account in accounts[:20]:  # Top 20 accounts
        # Recent period: midpoint to end
        recent_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.account_id == account.id,
            NoteModel.created_at >= midpoint,
            NoteModel.created_at < range_end
        )
        recent_count = recent_query.scalar() or 0
        
        # Previous period: start to midpoint
        previous_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.account_id == account.id,
            NoteModel.created_at >= range_start,
            NoteModel.created_at < midpoint
        )
        previous_count = previous_query.scalar() or 0
        
        growth = recent_count - previous_count
        if recent_count > 0 or previous_count > 0:
            accounts_growth.append({
                "account_name": account.name,
                "recent_count": recent_count,
                "previous_count": previous_count,
                "growth": growth
            })
    
    accounts_growth.sort(key=lambda x: x['growth'], reverse=True)
    
    # 4. Monthly heatmap (last 12 months) - with filters
    monthly_data = []
    for month_offset in range(11, -1, -1):
        target_date = now - timedelta(days=30 * month_offset)
        month_start = target_date.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        
        if month_start.month == 12:
            month_end = month_start.replace(year=month_start.year + 1, month=1)
        else:
            month_end = month_start.replace(month=month_start.month + 1)
        
        internal_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= month_start,
            NoteModel.created_at < month_end,
            NoteModel.meeting_type == MeetingType.INTERNAL.value
        )
        if account_id_list:
            internal_query = internal_query.filter(NoteModel.account_id.in_(account_id_list))
        internal = internal_query.scalar() or 0
        
        online_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= month_start,
            NoteModel.created_at < month_end,
            NoteModel.meeting_type == MeetingType.CUSTOMER.value
        )
        if account_id_list:
            online_query = online_query.filter(NoteModel.account_id.in_(account_id_list))
        online = online_query.scalar() or 0
        
        onsite_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= month_start,
            NoteModel.created_at < month_end,
            NoteModel.meeting_type == 'onsite'
        )
        if account_id_list:
            onsite_query = onsite_query.filter(NoteModel.account_id.in_(account_id_list))
        onsite = onsite_query.scalar() or 0
        
        partner_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= month_start,
            NoteModel.created_at < month_end,
            NoteModel.meeting_type == MeetingType.PARTNER.value
        )
        if account_id_list:
            partner_query = partner_query.filter(NoteModel.account_id.in_(account_id_list))
        partner = partner_query.scalar() or 0
        
        monthly_data.append({
            "month": month_start.strftime("%b %Y"),
            "internal": internal,
            "online": online,
            "onsite": onsite,
            "partner": partner,
            "total": internal + online + onsite + partner
        })
    
    # 5. Tags frequency - with filters
    tags_query = db.query(
        NoteTag.tag_name,
        func.count(NoteTag.note_id).label('count')
    ).join(NoteModel, NoteTag.note_id == NoteModel.id).filter(
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        tags_query = tags_query.filter(NoteModel.account_id.in_(account_id_list))
    
    tags_query = tags_query.group_by(NoteTag.tag_name).order_by(func.count(NoteTag.note_id).desc())
    tags_frequency = [{"tag": tag.tag_name, "count": tag.count} for tag in tags_query.limit(15).all()]
    
    # 6. Quarterly comparison - Calendar quarters (Q1=Jan-Mar, Q2=Apr-Jun, Q3=Jul-Sep, Q4=Oct-Dec)
    # Show all 4 quarters of the current year - with filters
    quarters = []
    current_year = now.year
    
    # Generate all 4 quarters of the current year (Q1, Q2, Q3, Q4)
    for quarter_num in range(1, 5):
        # Calculate quarter start and end dates
        quarter_start_month = (quarter_num - 1) * 3 + 1
        quarter_start = datetime(current_year, quarter_start_month, 1)
        
        if quarter_num == 4:
            quarter_end = datetime(current_year + 1, 1, 1)
        else:
            quarter_end = datetime(current_year, quarter_start_month + 3, 1)
        
        count_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.created_at >= quarter_start,
            NoteModel.created_at < quarter_end
        )
        if account_id_list:
            count_query = count_query.filter(NoteModel.account_id.in_(account_id_list))
        count = count_query.scalar() or 0
        
        quarters.append({
            "quarter": f"Q{quarter_num} {current_year}",
            "count": count,
            "year": current_year,
            "quarter_num": quarter_num
        })
    
    # 7. Account engagement score (notes + action items) - using absolute values - with filters
    engagement_scores = []
    for account in accounts[:15]:
        notes_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.account_id == account.id,
            NoteModel.created_at >= range_start,
            NoteModel.created_at < range_end
        )
        notes_count = notes_query.scalar() or 0
        
        action_items_query = db.query(func.count(ActionItemModel.id)).filter(
            ActionItemModel.account_id == account.id,
            ActionItemModel.created_at >= range_start,
            ActionItemModel.created_at < range_end
        )
        action_items_count = action_items_query.scalar() or 0
        
        engagement_score = notes_count + action_items_count  # Absolute values, no multiplier
        
        if engagement_score > 0:
            engagement_scores.append({
                "account_name": account.name,
                "notes_count": notes_count,
                "action_items_count": action_items_count,
                "engagement_score": engagement_score
            })
    
    engagement_scores.sort(key=lambda x: x['engagement_score'], reverse=True)
    
    # 8. Account heatmap - tiles showing consumption (notes + action items) - with filters
    account_heatmap = []
    for account in accounts[:30]:  # Top 30 accounts for heatmap
        notes_query = db.query(func.count(NoteModel.id)).filter(
            NoteModel.account_id == account.id,
            NoteModel.created_at >= range_start,
            NoteModel.created_at < range_end
        )
        notes_count = notes_query.scalar() or 0
        
        action_items_query = db.query(func.count(ActionItemModel.id)).filter(
            ActionItemModel.account_id == account.id,
            ActionItemModel.created_at >= range_start,
            ActionItemModel.created_at < range_end
        )
        action_items_count = action_items_query.scalar() or 0
        
        total_activity = notes_count + action_items_count
        
        if total_activity > 0:
            account_heatmap.append({
                "account_id": account.id,
                "account_name": account.name,
                "notes_count": notes_count,
                "action_items_count": action_items_count,
                "total_activity": total_activity
            })
    
    account_heatmap.sort(key=lambda x: x['total_activity'], reverse=True)
    
    return {
        "notes_by_day_of_week": notes_by_day,
        "avg_notes_per_account": avg_notes_per_account,
        "accounts_with_most_growth": accounts_growth[:10],
        "activity_heatmap": monthly_data,
        "tags_frequency": tags_frequency,
        "quarterly_comparison": quarters,
        "engagement_scores": engagement_scores[:10],
        "account_heatmap": account_heatmap[:30]
    }

@router.get("/statistics/weekly-breakdown")
def get_weekly_breakdown(
    account_ids: Optional[str] = None,
    date_range: Optional[str] = 'last_8_weeks',
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    include_private: bool = False,
    db: Session = Depends(get_db)
):
    """
    Get weekly breakdown of notes and activities with drill-down capability.
    
    Query params:
        - account_ids: Comma-separated account IDs to filter by
        - date_range: Time period (last_8_weeks, last_12_weeks, this_month, this_year, all)
        - start_date: Custom start date in ISO format (YYYY-MM-DD)
        - end_date: Custom end date in ISO format (YYYY-MM-DD)
    
    Returns:
        - weeks: Array of weekly data with notes and activities counts
        - Each week can be drilled down to daily data
    """
    from collections import defaultdict
    
    # Parse account IDs filter
    account_id_list = None
    if account_ids:
        try:
            account_id_list = [int(id.strip()) for id in account_ids.split(',') if id.strip()]
        except ValueError:
            pass
    account_id_list = scope_account_ids(db, account_id_list, include_private)
    
    # Get date range
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    
    # Query notes
    notes_query = db.query(NoteModel).filter(
        NoteModel.created_at.isnot(None),
        NoteModel.created_at >= range_start,
        NoteModel.created_at < range_end
    )
    if account_id_list:
        notes_query = notes_query.filter(NoteModel.account_id.in_(account_id_list))
    notes = notes_query.all()
    
    # Query activities (action items)
    activities_query = db.query(ActionItemModel).filter(
        ActionItemModel.created_at.isnot(None),
        ActionItemModel.created_at >= range_start,
        ActionItemModel.created_at < range_end
    )
    if account_id_list:
        activities_query = activities_query.filter(ActionItemModel.account_id.in_(account_id_list))
    activities = activities_query.all()
    
    # Group by week
    weekly_data = defaultdict(lambda: {
        'notes_count': 0,
        'activities_count': 0,
        'notes_by_account': defaultdict(int),
        'activities_by_account': defaultdict(int),
        'daily_breakdown': defaultdict(lambda: {'notes': 0, 'activities': 0})
    })
    
    berlin_tz = ZoneInfo("Europe/Berlin")
    
    for note in notes:
        note_date = note.created_at.astimezone(berlin_tz)
        week_start = _get_week_start(note_date)
        week_key = week_start.strftime('%Y-%m-%d')
        
        weekly_data[week_key]['notes_count'] += 1
        weekly_data[week_key]['notes_by_account'][note.account_id] += 1
        
        day_key = note_date.strftime('%Y-%m-%d')
        weekly_data[week_key]['daily_breakdown'][day_key]['notes'] += 1
    
    for activity in activities:
        activity_date = activity.created_at.astimezone(berlin_tz)
        week_start = _get_week_start(activity_date)
        week_key = week_start.strftime('%Y-%m-%d')
        
        weekly_data[week_key]['activities_count'] += 1
        weekly_data[week_key]['activities_by_account'][activity.account_id] += 1
        
        day_key = activity_date.strftime('%Y-%m-%d')
        weekly_data[week_key]['daily_breakdown'][day_key]['activities'] += 1
    
    # Format response
    weeks = []
    for week_start_str in sorted(weekly_data.keys()):
        week_start_date = datetime.strptime(week_start_str, '%Y-%m-%d').replace(tzinfo=berlin_tz)
        week_end_date = week_start_date + timedelta(days=6)
        
        week_data = weekly_data[week_start_str]
        
        # Format daily breakdown
        daily_breakdown = []
        for i in range(7):
            day_date = week_start_date + timedelta(days=i)
            day_key = day_date.strftime('%Y-%m-%d')
            day_data = week_data['daily_breakdown'].get(day_key, {'notes': 0, 'activities': 0})
            
            daily_breakdown.append({
                'date': day_key,
                'day_label': day_date.strftime('%a, %b %d'),
                'notes_count': day_data['notes'],
                'activities_count': day_data['activities']
            })
        
        weeks.append({
            'week_start': week_start_str,
            'week_end': week_end_date.strftime('%Y-%m-%d'),
            'week_label': f"Week of {week_start_date.strftime('%b %d')}",
            'notes_count': week_data['notes_count'],
            'activities_count': week_data['activities_count'],
            'notes_by_account': [
                {'account_id': acc_id, 'count': count}
                for acc_id, count in week_data['notes_by_account'].items()
            ],
            'activities_by_account': [
                {'account_id': acc_id, 'count': count}
                for acc_id, count in week_data['activities_by_account'].items()
            ],
            'daily_breakdown': daily_breakdown
        })
    
    return {
        'weeks': weeks,
        'period': {
            'start': range_start.isoformat(),
            'end': range_end.isoformat()
        }
    }
