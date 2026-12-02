"""
Report period from a chat question
==================================

The manager report covers the period set in its filters (the last two weeks by default). A question that names
its own period ("give my manager an overview of my 2026", "what happened last month", "Q3", "dieses Jahr")
should be answered for that period, not for the filters. ``period_from_question`` finds it; it returns None
when the question names no period, and never a period that ends after today.
"""
from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Optional, Tuple

THIS_YEAR = r"this year|dieses jahr|diesem jahr|quest'anno|questo anno|cette ann[ée]e|este a[ñn]o|year to date|ytd"
LAST_YEAR = r"last year|letztes jahr|letzten jahr|vorjahr|l'anno scorso|anno scorso|l'ann[ée]e derni[èe]re|el a[ñn]o pasado"
THIS_MONTH = r"this month|diesen monat|diesem monat|questo mese|ce mois|este mes"
LAST_MONTH = r"last month|letzten monat|letzter monat|vormonat|il mese scorso|mese scorso|le mois dernier|el mes pasado"
UNITS = {"day": 1, "days": 1, "tag": 1, "tage": 1, "tagen": 1, "giorni": 1, "jours": 1, "dias": 1, "días": 1,
         "week": 7, "weeks": 7, "woche": 7, "wochen": 7, "settimane": 7, "semaines": 7, "semanas": 7,
         "month": 30, "months": 30, "monat": 30, "monate": 30, "monaten": 30, "mesi": 30, "mois": 30, "meses": 30}


def _clip(start: date, end: date, today: date) -> Tuple[str, str]:
    return start.isoformat(), min(end, today).isoformat()


def period_from_question(question: str, today: Optional[date] = None) -> Optional[Tuple[str, str]]:
    """(start, end) as YYYY-MM-DD for the period a question names, or None."""
    today = today or date.today()
    q = (question or "").lower()
    m = re.search(r"\bq([1-4])\s*(?:/|of|')?\s*((?:19|20)\d{2})?\b", q)
    if m:
        year = int(m.group(2) or today.year)
        first = date(year, 3 * int(m.group(1)) - 2, 1)
        last = (date(year + (first.month == 10), (first.month + 3 - 1) % 12 + 1, 1)) - timedelta(days=1)
        return _clip(first, last, today) if first <= today else None
    if re.search(LAST_YEAR, q):
        return _clip(date(today.year - 1, 1, 1), date(today.year - 1, 12, 31), today)
    if re.search(THIS_YEAR, q):
        return _clip(date(today.year, 1, 1), today, today)
    if re.search(LAST_MONTH, q):
        end = today.replace(day=1) - timedelta(days=1)
        return _clip(end.replace(day=1), end, today)
    if re.search(THIS_MONTH, q):
        return _clip(today.replace(day=1), today, today)
    m = re.search(r"\b(?:last|past|letzten|ultimi|ultime|derniers|dernières|últimos|ultimos)\s+(\d{1,3})\s+(\w+)", q)
    if m and m.group(2) in UNITS:
        return _clip(today - timedelta(days=int(m.group(1)) * UNITS[m.group(2)]), today, today)
    years = [int(y) for y in re.findall(r"(?<![\d.-])((?:19|20)\d{2})(?![\d.-])", q)]
    if len(set(years)) == 1 and years[0] <= today.year:  # "my 2026", "in 2025"; a date like 2026-10-03 is not a year
        return _clip(date(years[0], 1, 1), date(years[0], 12, 31), today)
    return None
