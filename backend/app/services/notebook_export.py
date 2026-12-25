"""
Notes to NotebookLM (#280)
==========================

One note or the notes of an account as Markdown sources of a notebook, or the same text as a file to upload by hand.

* **Sensitive and archived notes never go.** Only title, account name, date, kind and text of a note are sent; pictures
  and files are named, addresses inside Bublex are taken out.
* **Shown first.** ``plan`` returns the exact text and a ``confirm`` code made from it. ``send`` builds the text again and
  stops when the code does not fit any more, so nothing leaves that was not shown.
* **Not twice.** The hash of every sent note is kept per notebook. An unchanged note is left out next time; a changed one is
  sent as a new source, because the service offers no way to replace or delete a source.

Settings and hashes: ``connection-notebook.json``. No database change.
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional
from urllib.parse import quote

from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.note import Note
from app.services.connections import google, store
from app.services.connections.http import ConnectionProblem

FLAG = "notebook_export"
API = "https://notebook.googleapis.com/v1"
HOST = "notebook.googleapis.com"
MAX_SOURCE_BYTES = 900_000  # the service takes 1,000,000 bytes and 500,000 words
MAX_SOURCES = 20  # per send; the service takes 20 per minute
settings = store.Store("notebook")

KINDS = {"internal": "Internal", "customer": "Customer meeting", "onsite": "On-site meeting", "email": "E-mail", "partner": "Partner"}


@dataclass
class Piece:
    note_id: int
    title: str
    text: str
    digest: str
    sent: bool = False


@dataclass
class Source:
    title: str
    text: str
    notes: Dict[str, str] = field(default_factory=dict)  # note id -> hash, for the notes that end in this source


@dataclass
class Plan:
    name: str
    pieces: List[Piece]
    sensitive: int
    archived: int
    sources: List[Source]
    confirm: str


# --------------------------------------------------------------------------- the text


_PICTURE = re.compile(r"!\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)")
_LOCAL_LINK = re.compile(r"\[([^\]\n]*)\]\((?:/|https?://(?:localhost|127\.0\.0\.1)|data:)[^)\n]*\)")


def _text(note: Note, account: str) -> str:
    day = note.due_date or note.created_at
    body = _PICTURE.sub(lambda m: f"[Picture: {m.group(1).strip() or 'without a name'}]", note.content or "")
    body = _LOCAL_LINK.sub(r"\1", body)
    body = re.sub(r"data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+", "", body)
    body = re.sub(r"(?m)^(#{1,5})(?=\s)", r"#\1", body)
    facts = " · ".join(filter(None, [account, day.strftime("%d.%m.%Y") if day else "", KINDS.get(note.meeting_type or "", "")]))
    return f"## {' '.join((note.title or 'Without a title').split())}\n\n{facts}\n\n{body.strip()}\n"


def _split(text: str, limit: int) -> List[str]:
    """Parts of at most ``limit`` bytes, cut at line ends where possible."""
    parts, current, size = [], [], 0
    for line in text.splitlines(keepends=True):
        step = len(line) if len(line.encode("utf-8")) <= limit else limit // 4  # a character has at most four bytes
        for chunk in (line[i:i + step] for i in range(0, len(line), step)):
            width = len(chunk.encode("utf-8"))
            if current and size + width > limit:
                parts.append("".join(current))
                current, size = [], 0
            current.append(chunk)
            size += width
    return [*parts, "".join(current)] if current else parts


def _bundle(name: str, pieces: List[Piece], title: str) -> List[Source]:
    head = len(title.encode("utf-8"))
    groups: List[Source] = []
    size = MAX_SOURCE_BYTES + 1
    for piece in pieces:
        parts = _split(piece.text, MAX_SOURCE_BYTES - head - 2)
        for i, part in enumerate(parts):
            width = len(part.encode("utf-8")) + 1
            if size + width > MAX_SOURCE_BYTES:
                groups.append(Source("", title))
                size = head
            groups[-1].text += part + "\n"
            size += width
            if i == len(parts) - 1:
                groups[-1].notes[str(piece.note_id)] = piece.digest
    day = datetime.now().strftime("%d.%m.%Y")
    for i, source in enumerate(groups, 1):
        source.title = f"{name[:400]} ({day}{f', part {i} of {len(groups)}' if len(groups) > 1 else ''})"
    return groups


def plan(db: Session, *, account_id: Optional[int] = None, note_id: Optional[int] = None, exclude: Iterable[int] = (),
         notebook: Optional[str] = None, again: bool = False) -> Plan:
    """What would be sent to ``notebook`` (None: everything, as for a file)."""
    if (account_id is None) == (note_id is None):
        raise ConnectionProblem("Name one note or one account.")
    query = db.query(Note)
    if note_id is not None:
        note = query.filter(Note.id == note_id).first()
        if note is None:
            raise ConnectionProblem(f"Note {note_id} was not found.", "missing")
        if note.is_sensitive:
            raise ConnectionProblem("This note is marked as sensitive. Sensitive notes are never sent.")
        if note.is_archived:
            raise ConnectionProblem("This note is archived. Restore it first to send it.")
        notes, name, account_id = [note], " ".join((note.title or "Note").split()), note.account_id
        account = db.get(Account, account_id)
    else:
        account = db.get(Account, account_id)
        if account is None:
            raise ConnectionProblem(f"Account {account_id} was not found.", "missing")
        notes, name = query.filter(Note.account_id == account_id).order_by(Note.due_date, Note.id).all(), account.name
    sensitive = sum(bool(n.is_sensitive) for n in notes)
    archived = sum(bool(n.is_archived) and not n.is_sensitive for n in notes)
    out = set(exclude)
    known = (settings.load().get("sent") or {}).get(notebook or "", {})
    pieces = []
    for n in notes:
        if n.is_sensitive or n.is_archived:
            continue
        text = _text(n, account.name if account else "")
        digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]
        pieces.append(Piece(n.id, " ".join((n.title or "Without a title").split()), text, digest, sent=known.get(str(n.id)) == digest))
    chosen = [p for p in pieces if p.note_id not in out and (again or not p.sent)]
    sources = _bundle(name, chosen, f"# {name}\n\n" if note_id is None else "")  # a single note brings its own heading
    confirm = hashlib.sha256("\0".join([notebook or "", *(s.text for s in sources)]).encode("utf-8")).hexdigest()[:16]
    return Plan(name, pieces, sensitive, archived, sources, confirm)


def as_file(db: Session, **what: Any) -> str:
    made = plan(db, **what)
    chosen = [p.text for p in made.pieces if p.note_id not in set(what.get("exclude") or ())]
    if not chosen:
        raise ConnectionProblem("There is no note to save.")
    return (f"# {made.name}\n\n" if what.get("note_id") is None else "") + "\n".join(chosen)


# --------------------------------------------------------------------------- the service


def _call(method: str, path: str, **kw: Any) -> Dict[str, Any]:
    try:
        return google.request(method, API + path, hosts=[HOST], **kw) or {}
    except ConnectionProblem as problem:
        if problem.kind == "forbidden":
            if problem.code == "SERVICE_DISABLED":
                raise ConnectionProblem("The Gemini Notebook API is not switched on in your Google project. Enable it in the Google Cloud console under APIs & Services, wait a few minutes and try again.", "forbidden") from None
            raise ConnectionProblem("Google does not allow this. The Gemini Notebook API takes only personal Google accounts, no Workspace accounts.", "forbidden") from None
        if problem.kind == "missing":
            raise ConnectionProblem("Google does not find the notebook. Open notebooklm.google.com once with this account, then try again.", "missing") from None
        raise


def notebooks() -> List[Dict[str, str]]:
    rows: List[Dict[str, str]] = []
    token = ""
    for _ in range(5):
        page = _call("GET", "/notebooks", params={"pageSize": 100, "filter": "notebook.is_owner = true", **({"pageToken": token} if token else {})})
        rows += [_notebook(n) for n in page.get("notebooks") or [] if n.get("name")]
        token = page.get("nextPageToken") or ""
        if not token:
            break
    return rows


def create_notebook(name: str) -> Dict[str, str]:
    return _notebook(_call("POST", "/notebooks", json={"display_name": name.strip()[:200]}))


def _notebook(row: Dict[str, Any]) -> Dict[str, str]:
    return {"id": str(row.get("name") or ""), "name": str(row.get("displayName") or row.get("display_name") or "Without a name")}


def send(db: Session, *, notebook: str, confirm: str, **what: Any) -> Dict[str, Any]:
    if not re.fullmatch(r"notebooks/[A-Za-z0-9_-]+", notebook or ""):
        raise ConnectionProblem("Choose a notebook.")
    made = plan(db, notebook=notebook, **what)
    if not made.sources:
        raise ConnectionProblem("There is nothing new to send to this notebook.")
    if confirm != made.confirm:
        raise ConnectionProblem("The notes have changed since the preview. Look at the preview again.", "changed")
    if len(made.sources) > MAX_SOURCES:
        raise ConnectionProblem(f"This is more than {MAX_SOURCES} sources. Take notes out, or save a file.")
    sent: List[str] = []
    for source in made.sources:
        try:
            _call("POST", f"/{quote(notebook, safe='/')}/sources", json={"display_name": source.title, "mime_type": "text/markdown", "text_content": {"content": source.text}})
        except ConnectionProblem as problem:
            done = f" {len(sent)} of {len(made.sources)} sources were sent before." if sent else ""
            unsure = " Look into the notebook before you send again, it may have arrived." if problem.kind == "offline" else ""
            raise ConnectionProblem(f"{problem}{done}{unsure}", problem.kind) from None
        settings.update(lambda d, s=source: d.setdefault("sent", {}).setdefault(notebook, {}).update(s.notes))
        sent.append(source.title)
    settings.update(lambda d: d.update(last={"notebook": notebook, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}))
    return {"sent": sent, "notes": sum(len(s.notes) for s in made.sources)}
