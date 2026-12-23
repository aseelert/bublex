"""
Import a folder of Markdown files as notes of one account
=========================================================

``read_uploads`` turns the uploaded files (a picked folder, single files, or a .zip) into ``Source`` entries.
``run_import`` plans the notes, says what it would do (``dry_run``) or does it in one transaction: all notes or none.

* Title: the frontmatter ``title``, else the file name (without the id Notion appends). Tags: the frontmatter ``tags``.
  Created: the frontmatter ``created`` or ``date``, else the date of the file. The rest of the text stays as it is.
* A picture the text refers to and that came along (``![](a.png)``, ``![[a.png]]``) is stored with the note.
* Already there = a note of the account with the same title and the same text or the same created date. So the same
  import can run again, also after the imported notes were edited in Bublex.
* The free note limit is asked first (app/sponsor.py); an import that does not fit writes nothing.
"""
import re
import uuid
import zipfile
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from pathlib import PurePosixPath
from typing import Any, Dict, Iterable, List, Optional, Tuple
from urllib.parse import unquote

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import sponsor
from app.models.account import Account
from app.models.note import Note, NoteTag
from app.models.note_image import NoteImage
from app.services import entity_history
from app.services.embedding_queue import requeue_notes
from app.services.file_safety import detect_raster_mime

MAX_FILES = 5000
MAX_NOTE_BYTES = 2 * 1024 * 1024
MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_TOTAL_BYTES = 200 * 1024 * 1024
NOTE_TYPES = (".md", ".markdown")
IMAGE_TYPES = (".png", ".jpg", ".jpeg", ".gif", ".webp")

_FRONTMATTER = re.compile(r"\A---[ \t]*\n(.*?)\n---[ \t]*(?:\n|\Z)", re.S)
_NOTION_ID = re.compile(r"\s+[0-9a-f]{32}$")
_IMAGE = re.compile(r"!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|!\[([^\]]*)\]\(<?([^)>\n]+?)>?(?:\s+\"[^\"]*\")?\)")


class ImportRefused(ValueError):
    """The upload cannot be read. The message is written for the user."""


@dataclass
class Source:
    """One uploaded file: its path inside the folder, its date and its content."""

    path: str
    modified: Optional[datetime]
    data: bytes


@dataclass
class _Plan:
    path: str
    title: str
    content: str
    tags: List[str]
    created: Optional[datetime]
    images: List[NoteImage] = field(default_factory=list)


# ------------------------------------------------------------------------------ reading

def _wanted(path: str) -> bool:
    parts = PurePosixPath(path).parts
    return path.lower().endswith(NOTE_TYPES + IMAGE_TYPES) and not any(p.startswith(".") or p == "__MACOSX" for p in parts)


def _limit(path: str) -> int:
    return MAX_NOTE_BYTES if path.lower().endswith(NOTE_TYPES) else MAX_IMAGE_BYTES


class _Collector:
    def __init__(self) -> None:
        self.sources: List[Source] = []
        self.skipped: List[Dict[str, str]] = []
        self.total = 0

    def add(self, path: str, modified: Optional[datetime], stream: Any) -> None:
        path = path.replace("\\", "/").lstrip("/")
        if not _wanted(path):
            return
        if len(self.sources) >= MAX_FILES:
            raise ImportRefused(f"More than {MAX_FILES} files. Import the folder in parts.")
        limit = _limit(path)
        data = stream.read(limit + 1)  # never trusts a size written in the file
        if len(data) > limit:
            self.skipped.append({"path": path, "reason": f"larger than {limit // (1024 * 1024)} MB"})
            return
        self.total += len(data)
        if self.total > MAX_TOTAL_BYTES:
            raise ImportRefused(f"The files are larger than {MAX_TOTAL_BYTES // (1024 * 1024)} MB together. Import the folder in parts.")
        self.sources.append(Source(path, modified, data))


def read_uploads(files: Iterable[Tuple[str, Optional[float], Any]]) -> Tuple[List[Source], List[Dict[str, str]]]:
    """``files``: (path, last change in seconds since 1970 or None, binary stream). A .zip is opened.
    Returns the files to import and those left out with the reason. Other file types are ignored."""
    out = _Collector()
    for path, modified, stream in files:
        if path.lower().endswith(".zip"):
            _read_zip(stream, out)
        else:
            out.add(path, _utc(modified), stream)
    return out.sources, out.skipped


def _read_zip(stream: Any, out: _Collector) -> None:
    try:
        with zipfile.ZipFile(stream) as archive:
            for info in archive.infolist():
                if info.is_dir() or not _wanted(info.filename):
                    continue
                with archive.open(info) as member:
                    out.add(info.filename, _zip_date(info), member)
    except (zipfile.BadZipFile, RuntimeError, NotImplementedError, EOFError) as exc:  # RuntimeError: password
        raise ImportRefused("This .zip cannot be read. It may be damaged or protected with a password.") from exc


