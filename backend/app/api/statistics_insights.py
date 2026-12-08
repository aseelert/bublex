"""
Statistics insights (trends, runtime, rhythm)
=============================================

    GET /api/statistics/insights

Trending tags, products and accounts, sensitive-note counts, how long activities take from open to done
(with a gantt list), weekly flow, a daily calendar and a weekday x hour rhythm. Built on the fly from existing
data (no database change, no flag). The sections and their fields are described in
``app/services/statistics_insights.py``.

Query parameters:
    - account_ids: comma separated ids (an explicit personal account works)
    - include_private: also count personal accounts (left out by default)
    - date_range / start_date / end_date: only used for the "in period" sensitive count; trends and weeks are
      always relative to today
    - window_days: size of the "recent" window for trends, 7-90 (default 30); "previous" is the window before it
    - weeks: weeks shown in weekly, calendar and rhythm, 8-52 (default 26)
    - sections: comma separated subset of weekly, calendar, rhythm, trending, sensitive, runtime (default all)

Sensitive notes: only counts are returned, never a title, text or tag.

Related Files:
    - app/api/mcp.py: bublex_get_statistics_insights
    - frontend/src/components/statistics/
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.statistics import _resolve_date_range, parse_account_ids
from app.database import get_db
from app.services.statistics_insights import SECTIONS, build_insights

router = APIRouter()


@router.get("/statistics/insights")
def get_statistics_insights(
    account_id_list: Optional[List[int]] = Depends(parse_account_ids),
    include_private: bool = False,
    date_range: Optional[str] = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    window_days: int = Query(30, ge=7, le=90),
    weeks: int = Query(26, ge=8, le=52),
    sections: Optional[str] = None,
    db: Session = Depends(get_db),
):
    range_start, range_end = _resolve_date_range(start_date, end_date, date_range)
    wanted = [s for s in (sections or "").split(",") if s.strip() in SECTIONS]
    return build_insights(
        db,
        account_ids=account_id_list,
        include_private=include_private,
        range_start=range_start,
        range_end=range_end,
        window_days=window_days,
        weeks=weeks,
        sections=[s.strip() for s in wanted] or None,
    )
