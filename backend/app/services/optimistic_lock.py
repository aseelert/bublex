"""Optimistic locking for notes and activities, without a database column.

A client that wants protection against lost updates sends the `updated_at` it loaded as
`expected_updated_at` (body field of the PUT, or the `expected_updated_at` argument of the
MCP update tools). When the stored `updated_at` differs, the update is refused (REST: 409 with
the current record, MCP: a tool result with `isError`). Leaving the field out keeps the old
"last write wins" behaviour, so existing clients keep working.

Timestamps are compared as UTC instants, tolerant of `Z`, offsets, a missing zone (= UTC) and
lost sub-microsecond digits: a client value without fraction only matches a stored value without
fraction, otherwise the comparison is made per millisecond (JavaScript Dates cannot hold microseconds).
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional, Tuple


class EditConflict(Exception):
    """The record changed since the client loaded it."""

    def __init__(self, current_updated_at: Optional[str]):
        self.current_updated_at = current_updated_at
        super().__init__(
            "This was changed elsewhere since you loaded it (current updated_at: "
            f"{current_updated_at}). Read the current version, merge your change and retry, "
            "or leave expected_updated_at out to overwrite."
        )


def _parse(value: Any) -> Tuple[datetime, bool]:
    """Return (naive UTC datetime, had_fraction)."""
    if isinstance(value, datetime):
        dt, fraction = value, value.microsecond != 0
    else:
        text = str(value).strip()
        if not text:
            raise ValueError("expected_updated_at is empty")
        fraction = "." in text.split("T")[-1].split("+")[0].split("Z")[0].split(" ")[-1]
        try:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00").replace(" ", "T", 1))
        except ValueError as exc:
            raise ValueError(f"expected_updated_at must be an ISO timestamp, got {value!r}") from exc
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt, fraction


def timestamps_match(expected: Any, current: Optional[datetime]) -> bool:
    """True when `expected` (client value) names the same moment as the stored `current`."""
    if current is None:
        return True  # nothing stored to compare with
    exp, fraction = _parse(expected)
    cur, _ = _parse(current)
    if not fraction:
        # whole seconds sent: only equal to a stored value that has no fraction (created rows carry whole seconds)
        return exp == cur.replace(microsecond=0) and cur.microsecond == 0
    if fraction:
        return exp.replace(microsecond=exp.microsecond - exp.microsecond % 1000) == cur.replace(
            microsecond=cur.microsecond - cur.microsecond % 1000
        )
    return exp.replace(microsecond=0) == cur.replace(microsecond=0)


def check_expected(expected: Any, current: Optional[datetime]) -> None:
    """Raise EditConflict when `expected` is given and differs from `current`. None = no check."""
    if expected is None or expected == "":
        return
    if not timestamps_match(expected, current):
        raise EditConflict(current.isoformat() if current else None)
