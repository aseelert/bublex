"""
Statistics insights
===================

Numbers for the "Trends", "Runtime" and "Rhythm" views of the Statistics page (and the MCP tool
``bublex_get_statistics_insights``). Everything is computed on the fly from existing notes, tags, product
highlights and activities: no database change, nothing stored.

Sections (all built by :func:`build_insights`):

``weekly``      last N weeks (Monday to Sunday, Europe/Berlin): notes created, activities created, activities
                completed, and the median days an activity took (by completion week).
``calendar``    one entry per day of the last N weeks: notes and activities created (a GitHub style calendar).
``rhythm``      notes created per weekday x hour over the same weeks.
``trending``    tags, products and accounts that moved most: ``recent`` (last ``window_days``) against
                ``previous`` (the window before), the change, a state (new, rising, steady, cooling, quiet)
                and a weekly sparkline of the last 8 weeks.
``sensitive``   how many notes are marked sensitive: total, share, recent against previous window, per account
                and per month. Counts only: no title, text or tag of a sensitive note is ever returned.
``runtime``     how long activities take from creation to completion (median, mean, 90th percentile, buckets,
                on-time share, trend by week, slowest accounts), how old the open ones are, and a gantt
                list of open and recently completed activities.

Scope: archived accounts are always left out; personal accounts only with ``include_private``; an explicit
``account_ids`` list wins (see services/archive_filter.py). The built-in default account (General Activities)
is left out of the account trend, like every other account ranking. Archived notes are not counted.
"""
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from statistics import median
from typing import Any, Dict, Iterable, List, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.action_item import ActionItem, ActionItemStatus
from app.models.note import Note, NoteTag
from app.services.archive_filter import scope_account_ids
from app.services.default_account import default_account_id

TZ = ZoneInfo("Europe/Berlin")
SPARK_WEEKS = 8
TOP = 8
SECTIONS = ("weekly", "calendar", "rhythm", "trending", "sensitive", "runtime")
LEAD_BUCKETS = (  # (label, upper bound in days, exclusive)
    ("Same day", 1), ("1-2 days", 3), ("3-7 days", 8), ("8-14 days", 15), ("15-30 days", 31), ("31-90 days", 91), ("Over 90 days", None),
)
AGE_BUCKETS = (("Up to 7 days", 8), ("8-14 days", 15), ("15-30 days", 31), ("31-90 days", 91), ("Over 90 days", None))


def _local(value: Optional[datetime]) -> Optional[datetime]:
    """A stored timestamp as Berlin time. SQLite hands back naive datetimes that were stored as UTC."""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(TZ)


def _week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _week_index(day: date, first_week: date) -> int:
    return (_week_start(day) - first_week).days // 7


