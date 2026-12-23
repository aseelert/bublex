"""
Archive browsing at scale: one kind at a time, filtered, paged, with counts
=========================================================================

Shared by ``GET /api/archive?kind=...`` (api/archive.py) and the MCP tool ``bublex_list_archive``.

Kinds: ``accounts``, ``people`` (internal team), ``contacts`` (customer contacts), ``clusters``, ``notes`` and
``activities`` (``persons`` and ``customers`` are accepted as old names). Notes and activities are the archived ones of
accounts that are still active; those of an archived account come back with the account and are counted there.

``deleted`` lists the notes in Recently deleted (app/services/note_bin.py). They are not archived: ``counts`` has their
number, ``total`` leaves them out, and their date is when they were deleted (``date_kind: "deleted"``).

Filters (all optional): ``q`` (name, or title and account name; never note content), ``account_id``, ``date_from`` /
``date_to`` (inclusive days, in the caller's time zone given by ``tz_offset`` minutes east of UTC), ``source``
(activities: ``auto`` = archived by the auto-archive job, ``manual`` = by you), ``sensitive`` (notes: ``only`` /
``hide``), ``include_private`` (personal accounts and their notes and activities are left out unless true or the
account is selected with ``account_id``, like every cross-account view), ``sort`` (``recent``, ``oldest``, ``name``).

The date of a row is when it was archived. Notes have no archive timestamp (no database change for this view), so a
note's date is its last change and the row says so (``date_kind: "changed"``); activities archived before the archive
timestamp existed fall back the same way.

The answer holds the page (``items``, ``total``, ``offset``, ``limit``, ``has_more``), ``counts`` per kind (only
``include_private`` applies, so tab numbers do not jump while filtering) and ``facets`` of the filtered set without
paging: ``months`` (``YYYY-MM`` -> rows, ignoring the date filter), ``accounts`` (notes and activities, ignoring the
account filter) and ``sources`` (activities, ignoring the source filter). Sensitive notes expose their title only.
"""
from __future__ import annotations

from contextlib import nullcontext
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session

from app.database import including_deleted_notes
from app.models.account import Account, person_accounts
from app.models.action_item import ActionItem
from app.models.cluster import Cluster, account_clusters
from app.models.customer import Customer, customer_accounts
from app.models.note import Note
from app.models.opportunity import Opportunity
from app.models.person import Person

KINDS = ("accounts", "people", "contacts", "clusters", "notes", "activities")
DELETED = "deleted"  # notes in Recently deleted: listed here too, but not archived
ALL_KINDS = (*KINDS, DELETED)
ALIASES = {"persons": "people", "customers": "contacts", "account": "accounts", "person": "people",
           "customer": "contacts", "cluster": "clusters", "note": "notes", "activity": "activities"}
SORTS = ("recent", "oldest", "name")
MAX_LIMIT = 200
DEFAULT_LIMIT = 50


class ArchiveQueryError(ValueError):
    """A filter value that cannot be used (unknown kind, bad date)."""


def normalize_kind(kind: Optional[str]) -> str:
    value = (kind or "").strip().lower()
    value = ALIASES.get(value, value)
    if value not in ALL_KINDS:
        raise ArchiveQueryError(f"kind must be one of: {', '.join(ALL_KINDS)}")
    return value


def _day(value: Any, name: str) -> Optional[date]:
    if value in (None, ""):
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        raise ArchiveQueryError(f"{name} must be a date YYYY-MM-DD")


def _not_personal(account_col):
    personal = select(Account.id).where(Account.is_personal.is_(True))
    return or_(account_col.is_(None), account_col.notin_(personal))


