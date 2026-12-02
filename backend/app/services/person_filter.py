"""Shared parsing of the person filter (single ``person_id`` plus several ``person_ids``).

REST endpoints take a comma separated ``person_ids`` string next to the old single id, MCP tools take
``person_ids`` as an array of integers. Any of the people matches; when both forms are given the result is
the union. Empty values are ignored, anything that is not an integer is rejected.
"""
from typing import Any, Iterable, List, Optional

from fastapi import HTTPException

PERSON_IDS_DESCRIPTION = "Comma separated person ids (any of them matches); combined with the single id as a union."


def parse_person_ids(single: Optional[int] = None, many: Any = None) -> Optional[List[int]]:
    """Merge a single id and a list (comma separated string, or list of ints) into unique ids.

    Returns ``None`` when no person filter was given (do not filter), else a non-empty list in the order given.
    Raises ``ValueError`` for values that are not integers.
    """
    ids: List[int] = []
    if single:
        ids.append(_to_int(single))
    if many is None:
        parts: Iterable[Any] = []
    elif isinstance(many, str):
        parts = many.split(",")
    elif isinstance(many, (list, tuple, set)):
        parts = many
    else:
        parts = [many]
    for part in parts:
        if isinstance(part, str):
            part = part.strip()
            if not part:
                continue
        elif part is None:
            continue
        ids.append(_to_int(part))
    unique = list(dict.fromkeys(ids))
    return unique or None


def _to_int(value: Any) -> int:
    if isinstance(value, bool) or (isinstance(value, float) and not value.is_integer()):
        raise ValueError("person_ids must be integers")
    try:
        return int(value.strip()) if isinstance(value, str) else int(value)
    except (TypeError, ValueError):
        raise ValueError(f"person_ids must be integers, got {value!r}") from None


def person_ids_or_422(single: Optional[int] = None, many: Any = None) -> Optional[List[int]]:
    """Same as ``parse_person_ids`` for REST endpoints: a bad value answers 422."""
    try:
        return parse_person_ids(single, many)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
