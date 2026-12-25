"""
Import a folder of Markdown files as notes of one account
=========================================================

``read_uploads`` turns the uploaded files (a picked folder, single files, or a .zip) into ``Source`` entries.
``run_import`` plans the notes, says what it would do (``dry_run``) or does it in one transaction: all notes or none.

* Title: the frontmatter ``title``, else the file name (without the id Notion appends). Tags: the frontmatter ``tags``.
  Created: the frontmatter ``created`` or ``date``, else the date of the file. Other properties become lines at the top of the
  text; the rest of the text stays as it is.
* A picture the text refers to and that came along (``![](a.png)``, ``![[a.png]]``) is stored with the note.
* Already there = a note of the account with the same title and the same text or the same created date. So the same
  import can run again, also after the imported notes were edited in Bublex.
* The free note limit is asked first (app/sponsor.py); an import that does not fit writes nothing.
"""
import hashlib
import lzma
import re
import textwrap
import unicodedata
import uuid
import zipfile
import zlib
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

_FRONTMATTER = re.compile(r"\A---[ \t]*\n(?:(.*?)\n)??---[ \t]*(?:\n|\Z)", re.S)
_PROPERTY = re.compile(r"([^\s:#-][^:]*):(?:\s+(.*))?$")
_BLOCK_TEXT = re.compile(r"[|>][+-]?$")
_KNOWN = ("title", "tags", "tag", "created", "date")
_NOTION_ID = re.compile(r"\s+[0-9a-f]{32}$")
# Groups: 1 wiki target, 2 alt text, 3 target in <>, 4 plain target. Lengths are bounded: the cost stays linear.
_IMAGE = re.compile(r"!\[\[([^\[\]|\n]{1,500})(?:\|[^\]\n]{0,200})?\]\]"
                    r"|!\[([^\]\n]{0,500})\]\((?:<([^>\n]{1,500})>|((?:[^()\n]|\([^()\n]{0,200}\)){1,500}?))(?:[ \t]+\"[^\"\n]{0,500}\")?\)")
_FENCE = re.compile(r"(?:[ \t]|[-*+][ \t]|\d{1,9}[.)][ \t])*(`{3,}(?=[^`]*$)|~{3,})")
_INLINE_CODE = re.compile(r"(?<!`)(`{1,3})(?!`)[^\n]{1,300}?(?<!`)\1(?!`)")
_STORED_IMAGE = re.compile(r"/api/images/([0-9a-fA-F-]{36})")
_ADDRESS = re.compile(r"[a-z][a-z0-9+.-]*:|/api/", re.I)


class ImportRefused(ValueError):
    """The upload cannot be read. The message is written for the user."""


@dataclass
class Source:
    """One uploaded file: its path inside the folder, its date and its content."""

    path: str
    modified: Optional[datetime]
    data: bytes
    archive: str = ""  # the .zip it came from, as a folder ("A.zip/"), when several files were uploaded


@dataclass
class _Plan:
    path: str
    title: str
    content: str
    tags: List[str]
    created: Optional[datetime]
    images: List[NoteImage] = field(default_factory=list)
    missing: List[str] = field(default_factory=list)
    archive: str = ""


# ------------------------------------------------------------------------------ reading

def _nfc(value: str) -> str:
    """macOS writes "ü" in file names as two characters; texts mostly hold one."""
    return unicodedata.normalize("NFC", value)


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
        self.seen = 0

    def add(self, path: str, modified: Optional[datetime], stream: Any, archive: str = "") -> None:
        path = _nfc(path.replace("\\", "/").lstrip("/"))
        if not _wanted(path):
            return
        self.seen += 1
        if self.seen > MAX_FILES:
            raise ImportRefused(f"More than {MAX_FILES} files. Import the folder in parts.")
        limit = _limit(path)
        data = stream.read(limit + 1)  # never trusts a size written in the file
        self.total += len(data)
        if self.total > MAX_TOTAL_BYTES:
            raise ImportRefused(f"The files are larger than {MAX_TOTAL_BYTES // (1024 * 1024)} MB together. Import the folder in parts.")
        if len(data) > limit:
            self.skipped.append({"path": path, "reason": f"larger than {limit // (1024 * 1024)} MB"})
            return
        self.sources.append(Source(path, modified, data, archive))


