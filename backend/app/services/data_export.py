"""Export notes or accounts as CSV, JSON or Markdown (G8). No schema change.

Used by ``GET /api/export/{kind}`` and the MCP tool ``bublex_export_data``.

- ``notes``: id, account, title, date, type, tags, people, customer contacts, archived flag, content.
- ``accounts``: id, name, region, city, address, personal/archived flags, team, customer contacts, counts.
- Sensitive notes are placeholders only: id, account and date stay (so row counts match), the title becomes
  ``[sensitive note]`` and content, tags and people are left out. This cannot be switched off.
- Personal (private) accounts and archived accounts are left out unless asked for (``include_private``,
  ``include_archived``); an explicitly given ``account_id`` always works.
- CSV cells that start with ``= + - @`` are prefixed with ``'`` so a spreadsheet never runs them as a formula.
"""
from __future__ import annotations

import csv
import io
import json
from datetime import date, datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.models.account import Account
from app.models.action_item import ActionItem
from app.models.note import Note
from app.models.opportunity import Opportunity
from app.services.archive_filter import apply_archive_flags, exclude_archived_accounts, exclude_personal_accounts

KINDS = ("notes", "accounts")
FORMATS = ("csv", "json", "md")
SENSITIVE_TITLE = "[sensitive note]"
MAX_ROWS = 20000
MEDIA = {"csv": "text/csv", "json": "application/json", "md": "text/markdown"}


class ExportError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _day(note: Note) -> str:
    created = note.created_at.date() if isinstance(note.created_at, datetime) else note.created_at
    value = note.due_date or created
    return value.isoformat() if isinstance(value, date) else ""


def note_rows(db: Session, account_id: Optional[int] = None, include_archived: bool = False,
              include_private: bool = False) -> List[Dict[str, Any]]:
    query = db.query(Note).options(joinedload(Note.account), joinedload(Note.tags), joinedload(Note.assignments),
                                   joinedload(Note.assigned_customers))
    if account_id is not None:
        if not db.query(Account.id).filter(Account.id == account_id).first():
            raise ExportError(404, f"Account {account_id} not found")
        query = query.filter(Note.account_id == account_id)
    else:
        query = exclude_personal_accounts(exclude_archived_accounts(query, Note.account_id, include_archived), Note.account_id, include_private)
    if not include_archived:
        query = query.filter(Note.is_archived.is_(False))
    notes = query.order_by(Note.account_id, Note.due_date.desc(), Note.id.desc()).limit(MAX_ROWS + 1).all()
    if len(notes) > MAX_ROWS:
        raise ExportError(422, f"More than {MAX_ROWS} notes: export one account at a time")
    rows = []
    for n in notes:
        row = {"id": n.id, "account_id": n.account_id, "account": n.account.name if n.account else "", "date": _day(n),
               "type": n.meeting_type, "archived": bool(n.is_archived), "sensitive": bool(n.is_sensitive)}
        if n.is_sensitive:
            row.update({"title": SENSITIVE_TITLE, "tags": [], "people": [], "customers": [], "content": None})
        else:
            row.update({
                "title": n.title, "tags": sorted(t.tag_name for t in n.tags),
                "people": sorted(a.person.name for a in n.assignments if a.person),
                "customers": sorted(c.name for c in n.assigned_customers), "content": n.content or "",
            })
        rows.append(row)
    return rows