def _utc(seconds: Optional[float]) -> Optional[datetime]:
    try:
        return datetime.fromtimestamp(int(seconds), timezone.utc).replace(tzinfo=None) if seconds else None
    except (OverflowError, OSError, ValueError):
        return None


def _zip_date(info: zipfile.ZipInfo) -> Optional[datetime]:
    try:
        return datetime(*info.date_time) if info.date_time[0] > 1980 else None  # 1980 = the .zip has no date
    except ValueError:
        return None


# ------------------------------------------------------------------------------ one file

def _frontmatter(block: str) -> Dict[str, Any]:
    """The simple keys of a frontmatter block: ``key: value``, ``key: [a, b]`` and lists with ``-`` lines."""
    values: Dict[str, Any] = {}
    key = None
    for line in block.split("\n"):
        item = re.match(r"\s*-\s+(.+)$", line)
        if item and key and isinstance(values.get(key), list):
            values[key].append(_plain(item.group(1)))
            continue
        pair = re.match(r"([A-Za-z][\w -]*):\s*(.*)$", line)
        if not pair:
            continue
        key, value = pair.group(1).strip().lower(), pair.group(2).strip()
        if value.startswith("[") and value.endswith("]"):
            values[key] = [_plain(v) for v in value[1:-1].split(",") if v.strip()]
        else:
            values[key] = _plain(value) if value else []
    return values


def _plain(value: str) -> str:
    value = value.strip()
    return value[1:-1] if len(value) > 1 and value[0] == value[-1] and value[0] in "\"'" else value


def _date(value: Any) -> Optional[datetime]:
    if not isinstance(value, str):
        return None
    german = re.match(r"(\d{1,2})\.(\d{1,2})\.(\d{4})$", value)
    try:
        if german:
            return datetime(int(german.group(3)), int(german.group(2)), int(german.group(1)))
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return (parsed.astimezone(timezone.utc).replace(tzinfo=None) if parsed.tzinfo else parsed).replace(microsecond=0)


def _tags(value: Any) -> List[str]:
    parts = value if isinstance(value, list) else re.split(r"[,\s]+", value) if isinstance(value, str) else []
    return list(dict.fromkeys(t for t in (p.strip().lstrip("#")[:100] for p in parts) if t))


def _parse(source: Source) -> _Plan:
    try:
        body = source.data.decode("utf-8-sig")
    except UnicodeDecodeError:
        body = source.data.decode("cp1252", errors="replace")
    body = body.replace("\r\n", "\n").replace("\x00", "")
    match = _FRONTMATTER.match(body)
    meta = _frontmatter(match.group(1)) if match else {}
    if match:
        body = body[match.end():]
    title = meta.get("title") if isinstance(meta.get("title"), str) else ""
    title = (title or _NOTION_ID.sub("", PurePosixPath(source.path).stem)).strip()[:500] or "Untitled"
    body = body.strip("\n")
    first, _, rest = body.partition("\n")
    if first.strip() == f"# {title}":  # the title is shown above the text already
        body = rest.strip("\n")
    return _Plan(source.path, title, body, _tags(meta.get("tags", meta.get("tag"))),
                 _date(meta.get("created")) or _date(meta.get("date")) or source.modified)


# ------------------------------------------------------------------------------ pictures

class _Pictures:
    """The uploaded pictures, found by the path a note uses or, as Obsidian does, by the file name alone."""

    def __init__(self, sources: Iterable[Source]):
        self.by_path = {s.path.lower(): s for s in sources}
        self.by_name: Dict[str, Source] = {}
        for source in self.by_path.values():
            self.by_name.setdefault(PurePosixPath(source.path).name.lower(), source)
        self.missing: set = set()

    def find(self, note_path: str, target: str) -> Optional[Source]:
        target = unquote(target.strip()).lower()
        parts: List[str] = []
        for part in (PurePosixPath(note_path.lower()).parent / target).parts:
            if part == "..":
                parts = parts[:-1]
            else:
                parts.append(part)
        return self.by_path.get("/".join(parts)) or self.by_path.get(target) or self.by_name.get(PurePosixPath(target).name)

    def attach(self, plan: _Plan) -> None:
        """Replace every reference to an uploaded picture by the stored picture (``plan.images``)."""
        stored: Dict[str, NoteImage] = {}

        def swap(match: "re.Match[str]") -> str:
            target = match.group(1) or match.group(3)
            if re.match(r"[a-z][a-z0-9+.-]*:|/api/", target, re.I) or not target.lower().split("#")[0].endswith(IMAGE_TYPES):
                return match.group(0)
            source = self.find(plan.path, target)
            mime = detect_raster_mime(source.data) if source else None
            if not mime:
                self.missing.add((plan.path, target))
                return match.group(0)
            image = stored.get(source.path)
            if image is None:
                name = PurePosixPath(source.path).name
                image = stored[source.path] = NoteImage(
                    id=str(uuid.uuid4()), filename=f"{uuid.uuid4().hex}{PurePosixPath(name).suffix.lower()}", original_filename=name,
                    mime_type=mime, data=source.data, size_bytes=len(source.data), kind="image", vectorize=False,
                    created_at=datetime.now(timezone.utc))
            alt = (match.group(2) or PurePosixPath(source.path).stem).replace("]", "")
            return f"![{alt}](/api/images/{image.id})"

        plan.content = _IMAGE.sub(swap, plan.content)
        plan.images = list(stored.values())