def read_uploads(files: Iterable[Tuple[str, Optional[float], Any]]) -> Tuple[List[Source], List[Dict[str, str]]]:
    """``files``: (path, last change in seconds since 1970 or None, binary stream). A .zip is opened.
    Returns the files to import and those left out with the reason. Other file types are ignored."""
    out = _Collector()
    broken = False
    files = list(files)
    names: List[str] = []
    for path, modified, stream in files:
        if not path.lower().endswith(".zip"):
            out.add(path, _utc(modified), stream)
            continue
        before = len(out.sources), len(out.skipped)
        try:
            # Several uploads: the .zip is a folder of its own, so "images/image1.png" of two of them stays apart
            names.append(path)
            again = names.count(path)
            _read_zip(path, stream, out, "" if len(files) == 1 else f"{path} ({again})/" if again > 1 else f"{path}/")
        except (zipfile.BadZipFile, zlib.error, lzma.LZMAError, OSError, UnicodeDecodeError, RuntimeError, NotImplementedError,
                EOFError):  # RuntimeError: password
            broken = True
            del out.sources[before[0]:], out.skipped[before[1]:]  # nothing from half an archive
            out.skipped.append({"path": path, "reason": "cannot be read, it may be damaged or protected with a password"})
    if broken and not out.sources:
        raise ImportRefused("This .zip cannot be read. It may be damaged or protected with a password.")
    return out.sources, out.skipped


def _read_zip(path: str, stream: Any, out: _Collector, folder: str) -> None:
    with zipfile.ZipFile(stream) as archive:
        for info in archive.infolist():
            name = _zip_name(info)
            if name.lower().endswith(".zip"):
                out.skipped.append({"path": f"{path}/{name}", "reason": "a .zip inside a .zip, unpack it first"})
            elif not info.is_dir() and _wanted(name):
                with archive.open(info) as member:
                    out.add(folder + name.replace("\\", "/").lstrip("/"), _zip_date(info), member, _nfc(folder))


def _zip_name(info: zipfile.ZipInfo) -> str:
    """The Mac writes UTF-8 names without the flag that says so; Python then reads them as cp437 ("M├╝ller")."""
    if info.flag_bits & 0x800:
        return info.filename
    try:
        return info.filename.encode("cp437").decode("utf-8")
    except UnicodeError:
        return info.filename


def _utc(seconds: Optional[float]) -> Optional[datetime]:
    try:
        return datetime.fromtimestamp(int(seconds), timezone.utc).replace(tzinfo=None) if seconds else None
    except (OverflowError, OSError, ValueError):
        return None


def _zip_date(info: zipfile.ZipInfo) -> Optional[datetime]:
    try:
        if info.date_time[0] <= 1980:  # the .zip has no date
            return None
        return datetime(*info.date_time).astimezone(timezone.utc).replace(tzinfo=None)  # a .zip holds local time
    except (OverflowError, OSError, ValueError):
        return None


# ------------------------------------------------------------------------------ one file

@dataclass
class _Property:
    first: str  # what stands behind the colon
    lines: List[str] = field(default_factory=list)  # list items or indented lines below, as written

    @property
    def value(self) -> Any:
        if self.lines:
            items = [_plain(re.sub(r"^-\s+", "", line.strip())) for line in self.lines]
            return ([_plain(self.first)] if self.first and not _BLOCK_TEXT.match(self.first) else []) + items
        if self.first.startswith("[") and self.first.endswith("]"):
            return [_plain(v) for v in self.first[1:-1].split(",") if v.strip()]
        return _plain(self.first)

    def as_text(self, key: str) -> str:
        """The property as a list entry of the note, with the lines below it unchanged. A comment keeps its text."""
        if key.startswith("#"):
            return f"- {self.first}"
        first = "" if _BLOCK_TEXT.match(self.first) else _plain(self.first)
        below = textwrap.indent(textwrap.dedent("\n".join(self.lines)), "  ")
        return f"- {key}: {first}".rstrip() + (f"\n{below}" if below else "")