def account_rows(db: Session, include_archived: bool = False, include_private: bool = False) -> List[Dict[str, Any]]:
    query = db.query(Account).options(joinedload(Account.assigned_persons), joinedload(Account.assigned_customers))
    query = apply_archive_flags(query, Account, include_archived)
    if not include_private:
        query = query.filter(Account.is_personal.is_(False))
    accounts = query.order_by(Account.name).all()
    ids = [a.id for a in accounts]

    def counts(model, *extra):
        q = db.query(model.account_id, func.count()).filter(model.account_id.in_(ids), *extra).group_by(model.account_id)
        return dict(q.all()) if ids else {}

    notes = counts(Note, Note.is_archived.is_(False))
    activities = counts(ActionItem, ActionItem.is_archived.is_(False))
    opps = counts(Opportunity, Opportunity.archived.is_(False))
    return [{
        "id": a.id, "name": a.name, "region": a.regional_zuordnung or "", "city": a.location_city or "",
        "address": a.location_address or "", "personal": bool(a.is_personal), "archived": a.archived_at is not None,
        "team": sorted(p.name for p in a.assigned_persons if p.archived_at is None),
        "customers": sorted(c.name for c in a.assigned_customers if c.archived_at is None),
        "notes": notes.get(a.id, 0), "activities": activities.get(a.id, 0), "opportunities": opps.get(a.id, 0),
    } for a in accounts]


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, (list, tuple)):
        value = "; ".join(str(v) for v in value)
    text = str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def to_csv(rows: List[Dict[str, Any]], columns: List[str]) -> str:
    out = io.StringIO(newline="")
    writer = csv.writer(out)
    writer.writerow(columns)
    for row in rows:
        writer.writerow([_cell(row.get(c)) for c in columns])
    return out.getvalue()


def _md_note(row: Dict[str, Any]) -> str:
    lines = [f"## {row['title']}", "", f"{row['account']} | {row['date']} | {row['type']}"]
    if row["tags"]:
        lines.append("Tags: " + ", ".join(row["tags"]))
    if row["people"] or row["customers"]:
        lines.append("People: " + ", ".join(row["people"] + row["customers"]))
    if row["sensitive"]:
        lines += ["", "_Sensitive note: content is not exported._"]
    elif row["content"]:
        body = "\n".join(f"#{line}" if line.startswith("#") else line for line in row["content"].splitlines())
        lines += ["", body]
    return "\n".join(lines)


def to_markdown(kind: str, rows: List[Dict[str, Any]]) -> str:
    if kind == "notes":
        return "# Notes\n\n" + "\n\n---\n\n".join(_md_note(r) for r in rows) + ("\n" if rows else "")
    head = "| Account | Region | City | Team | Customers | Notes | Activities | Opportunities |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n"
    esc = lambda s: str(s).replace("|", "\\|").replace("\n", " ")  # noqa: E731
    body = "\n".join(
        f"| {esc(r['name'])} | {esc(r['region'])} | {esc(r['city'])} | {esc(', '.join(r['team']))} | {esc(', '.join(r['customers']))} "
        f"| {r['notes']} | {r['activities']} | {r['opportunities']} |" for r in rows)
    return "# Accounts\n\n" + head + body + "\n"


NOTE_COLUMNS = ["id", "account_id", "account", "title", "date", "type", "tags", "people", "customers", "archived", "sensitive", "content"]
ACCOUNT_COLUMNS = ["id", "name", "region", "city", "address", "personal", "archived", "team", "customers", "notes", "activities", "opportunities"]


def export_data(db: Session, kind: str, fmt: str, account_id: Optional[int] = None, include_archived: bool = False,
                include_private: bool = False) -> Dict[str, Any]:
    """``{kind, format, filename, media_type, count, content}``."""
    if kind not in KINDS:
        raise ExportError(422, f"kind must be one of {list(KINDS)}")
    if fmt not in FORMATS:
        raise ExportError(422, f"format must be one of {list(FORMATS)}")
    if kind == "notes":
        rows = note_rows(db, account_id, include_archived, include_private)
        columns = NOTE_COLUMNS
    else:
        rows = account_rows(db, include_archived, include_private)
        if account_id is not None:
            rows = [r for r in rows if r["id"] == account_id]
        columns = ACCOUNT_COLUMNS
    if fmt == "csv":
        content = to_csv(rows, columns)
    elif fmt == "json":
        content = json.dumps({"kind": kind, "exported_at": datetime.now().isoformat(timespec="seconds"), "count": len(rows), "items": rows},
                             ensure_ascii=False, indent=2)
    else:
        content = to_markdown(kind, rows)
    return {"kind": kind, "format": fmt, "filename": f"bublex-{kind}-{date.today().isoformat()}.{fmt}",
            "media_type": MEDIA[fmt], "count": len(rows), "content": content}