def _like(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _iso(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


class _Spec:
    """The pieces of one kind: base query (archived rows), date column, name column and row builder."""

    def __init__(self, db: Session, kind: str, include_private: bool, account_id: Optional[int]):
        self.db = db
        self.kind = kind
        scoped = account_id is not None
        if kind == DELETED:
            # also those of an archived account: they do not come back with it
            self.model = Note
            self.date_col = Note.deleted_at
            self.name_col = Note.title
            self.account_col = Note.account_id
            base = db.query(Note.id).join(Account, Account.id == Note.account_id).filter(Note.deleted_at.is_not(None))
            self.search_cols = (Note.title, Account.name)
        elif kind == "notes":
            self.model = Note
            self.date_col = Note.updated_at
            self.name_col = Note.title
            self.account_col = Note.account_id
            base = (
                db.query(Note.id)
                .join(Account, Account.id == Note.account_id)
                .filter(Note.is_archived.is_(True), Account.archived_at.is_(None))
            )
            self.search_cols = (Note.title, Account.name)
        elif kind == "activities":
            self.model = ActionItem
            self.date_col = func.coalesce(ActionItem.archived_at, ActionItem.updated_at)
            self.name_col = ActionItem.title
            self.account_col = ActionItem.account_id
            base = (
                db.query(ActionItem.id)
                .outerjoin(Account, Account.id == ActionItem.account_id)
                .filter(ActionItem.is_archived.is_(True), or_(Account.id.is_(None), Account.archived_at.is_(None)))
            )
            self.search_cols = (ActionItem.title, Account.name)
        else:
            self.model = {"accounts": Account, "people": Person, "contacts": Customer, "clusters": Cluster}[kind]
            self.date_col = self.model.archived_at
            self.name_col = self.model.name
            self.account_col = Account.id if kind == "accounts" else None
            base = db.query(self.model.id).filter(self.model.archived_at.isnot(None))
            self.search_cols = (self.model.name,)
        if not include_private and not scoped and self.account_col is not None:
            base = base.filter(_not_personal(self.account_col))
        self.base = base

    def account_filter(self, query, account_id: int):
        if self.kind in ("notes", "activities", DELETED):
            return query.filter(self.account_col == account_id)
        if self.kind == "accounts":
            return query.filter(Account.id == account_id)
        table, col = {
            "people": (person_accounts, person_accounts.c.person_id),
            "contacts": (customer_accounts, customer_accounts.c.customer_id),
            "clusters": (account_clusters, account_clusters.c.cluster_id),
        }[self.kind]
        members = select(col).where(table.c.account_id == account_id)
        return query.filter(self.model.id.in_(members))


def _apply(spec: _Spec, query, *, q: str, account_id: Optional[int], start: Optional[datetime], end: Optional[datetime],
           source: Optional[str], sensitive: Optional[str], skip: set):
    if q:
        pattern = _like(q.lower())
        query = query.filter(or_(*[func.lower(col).like(pattern, escape="\\") for col in spec.search_cols]))
    if account_id is not None and "account" not in skip:
        query = spec.account_filter(query, account_id)
    if "date" not in skip:
        if start is not None:
            query = query.filter(spec.date_col >= start)
        if end is not None:
            query = query.filter(spec.date_col < end)
    if spec.kind == "activities" and source and "source" not in skip:
        if source == "auto":
            query = query.filter(ActionItem.archived_by == "auto")
        elif source == "manual":
            query = query.filter(or_(ActionItem.archived_by.is_(None), ActionItem.archived_by != "auto"))
    if spec.kind in ("notes", DELETED) and sensitive in ("only", "hide"):
        query = query.filter(Note.is_sensitive.is_(sensitive == "only"))
    return query


def kind_counts(db: Session, include_private: bool = False) -> Dict[str, int]:
    """Archived rows per kind and their total, plus ``deleted`` (personal accounts only with ``include_private``)."""
    out: Dict[str, int] = {}
    for kind in KINDS:
        spec = _Spec(db, kind, include_private, None)
        out[kind] = int(spec.base.order_by(None).count())
    out["total"] = sum(out[k] for k in KINDS)
    with including_deleted_notes(db):
        out[DELETED] = int(_Spec(db, DELETED, include_private, None).base.order_by(None).count())
    return out


def browse(
    db: Session,
    kind: str,
    *,
    q: Optional[str] = None,
    account_id: Optional[int] = None,
    date_from: Any = None,
    date_to: Any = None,
    source: Optional[str] = None,
    sensitive: Optional[str] = None,
    include_private: bool = False,
    sort: Optional[str] = None,
    offset: int = 0,
    limit: int = DEFAULT_LIMIT,
    tz_offset: int = 0,
    with_facets: bool = True,
) -> Dict[str, Any]:
    """One page of one archived kind plus counts and facets (see module docstring)."""
    kind = normalize_kind(kind)
    sort = (sort or "recent").lower()
    if sort not in SORTS:
        raise ArchiveQueryError(f"sort must be one of: {', '.join(SORTS)}")
    if source not in (None, "", "auto", "manual"):
        raise ArchiveQueryError("source must be auto or manual")
    if sensitive not in (None, "", "only", "hide"):
        raise ArchiveQueryError("sensitive must be only or hide")
    try:
        tz_offset = max(-14 * 60, min(14 * 60, int(tz_offset or 0)))
    except (TypeError, ValueError):
        tz_offset = 0
    shift = timedelta(minutes=tz_offset)
    day_from, day_to = _day(date_from, "from"), _day(date_to, "to")
    # local midnight -> UTC (stored timestamps are UTC without zone)
    start = datetime.combine(day_from, datetime.min.time()) - shift if day_from else None
    end = datetime.combine(day_to + timedelta(days=1), datetime.min.time()) - shift if day_to else None
    offset = max(0, int(offset or 0))
    limit = max(1, min(MAX_LIMIT, int(limit or DEFAULT_LIMIT)))
    q = (q or "").strip()

    with including_deleted_notes(db) if kind == DELETED else nullcontext():
        result = _page(db, kind, include_private, account_id, q, start, end, source, sensitive, sort, offset, limit, tz_offset, with_facets)
    result["counts"] = kind_counts(db, include_private)
    return result


def _page(db: Session, kind: str, include_private: bool, account_id: Optional[int], q: str, start: Optional[datetime],
          end: Optional[datetime], source: Optional[str], sensitive: Optional[str], sort: str, offset: int, limit: int,
          tz_offset: int, with_facets: bool) -> Dict[str, Any]:
    spec = _Spec(db, kind, include_private, account_id)
    filters = dict(q=q, account_id=account_id, start=start, end=end, source=source or None, sensitive=sensitive or None)
    filtered = _apply(spec, spec.base, skip=set(), **filters)
    total = int(filtered.order_by(None).count())

    if sort == "name":
        order = [func.lower(spec.name_col).asc(), spec.model.id.asc()]
    elif sort == "oldest":
        order = [spec.date_col.is_(None), spec.date_col.asc(), spec.model.id.asc()]
    else:
        order = [spec.date_col.is_(None), spec.date_col.desc(), spec.model.id.desc()]
    ids = [row[0] for row in filtered.order_by(*order).offset(offset).limit(limit).all()]
    items = _rows(db, kind, ids)

    result: Dict[str, Any] = {
        "kind": kind,
        "items": items,
        "total": total,
        "offset": offset,
        "limit": limit,
        "has_more": offset + len(items) < total,
        "sort": sort,
    }
    if with_facets:
        result["facets"] = _facets(spec, filters, tz_offset)
    return result


def _facets(spec: _Spec, filters: Dict[str, Any], tz_offset: int) -> Dict[str, Any]:
    db = spec.db
    facets: Dict[str, Any] = {}
    # months, in the caller's time zone, without the date filter (the month menu lists every month)
    month_q = _apply(spec, spec.base, skip={"date"}, **filters).order_by(None).subquery()
    shifted = func.strftime("%Y-%m", spec.date_col, f"{tz_offset:+d} minutes")
    rows = (
        db.query(shifted.label("m"), func.count())
        .select_from(spec.model)
        .filter(spec.model.id.in_(select(month_q.c.id)))
        .group_by("m")
        .order_by(shifted.desc())
        .all()
    )
    facets["months"] = [{"month": m or "unknown", "count": int(c)} for m, c in rows]
    if spec.kind in ("notes", "activities", DELETED):
        acc_q = _apply(spec, spec.base, skip={"account"}, **filters).order_by(None).subquery()
        rows = (
            db.query(Account.id, Account.name, Account.is_personal, func.count(spec.model.id))
            .join(spec.model, spec.account_col == Account.id)
            .filter(spec.model.id.in_(select(acc_q.c.id)))
            .group_by(Account.id, Account.name, Account.is_personal)
            .order_by(func.lower(Account.name))
            .all()
        )
        facets["accounts"] = [{"id": a, "name": n, "is_personal": bool(p), "count": int(c)} for a, n, p, c in rows]
    if spec.kind == "activities":
        src_q = _apply(spec, spec.base, skip={"source"}, **filters).order_by(None).subquery()
        auto = case((ActionItem.archived_by == "auto", "auto"), else_="manual")
        rows = (
            db.query(auto.label("s"), func.count())
            .select_from(ActionItem)
            .filter(ActionItem.id.in_(select(src_q.c.id)))
            .group_by("s")
            .all()
        )
        got = {s: int(c) for s, c in rows}
        facets["sources"] = {"auto": got.get("auto", 0), "manual": got.get("manual", 0)}
    return facets


def _rows(db: Session, kind: str, ids: List[int]) -> List[Dict[str, Any]]:
    """Rows for the page ids, in the order of ``ids``. Never note content."""
    if not ids:
        return []
    by_id: Dict[int, Dict[str, Any]] = {}
    if kind in ("notes", DELETED):
        for nid, title, aid, sens, changed, deleted, aname, personal in (
            db.query(Note.id, Note.title, Note.account_id, Note.is_sensitive, Note.updated_at, Note.deleted_at, Account.name, Account.is_personal)
            .join(Account, Account.id == Note.account_id)
            .filter(Note.id.in_(ids))
        ):
            by_id[nid] = {"id": nid, "title": title, "account_id": aid, "account_name": aname,
                          "account_is_personal": bool(personal), "is_sensitive": bool(sens),
                          "archived_at": None, "changed_at": _iso(changed), "date": _iso(deleted or changed), "date_kind": "deleted" if deleted else "changed"}
    elif kind == "activities":
        for iid, title, aid, archived_at, by, status, changed, aname, personal in (
            db.query(ActionItem.id, ActionItem.title, ActionItem.account_id, ActionItem.archived_at, ActionItem.archived_by,
                     ActionItem.status, ActionItem.updated_at, Account.name, Account.is_personal)
            .outerjoin(Account, Account.id == ActionItem.account_id)
            .filter(ActionItem.id.in_(ids))
        ):
            by_id[iid] = {"id": iid, "title": title, "account_id": aid, "account_name": aname,
                          "account_is_personal": bool(personal), "archived_at": _iso(archived_at), "archived_by": by,
                          "status": getattr(status, "value", status),
                          "date": _iso(archived_at or changed), "date_kind": "archived" if archived_at else "changed"}
    elif kind == "accounts":
        def grouped(model) -> Dict[int, int]:
            rows = db.query(model.account_id, func.count(model.id)).filter(model.account_id.in_(ids)).group_by(model.account_id)
            return {a: int(c) for a, c in rows}

        notes, acts, opps = grouped(Note), grouped(ActionItem), grouped(Opportunity)
        for a in db.query(Account).filter(Account.id.in_(ids)):
            by_id[a.id] = {"id": a.id, "name": a.name, "is_personal": bool(a.is_personal), "archived_at": _iso(a.archived_at),
                           "date": _iso(a.archived_at), "date_kind": "archived",
                           "counts": {"notes": notes.get(a.id, 0), "activities": acts.get(a.id, 0), "opportunities": opps.get(a.id, 0)}}
    elif kind == "clusters":
        for c in db.query(Cluster).filter(Cluster.id.in_(ids)):
            accounts = sorted(({"id": a.id, "name": a.name} for a in c.accounts), key=lambda x: x["name"].lower())
            by_id[c.id] = {"id": c.id, "name": c.name, "archived_at": _iso(c.archived_at), "date": _iso(c.archived_at),
                           "date_kind": "archived", "accounts": accounts, "account_count": len(accounts)}
    else:
        model = Person if kind == "people" else Customer
        for row in db.query(model).filter(model.id.in_(ids)):
            by_id[row.id] = {"id": row.id, "name": row.name, "archived_at": _iso(row.archived_at),
                             "date": _iso(row.archived_at), "date_kind": "archived"}
    return [by_id[i] for i in ids if i in by_id]


# ---------------------------------------------------------------------------------------------- permanent delete

DELETE_KINDS = ("notes", "activities", DELETED)
MAX_DELETE_IDS = 200


def delete_archived(db: Session, kind: str, ids: List[Any]) -> Dict[str, Any]:
    """Permanently delete up to 200 ARCHIVED notes or activities, or notes in Recently deleted, in one transaction.

    Each row goes exactly the way the single delete goes (``app.services.permanent_delete``): attachments (files
    after the commit), note links, opportunity links, the row with its join rows, and the note's vectors after the
    commit. Rows that are not archived, not found or protected (the import audit note) are reported and skipped.
    """
    kind = normalize_kind(kind)
    if kind not in DELETE_KINDS:
        raise ArchiveQueryError("Permanent delete in bulk is available for notes, activities and deleted notes only")
    try:
        wanted = list(dict.fromkeys(int(i) for i in ids))
    except (TypeError, ValueError):
        raise ArchiveQueryError("ids must be a list of integers")
    if not wanted:
        raise ArchiveQueryError("ids must not be empty")
    if len(wanted) > MAX_DELETE_IDS:
        raise ArchiveQueryError(f"At most {MAX_DELETE_IDS} ids per call")

    if kind == DELETED:
        with including_deleted_notes(db):
            return _delete_rows(db, kind, wanted)
    return _delete_rows(db, kind, wanted)


def _delete_rows(db: Session, kind: str, wanted: List[int]) -> Dict[str, Any]:
    from app.services import permanent_delete

    model = ActionItem if kind == "activities" else Note
    rows = {r.id: r for r in db.query(model).filter(model.id.in_(wanted)).all()}
    results: List[Dict[str, Any]] = []
    deleted_notes: List[int] = []
    try:
        for i in wanted:
            row = rows.get(i)
            if row is None:
                results.append({"id": i, "status": "failed", "reason": "not found"})
                continue
            if kind == DELETED and row.deleted_at is None:
                results.append({"id": i, "status": "failed", "reason": "not in Recently deleted"})
                continue
            if kind != DELETED and not row.is_archived:
                results.append({"id": i, "status": "failed", "reason": "not archived; archive it first"})
                continue
            if kind != "activities":
                reason = permanent_delete.note_delete_blocker(db, i)
                if reason:
                    results.append({"id": i, "status": "failed", "reason": reason})
                    continue
                permanent_delete.delete_note_row(db, row)
                deleted_notes.append(i)
            else:
                permanent_delete.delete_action_item_row(db, row)
            results.append({"id": i, "status": "ok"})
        db.commit()
    except Exception:
        db.rollback()
        raise
    if deleted_notes:
        from app.services.embedding_queue import forget_notes

        forget_notes(deleted_notes)  # after the commit; never raises
    ok = sum(1 for r in results if r["status"] == "ok")
    return {"kind": kind, "total": len(results), "ok": ok, "failed": len(results) - ok, "results": results}