def _frontmatter(block: str) -> Optional[Dict[str, _Property]]:
    """The properties of a frontmatter block: ``key: value``, ``key: [a, b]``, lists and indented lines below a key.
    A comment line is kept under the key ``#<number>``.
    None when the block is text between two lines: something else stands there, or a key without a value and no
    property that Bublex knows."""
    found: Dict[str, _Property] = {}
    last = None
    comments = 0
    for line in block.split("\n"):
        if not line.strip():
            continue
        if line[0] in " \t" or re.match(r"-\s", line):
            if last is None:
                return None
            last.lines.append(line)
            continue
        if line[0] == "#":
            comments += 1
            found[f"#{comments}"] = _Property(line.lstrip("#").strip())
            continue
        pair = _PROPERTY.match(line)
        if not pair or pair.group(1).strip() in found:
            return None
        last = found[pair.group(1).strip()] = _Property((pair.group(2) or "").strip())
    known = any(key.lower() in _KNOWN for key in found)
    if not known and (comments or any(not p.first and not p.lines for p in found.values())):
        return None
    return found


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
        return (parsed.astimezone(timezone.utc).replace(tzinfo=None) if parsed.tzinfo else parsed).replace(microsecond=0)
    except (ValueError, OverflowError):
        return None


def _tags(value: Any) -> List[str]:
    parts = value if isinstance(value, list) else re.split(r"[,\s]+", value) if isinstance(value, str) else []
    return list(dict.fromkeys(t for t in (p.strip().lstrip("#")[:100] for p in parts) if t))


def _decode(data: bytes) -> str:
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16", errors="replace")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text_ = data.decode("utf-8-sig", errors="replace")
        lost = text_.count("\ufffd")
        # a few damaged bytes in a UTF-8 file, or a file in Windows encoding
        return text_ if sum(ch > "\x7f" for ch in text_) - lost > lost else data.decode("cp1252", errors="replace")


def _parse(source: Source) -> _Plan:
    body = _decode(source.data).replace("\r\n", "\n").replace("\x00", "")
    match = _FRONTMATTER.match(body)
    found = _frontmatter(match.group(1) or "") if match else None
    if match and found is not None:
        body = body[match.end():]
    left = dict(found or {})  # what Bublex has no field for stays in the text
    names = {key.lower(): key for key in left}

    def take(name: str, read: Any) -> Any:
        value = read(left[names[name]].value) if name in names else None
        if value:
            del left[names[name]]
        return value

    title = take("title", lambda v: " ".join(v).strip() if isinstance(v, list) else v.strip())
    tags = list(dict.fromkeys((take("tags", _tags) or []) + (take("tag", _tags) or [])))
    created = take("created", _date) or take("date", _date) or source.modified
    title = _nfc(title or _NOTION_ID.sub("", PurePosixPath(source.path).stem)).strip()[:500] or "Untitled"
    body = body.strip("\n")
    first, _, rest = body.partition("\n")
    if _nfc(first.strip()) == f"# {title}":  # the title is shown above the text already
        body = rest.strip("\n")
    lines = [prop.as_text(key) for key, prop in left.items() if prop.first or prop.lines]
    return _Plan(source.path, title, "\n\n".join(part for part in ("\n".join(lines), body) if part), tags, created,
                 archive=source.archive)


# ------------------------------------------------------------------------------ pictures

def _targets(match: "re.Match[str]") -> List[str]:
    """What the picture may be called: the address as it is, then without "#..." (a size or place in Obsidian)."""
    raw = (match.group(1) or match.group(3) or match.group(4) or "").strip().rstrip("\\")  # ![[a.png\|300]] in a table
    return list(dict.fromkeys(_nfc(unquote(part)) for part in (raw, raw.split("#")[0])))


def _outside_code(content: str, change: Any) -> str:
    """``change`` applied to the text, not to fenced code blocks and `code`."""
    out: List[str] = []
    prose: List[str] = []
    fence = ""

    def flush() -> None:
        part, position = "".join(prose), 0
        prose.clear()
        for code in _INLINE_CODE.finditer(part):
            out.extend((change(part[position:code.start()]), code.group(0)))
            position = code.end()
        out.append(change(part[position:]))

    for line in content.splitlines(keepends=True):
        bare = line.strip()
        if fence:
            out.append(line)
            if len(bare) >= len(fence) and not bare.strip(fence[0]):
                fence = ""
            continue
        opened = _FENCE.match(line.rstrip("\r\n"))
        if opened:
            flush()
            fence = opened.group(1)
            out.append(line)
        else:
            prose.append(line)
    flush()
    return "".join(out)