def _percentile(sorted_values: List[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    pos = min(len(sorted_values) - 1, max(0, int(round(pct * (len(sorted_values) - 1)))))
    return sorted_values[pos]


def _state(recent: int, previous: int) -> str:
    if previous == 0 and recent > 0:
        return "new"
    if recent == 0 and previous > 0:
        return "quiet"
    if previous and recent >= previous * 1.25 and recent - previous >= 1:
        return "rising"
    if previous and recent <= previous * 0.75 and previous - recent >= 1:
        return "cooling"
    return "steady"


def _trend_rows(names: Dict[Any, str], recent: Counter, previous: Counter, spark: Dict[Any, List[int]], extra: Optional[Dict[Any, Dict[str, Any]]] = None) -> List[Dict[str, Any]]:
    rows = []
    for key in set(recent) | set(previous):
        r, p = recent.get(key, 0), previous.get(key, 0)
        if r == 0 and p == 0:
            continue
        row = {
            "name": names.get(key, str(key)),
            "recent": r,
            "previous": p,
            "delta": r - p,
            "pct": round((r - p) * 100 / p) if p else None,
            "state": _state(r, p),
            "spark": spark.get(key, [0] * SPARK_WEEKS),
        }
        if extra and key in extra:
            row.update(extra[key])
        rows.append(row)
    # biggest movers up, then the busiest; "quiet" ones (nothing recently) go last
    rows.sort(key=lambda x: (x["state"] == "quiet", -x["delta"], -x["recent"], x["name"].lower()))
    return rows[:TOP]


def _spark_for(buckets: Dict[Any, Dict[int, int]]) -> Dict[Any, List[int]]:
    return {key: [weeks.get(i, 0) for i in range(SPARK_WEEKS)] for key, weeks in buckets.items()}


def build_insights(
    db: Session,
    account_ids: Optional[List[int]] = None,
    include_private: bool = False,
    range_start: Optional[datetime] = None,
    range_end: Optional[datetime] = None,
    window_days: int = 30,
    weeks: int = 26,
    sections: Optional[Iterable[str]] = None,
) -> Dict[str, Any]:
    window_days = max(7, min(int(window_days), 90))
    weeks = max(8, min(int(weeks), 52))
    wanted = set(sections) if sections else set(SECTIONS)
    scoped = scope_account_ids(db, account_ids, include_private)
    today = datetime.now(TZ).date()
    first_week = _week_start(today) - timedelta(weeks=weeks - 1)
    cal_start = first_week
    recent_from = today - timedelta(days=window_days - 1)
    previous_from = recent_from - timedelta(days=window_days)
    spark_first = _week_start(today) - timedelta(weeks=SPARK_WEEKS - 1)
    skip_account = default_account_id(db)

    def notes_q(*cols):
        q = db.query(*cols) if cols else db.query(Note)
        q = q.filter(Note.is_archived.is_(False), Note.created_at.isnot(None))
        return q.filter(Note.account_id.in_(scoped)) if scoped else q

    def items_q(*cols):
        q = db.query(*cols) if cols else db.query(ActionItem)
        q = q.filter(ActionItem.created_at.isnot(None))
        return q.filter(ActionItem.account_id.in_(scoped)) if scoped else q

    out: Dict[str, Any] = {"generated_at": datetime.now(TZ).isoformat(timespec="seconds"), "window_days": window_days, "weeks": weeks}
    account_names = {a.id: a.name for a in db.query(Account.id, Account.name).all()}

    # one pass over the notes of the calendar span feeds weekly, calendar and rhythm
    need_notes = wanted & {"weekly", "calendar", "rhythm"}
    note_days: List[tuple] = []
    if need_notes:
        floor = datetime.combine(cal_start, datetime.min.time(), tzinfo=TZ).astimezone(timezone.utc)
        for (created,) in notes_q(Note.created_at).filter(Note.created_at >= floor).all():
            local = _local(created)
            if local:
                note_days.append((local.date(), local.hour, local.weekday()))

    created_items: List[datetime] = []
    done_items: List[tuple] = []
    if wanted & {"weekly", "calendar"}:
        floor = datetime.combine(cal_start, datetime.min.time(), tzinfo=TZ).astimezone(timezone.utc)
        for (created,) in items_q(ActionItem.created_at).filter(ActionItem.created_at >= floor).all():
            local = _local(created)
            if local:
                created_items.append(local)

    if "weekly" in wanted or "runtime" in wanted:
        completed_rows = items_q(ActionItem.created_at, ActionItem.completed_at, ActionItem.due_date, ActionItem.account_id, ActionItem.id).filter(
            ActionItem.status == ActionItemStatus.COMPLETED, ActionItem.completed_at.isnot(None)
        ).all()
        for created, completed, due, acc, _id in completed_rows:
            c, d = _local(created), _local(completed)
            if c and d:
                done_items.append((c, d, due, acc))

    if "weekly" in wanted:
        by_week: Dict[int, Dict[str, Any]] = {i: {"notes": 0, "created": 0, "completed": 0, "lead": []} for i in range(weeks)}
        for day, _h, _w in note_days:
            i = _week_index(day, first_week)
            if 0 <= i < weeks:
                by_week[i]["notes"] += 1
        for local in created_items:
            i = _week_index(local.date(), first_week)
            if 0 <= i < weeks:
                by_week[i]["created"] += 1
        for c, d, _due, _acc in done_items:
            i = _week_index(d.date(), first_week)
            if 0 <= i < weeks:
                by_week[i]["completed"] += 1
                by_week[i]["lead"].append(max(0.0, (d - c).total_seconds() / 86400))
        out["weekly"] = [
            {
                "week_start": (first_week + timedelta(weeks=i)).isoformat(),
                "label": (first_week + timedelta(weeks=i)).strftime("%d.%m."),
                "notes": v["notes"],
                "activities_created": v["created"],
                "activities_completed": v["completed"],
                "median_days": round(median(v["lead"]), 1) if v["lead"] else None,
            }
            for i, v in sorted(by_week.items())
        ]

    if "calendar" in wanted:
        per_day: Dict[date, List[int]] = defaultdict(lambda: [0, 0])
        for day, _h, _w in note_days:
            per_day[day][0] += 1
        for local in created_items:
            per_day[local.date()][1] += 1
        days = []
        cursor = cal_start
        while cursor <= today:
            n, a = per_day.get(cursor, [0, 0])
            days.append({"date": cursor.isoformat(), "notes": n, "activities": a, "total": n + a})
            cursor += timedelta(days=1)
        out["calendar"] = {"from": cal_start.isoformat(), "to": today.isoformat(), "max": max([d["total"] for d in days] or [0]), "days": days}

    if "rhythm" in wanted:
        grid: Counter = Counter()
        for _day, hour, dow in note_days:
            grid[(dow, hour)] += 1
        out["rhythm"] = {
            "max": max(grid.values(), default=0),
            "total": sum(grid.values()),
            "cells": [{"dow": d, "hour": h, "count": c} for (d, h), c in sorted(grid.items())],
        }

    if "trending" in wanted:
        out["trending"] = _trending(db, scoped, include_private, today, window_days, recent_from, previous_from, spark_first, account_names, skip_account)

    if "sensitive" in wanted:
        out["sensitive"] = _sensitive(db, scoped, notes_q, today, recent_from, previous_from, account_names, range_start, range_end)

    if "runtime" in wanted:
        out["runtime"] = _runtime(db, scoped, items_q, done_items, today, weeks, first_week, account_names)

    return out


def _trending(db, scoped, include_private, today, window_days, recent_from, previous_from, spark_first, account_names, skip_account) -> Dict[str, Any]:
    floor_day = previous_from
    floor = datetime.combine(min(floor_day, spark_first), datetime.min.time(), tzinfo=TZ).astimezone(timezone.utc)

    def bucket(day: date, store_recent, store_prev, store_spark, key):
        if day >= recent_from:
            store_recent[key] += 1
        elif day >= previous_from:
            store_prev[key] += 1
        if day >= spark_first:
            store_spark[key][_week_index(day, spark_first)] += 1

    # tags
    t_recent: Counter = Counter()
    t_prev: Counter = Counter()
    t_spark: Dict[str, Dict[int, int]] = defaultdict(lambda: defaultdict(int))
    q = db.query(NoteTag.tag_name, Note.created_at).join(Note, NoteTag.note_id == Note.id).filter(
        Note.is_archived.is_(False), Note.created_at >= floor, Note.is_sensitive.is_(False)
    )
    if scoped:
        q = q.filter(Note.account_id.in_(scoped))
    for tag, created in q.all():
        local = _local(created)
        if local and tag and tag.strip():
            bucket(local.date(), t_recent, t_prev, t_spark, tag.strip())
    tags = _trend_rows({k: k for k in set(t_recent) | set(t_prev)}, t_recent, t_prev, _spark_for(t_spark))

    # products: same matching as the product heatmap (whole word in title, text or tags)
    from app.api.product_heatmap import _mentions

    p_recent: Counter = Counter()
    p_prev: Counter = Counter()
    p_spark: Dict[str, Dict[int, int]] = defaultdict(lambda: defaultdict(int))
    competitor: Dict[str, bool] = {}
    from app.models.product_highlight import ProductHighlight

    for p in db.query(ProductHighlight).all():
        competitor[p.product_name] = bool(p.is_competitor)
    span = (today - min(previous_from, spark_first)).days + 1
    for note, day, hit in _mentions(db, span, scoped or None, include_private=include_private):
        if day is None or note.is_sensitive:  # sensitive notes never feed a ranking that names them
            continue
        for h in hit:
            bucket(day, p_recent, p_prev, p_spark, h.product_name)
    products = _trend_rows({k: k for k in set(p_recent) | set(p_prev)}, p_recent, p_prev, _spark_for(p_spark),
                           {k: {"is_competitor": competitor.get(k, False)} for k in set(p_recent) | set(p_prev)})

    # accounts: notes plus activities created
    a_recent: Counter = Counter()
    a_prev: Counter = Counter()
    a_spark: Dict[int, Dict[int, int]] = defaultdict(lambda: defaultdict(int))
    nq = db.query(Note.account_id, Note.created_at).filter(Note.is_archived.is_(False), Note.created_at >= floor)
    iq = db.query(ActionItem.account_id, ActionItem.created_at).filter(ActionItem.created_at >= floor)
    if scoped:
        nq = nq.filter(Note.account_id.in_(scoped))
        iq = iq.filter(ActionItem.account_id.in_(scoped))
    for acc, created in list(nq.all()) + list(iq.all()):
        local = _local(created)
        if local and acc != skip_account and (not scoped or acc in scoped):
            bucket(local.date(), a_recent, a_prev, a_spark, acc)
    accounts = _trend_rows({k: account_names.get(k, f"#{k}") for k in set(a_recent) | set(a_prev)}, a_recent, a_prev, _spark_for(a_spark),
                           {k: {"account_id": k} for k in set(a_recent) | set(a_prev)})
    return {"tags": tags, "products": products, "accounts": accounts}


def _sensitive(db, scoped, notes_q, today, recent_from, previous_from, account_names, range_start, range_end) -> Dict[str, Any]:
    total_all = notes_q(func.count(Note.id)).scalar() or 0
    rows = notes_q(Note.account_id, Note.created_at).filter(Note.is_sensitive.is_(True)).all()
    per_account: Counter = Counter()
    per_month: Counter = Counter()
    recent = previous = in_period = 0
    for acc, created in rows:
        local = _local(created)
        if not local:
            continue
        per_account[acc] += 1
        per_month[local.strftime("%Y-%m")] += 1
        day = local.date()
        if day >= recent_from:
            recent += 1
        elif day >= previous_from:
            previous += 1
        if (range_start is None or local >= range_start.astimezone(TZ)) and (range_end is None or local < range_end.astimezone(TZ)):
            in_period += 1
    months = []
    cursor = date(today.year, today.month, 1)
    for _ in range(12):
        months.append(cursor)
        cursor = (cursor - timedelta(days=1)).replace(day=1)
    months.reverse()
    total = len(rows)
    return {
        "total": total,
        "in_period": in_period,
        "all_notes": total_all,
        "share_pct": round(total * 100 / total_all, 1) if total_all else 0.0,
        "recent": recent,
        "previous": previous,
        "state": _state(recent, previous),
        "by_account": [
            {"account_id": acc, "name": account_names.get(acc, f"#{acc}"), "count": n}
            for acc, n in per_account.most_common(TOP)
        ],
        "by_month": [{"month": m.strftime("%Y-%m"), "label": m.strftime("%b"), "count": per_month.get(m.strftime("%Y-%m"), 0)} for m in months],
    }


def _runtime(db, scoped, items_q, done_items, today, weeks, first_week, account_names) -> Dict[str, Any]:
    leads: List[float] = []
    on_time = with_due = 0
    per_account: Dict[int, List[float]] = defaultdict(list)
    for c, d, due, acc in done_items:
        days = max(0.0, (d - c).total_seconds() / 86400)
        leads.append(days)
        per_account[acc].append(days)
        if due:
            with_due += 1
            if d.date() <= due:
                on_time += 1
    leads_sorted = sorted(leads)
    buckets = []
    lower = 0.0
    for label, upper in LEAD_BUCKETS:
        n = sum(1 for v in leads if v >= lower and (upper is None or v < upper))
        buckets.append({"label": label, "count": n})
        lower = upper if upper is not None else lower

    open_rows = items_q(ActionItem).filter(
        ActionItem.is_archived.is_(False), ActionItem.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS])
    ).all()
    ages = []
    for it in open_rows:
        local = _local(it.created_at)
        if local:
            ages.append((max(0, (today - local.date()).days), it))
    age_buckets = []
    lower = 0
    for label, upper in AGE_BUCKETS:
        n = sum(1 for age, _ in ages if age >= lower and (upper is None or age < upper))
        age_buckets.append({"label": label, "count": n})
        lower = upper if upper is not None else lower
    overdue = sum(1 for _age, it in ages if it.due_date and it.due_date < today)

    def gantt_row(it: ActionItem) -> Dict[str, Any]:
        created = _local(it.created_at)
        completed = _local(it.completed_at) if it.completed_at else None
        return {
            "id": it.id,
            "title": it.title,
            "account_id": it.account_id,
            "account_name": account_names.get(it.account_id, f"#{it.account_id}"),
            "status": it.status.value if hasattr(it.status, "value") else str(it.status),
            "created": created.date().isoformat() if created else None,
            "due": it.due_date.isoformat() if it.due_date else None,
            "completed": completed.date().isoformat() if completed else None,
            "overdue": bool(it.due_date and it.due_date < today and it.status in (ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS)),
        }

    oldest_open = [it for _age, it in sorted(ages, key=lambda x: -x[0])[:12]]
    recent_done = (
        items_q(ActionItem).filter(ActionItem.status == ActionItemStatus.COMPLETED, ActionItem.completed_at.isnot(None))
        .order_by(ActionItem.completed_at.desc()).limit(10).all()
    )
    seen = set()
    gantt = []
    for it in oldest_open + list(recent_done):
        if it.id not in seen:
            seen.add(it.id)
            gantt.append(gantt_row(it))
    slow = sorted(
        ({"account_id": acc, "name": account_names.get(acc, f"#{acc}"), "count": len(v), "median_days": round(median(v), 1)} for acc, v in per_account.items() if len(v) >= 2),
        key=lambda x: -x["median_days"],
    )[:TOP]
    return {
        "completed": len(leads),
        "median_days": round(median(leads), 1) if leads else None,
        "mean_days": round(sum(leads) / len(leads), 1) if leads else None,
        "p90_days": round(_percentile(leads_sorted, 0.9), 1) if leads else None,
        "on_time_pct": round(on_time * 100 / with_due) if with_due else None,
        "with_due_date": with_due,
        "buckets": buckets,
        "open": len(ages),
        "overdue": overdue,
        "open_median_age_days": round(median([a for a, _ in ages]), 1) if ages else None,
        "open_age_buckets": age_buckets,
        "slowest_accounts": slow,
        "gantt": gantt,
        "today": today.isoformat(),
    }