# ------------------------------------------------------------------------------ import

def _natural(path: str) -> List[Any]:
    """Sort key: folder by folder, "Meeting 2" before "Meeting 10"."""
    return [(int(part), "") if part.isdigit() else (0, part) for part in re.split(r"(\d+)", path.lower())]


def _key_text(content: Optional[str]) -> str:
    """The text without picture references: they differ between a file and its imported note."""
    return re.sub(r"\s+", " ", _IMAGE.sub("", content or "")).strip()


def _key_date(value: Any) -> Optional[str]:
    if isinstance(value, datetime):
        return value.replace(tzinfo=None, microsecond=0).isoformat()
    return value.isoformat() if isinstance(value, date) else None


def run_import(db: Session, account_id: int, sources: List[Source], skipped: List[Dict[str, str]], dry_run: bool) -> Dict[str, Any]:
    """Preview (``dry_run``) or import. Raises ``sponsor.NoteLimitReached`` before writing when the notes do not fit."""
    account = db.query(Account).filter(Account.id == account_id).first()
    if account is None:
        raise LookupError("Account not found")
    pictures = _Pictures(s for s in sources if s.path.lower().endswith(IMAGE_TYPES))
    notes = sorted((s for s in sources if s.path.lower().endswith(NOTE_TYPES)), key=lambda s: _natural(s.path))
    plans = [_parse(s) for s in notes]

    there = set()
    for title, content, created in db.query(Note.title, Note.content, Note.created_at).filter(Note.account_id == account_id):
        there.update(((title, "text", _key_text(content)), (title, "date", _key_date(created))))
    new: List[_Plan] = []
    rows: List[Dict[str, Any]] = []
    for plan in plans:
        same_text = (plan.title, "text", _key_text(plan.content))
        known = same_text in there or (plan.created is not None and (plan.title, "date", _key_date(plan.created)) in there)
        if not known:
            there.add(same_text)  # two files with the same title and text become one note
            pictures.attach(plan)
            new.append(plan)
        rows.append({"path": plan.path, "title": plan.title, "status": "exists" if known else "new"})

    room = sponsor.status(db)["remaining"]  # None = unlimited
    result = {
        "account_id": account.id, "account_name": account.name, "dry_run": dry_run,
        "files": len(plans), "new": len(new), "existing": len(plans) - len(new), "images": sum(len(p.images) for p in new),
        "room": room, "fits": room is None or len(new) <= room,
        "notes": rows, "skipped": skipped,
        "missing_images": [{"path": path, "image": target} for path, target in sorted(pictures.missing)],
        "created_ids": [],
    }
    if dry_run or not new:
        return result

    sponsor.room_for(db, len(new))
    with entity_history.event_source("import"):
        try:
            result["created_ids"] = _write(db, account_id, new)
            db.commit()
        except Exception:
            db.rollback()
            raise
    requeue_notes(db, result["created_ids"])
    return result


def _write(db: Session, account_id: int, plans: List[_Plan]) -> List[int]:
    """Newest note on top, like notes written one after the other; existing notes move below them."""
    plans = sorted(plans, key=lambda p: p.created or datetime.max, reverse=True)
    db.execute(text("UPDATE notes SET position = position + :n WHERE account_id = :a"), {"n": len(plans), "a": account_id})
    notes = []
    for position, plan in enumerate(plans):
        note = Note(account_id=account_id, title=plan.title, content=plan.content, meeting_type="internal", position=position)
        if plan.created:
            note.created_at = note.updated_at = plan.created
        note.tags = [NoteTag(tag_name=t) for t in plan.tags]
        db.add(note)
        notes.append(note)
    db.flush()
    for note, plan in zip(notes, plans):
        for image in plan.images:
            image.note_id = note.id
            db.add(image)
    return [n.id for n in notes]