class _Pictures:
    """The uploaded pictures, found by the path a note uses or, as Obsidian does, by the file name alone.
    A picture that was left out is here without data: a note that uses it must not get another one."""

    def __init__(self, sources: Iterable[Source]):
        sources = list(sources)
        self.no_folders = not any("/" in source.path for source in sources)
        self.by_path: Dict[Tuple[str, str], List[Source]] = {}  # by .zip and path: a .zip is read by itself
        self.by_name: Dict[Tuple[str, str], List[Source]] = {}
        for source in sources:
            self.by_path.setdefault((source.archive, source.path.lower()), []).append(source)
            self.by_name.setdefault((source.archive, PurePosixPath(source.path).name.lower()), []).append(source)

    def find(self, note_path: str, target: str, archive: str = "") -> Optional[Source]:
        """From the folder of the note, then from each folder above it (a vault path), then a name that is there once.
        The name alone counts when the note gives no folder, or when the files came without folders; and only inside
        the same .zip."""
        target = target.lstrip("/")
        top = PurePosixPath(note_path[len(archive):]).parts[0]
        for folder in PurePosixPath(note_path).parents:
            parts: List[str] = []
            above = False
            for part in (folder / target).parts:
                above = above or (part == ".." and not parts)
                parts = parts[:-1] if part == ".." else parts + [part]
            if above and top in parts:  # "../../Documents/Vault/a.png": the way back into the chosen folder "Vault"
                parts = [*PurePosixPath(archive).parts, *parts[parts.index(top):]]
            path = "/".join(parts)
            there = self.by_path.get((archive, path.lower()))
            if there:  # "A.png" and "a.png" side by side: only the exact name counts
                return there[0] if len(there) == 1 else next((s for s in there if s.path == path), None)
        if "/" in target and not (self.no_folders and "/" not in note_path):
            return None
        named = self.by_name.get((archive, PurePosixPath(target).name.lower()), [])
        return named[0] if len(named) == 1 else None

    def attach(self, plan: _Plan) -> None:
        """Replace every reference to an uploaded picture by the stored picture (``plan.images``)."""
        stored: Dict[str, NoteImage] = {}

        def swap(match: "re.Match[str]") -> str:
            targets = [t for t in _targets(match) if t.lower().endswith(IMAGE_TYPES)]
            if not targets or _ADDRESS.match(targets[0]):
                return match.group(0)
            source = next((s for s in (self.find(plan.path, t, plan.archive) for t in targets) if s), None)
            mime = detect_raster_mime(source.data) if source else None
            if not mime:
                plan.missing.append(targets[0])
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

        plan.content = _outside_code(plan.content, lambda part: _IMAGE.sub(swap, part))
        plan.images = list(stored.values())


# ------------------------------------------------------------------------------ import

def _natural(path: str) -> List[Any]:
    """Sort key: folder by folder, "Meeting 2" before "Meeting 10"."""
    return [(int(part), "") if part.isdecimal() else (0, part) for part in re.split(r"(\d+)", path.lower())]


def _key_text(content: Optional[str]) -> str:
    """The text with each picture as its name: the address differs between a file and its imported note."""
    named = _IMAGE.sub(lambda m: f"({m.group(2) or PurePosixPath(_targets(m)[0]).stem.replace(']', '')})".lower(), content or "")
    return re.sub(r"\s+", " ", _nfc(named)).strip()


def _key_date(value: Any) -> Optional[str]:
    if isinstance(value, datetime):
        return value.replace(tzinfo=None, microsecond=0).isoformat()
    return value.isoformat() if isinstance(value, date) else None


def _hash(data: Optional[bytes]) -> Optional[str]:
    return hashlib.sha256(data).hexdigest() if data else None


def _picture_refs(content: Optional[str]) -> List[Tuple[Optional[str], Tuple[str, ...]]]:
    """Every picture of a text in its order: the id of a stored one or None, and the address, or for a file the names
    it may have."""
    refs: List[Tuple[Optional[str], Tuple[str, ...]]] = []
    for match in _IMAGE.finditer(content or ""):
        targets = _targets(match)
        stored = _STORED_IMAGE.match(targets[0])
        if stored or _ADDRESS.match(targets[0]):
            refs.append((stored.group(1) if stored else None, (targets[0],)))
        else:
            refs.append((None, tuple(PurePosixPath(t).name.lower() for t in targets)))
    return refs


def _signature(plan: _Plan) -> Tuple[Any, ...]:
    """The pictures of a file in the order of the text: the content of those that came along, else the reference. A
    picture that is missing may be another one in every folder, so the folder of the note counts too."""
    fresh = {image.id: _hash(image.data) for image in plan.images}
    folder = str(PurePosixPath(plan.path).parent)
    return tuple(fresh.get(image_id) or (names if image_id or _ADDRESS.match(names[0]) else (folder, *names))
                 for image_id, names in _picture_refs(plan.content))


def _bytes_of(image: NoteImage) -> Optional[bytes]:
    try:
        return image.data
    except OSError:  # kept in a folder, and the file is gone or cannot be read
        return None


def _same_pictures(db: Session, content: Optional[str], plan: _Plan) -> bool:
    """Do a stored note and a file with the same text show the same pictures? Compared one by one: by content, or by
    name when one of the two imports came without the file. A picture that is gone counts as the same."""
    ours, theirs = _picture_refs(content), _picture_refs(plan.content)
    if len(ours) != len(theirs):
        return False
    ids = [image_id for image_id, _ in ours if image_id]
    stored = {image.id: image for image in db.query(NoteImage).filter(NoteImage.id.in_(ids))} if ids else {}
    fresh = {image.id: image for image in plan.images}
    for (old_id, old_names), (new_id, new_names) in zip(ours, theirs):
        old, new = stored.get(old_id), fresh.get(new_id)
        if old and new:
            before = _hash(_bytes_of(old))
            if before and before != _hash(new.data):
                return False
        elif old or not old_id:
            if old:
                old_names += (_nfc(old.original_filename or "").lower(),)
            if new:
                new_names += (_nfc(new.original_filename or "").lower(),)
            if not set(old_names) & set(new_names):
                return False
    return True


def run_import(db: Session, account_id: int, sources: List[Source], skipped: List[Dict[str, str]], dry_run: bool) -> Dict[str, Any]:
    """Preview (``dry_run``) or import. Raises ``sponsor.NoteLimitReached`` before writing when the notes do not fit."""
    account = db.query(Account).filter(Account.id == account_id).first()
    if account is None:
        raise LookupError("Account not found")
    archives = {s.archive for s in sources if s.archive}
    left_out = [Source(s["path"], None, b"", next((a for a in archives if s["path"].startswith(a)), "")) for s in skipped]
    pictures = _Pictures(s for s in sources + left_out if s.path.lower().endswith(IMAGE_TYPES))
    notes = sorted((s for s in sources if s.path.lower().endswith(NOTE_TYPES)), key=lambda s: _natural(s.path))
    plans = [_parse(s) for s in notes]

    dates = set()
    texts: Dict[Tuple[str, str], List[str]] = {}  # title and text: each note that has them
    for title, content, created in db.query(Note.title, Note.content, Note.created_at).filter(Note.account_id == account_id):
        dates.add((title, _key_date(created)))
        texts.setdefault((title, _key_text(content)), []).append(content or "")
    new: List[_Plan] = []
    rows: List[Dict[str, Any]] = []
    batch = set()
    for plan in plans:
        known = plan.created is not None and (plan.title, _key_date(plan.created)) in dates
        if not known:
            same = (plan.title, _key_text(plan.content))
            pictures.attach(plan)
            exact = (same, _signature(plan))
            known = exact in batch  # two files with the same title, text and pictures become one note
            batch.add(exact)
            known = known or any(_same_pictures(db, content, plan) for content in texts.get(same, []))
        if not known:
            new.append(plan)
        rows.append({"path": plan.path, "title": plan.title, "status": "exists" if known else "new"})

    room = sponsor.status(db)["remaining"]  # None = unlimited
    result = {
        "account_id": account.id, "account_name": account.name, "dry_run": dry_run,
        "files": len(plans), "new": len(new), "existing": len(plans) - len(new), "images": sum(len(p.images) for p in new),
        "room": room, "fits": room is None or len(new) <= room,
        "notes": rows, "skipped": skipped,
        "missing_images": [{"path": p.path, "image": target} for p in new for target in dict.fromkeys(p.missing)],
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
