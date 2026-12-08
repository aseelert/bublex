"""
Email capture
=============

Turns an RFC 822 e-mail (a dropped ``.eml`` file or pasted raw text) into a note of the
existing ``email`` note type. Only the Python standard library is used and nothing leaves
the machine.

What is read
    * subject -> note title; from / to / cc / date -> a short header block at the top of the note
    * body: ``text/plain`` is preferred; HTML is reduced to text with a small, safe converter
      (scripts, styles and tags are dropped, links keep their address). The body is escaped
      before it is stored because notes render Markdown *and* raw HTML: ``<`` becomes ``&lt;``
      and ``![`` becomes ``!\\[`` so an e-mail cannot load remote images (tracking pixels).
    * attachments: stored as note attachments with the same allow-list as the file upload
      (``api/images.py``), plus size limits (see ``Limits``). Anything not accepted is listed in
      the result instead of being dropped silently.

What is *not* done
    * People or customer contacts are never created. Sender and recipients are matched against
      existing customer contacts by e-mail address and against people by display name (people have
      no e-mail field); matches are returned as *suggestions* and only assigned when the caller
      passes the ids.
    * Nothing is sent, and no remote content is fetched.

Duplicates
    The Message-ID (lower case, without angle brackets) is remembered in ``email_captures``. An
    e-mail without one gets ``noid:<sha256 of the raw message>``. A second import returns the
    existing note unless ``allow_duplicate`` is set. Deleting the note forgets the Message-ID.
"""
from __future__ import annotations

from app.services.entity_history import as_source
import hashlib
import logging
import os
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import getaddresses, parsedate_to_datetime
from html.parser import HTMLParser
from typing import Any, Dict, List, Optional, Tuple
import unicodedata

from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.customer import Customer as CustomerModel
from app.models.email_capture import EmailCapture
from app.models.note import Note as NoteModel
from app.models.note_image import NoteImage as NoteImageModel
from app.models.person import Person as PersonModel
from app.services import file_safety

logger = logging.getLogger(__name__)

SOURCES = ("upload", "paste", "mcp", "watcher")


def _env_mb(name: str, default: int) -> int:
    try:
        return max(1, int(os.getenv(name, "")) * 1024 * 1024)
    except ValueError:
        return default * 1024 * 1024


@dataclass(frozen=True)
class Limits:
    """Size limits; override with EMAIL_MAX_MESSAGE_MB / EMAIL_MAX_ATTACHMENT_MB / EMAIL_MAX_TOTAL_ATTACHMENTS_MB."""

    message: int = field(default_factory=lambda: _env_mb("EMAIL_MAX_MESSAGE_MB", 25))
    attachment: int = field(default_factory=lambda: _env_mb("EMAIL_MAX_ATTACHMENT_MB", 10))
    attachments_total: int = field(default_factory=lambda: _env_mb("EMAIL_MAX_TOTAL_ATTACHMENTS_MB", 25))
    attachment_count: int = 25
    body_chars: int = 200_000


class EmailCaptureError(ValueError):
    """The input cannot be used (empty, too large, not an e-mail)."""


# ----------------------------------------------------------------------------- parsing


@dataclass
class ParsedAttachment:
    filename: str
    content_type: str
    data: bytes
    inline: bool = False


@dataclass
class ParsedEmail:
    subject: str
    sender: Optional[Tuple[str, str]]  # (display name, address)
    to: List[Tuple[str, str]]
    cc: List[Tuple[str, str]]
    sent_at: Optional[datetime]
    message_id: str  # normalised duplicate key
    body: str
    body_source: str  # plain | html | pasted | none
    attachments: List[ParsedAttachment]
    has_headers: bool


class _HtmlText(HTMLParser):
    """Minimal HTML -> text: drops script/style/head, keeps line structure and link targets."""

    _SKIP = {"script", "style", "head", "title", "noscript", "template"}
    _BLOCK = {"p", "div", "br", "tr", "li", "ul", "ol", "table", "blockquote", "hr", "section", "article",
              "h1", "h2", "h3", "h4", "h5", "h6", "pre", "header", "footer"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: List[str] = []
        self._skip_depth = 0
        self._href: Optional[str] = None
        self._link_text: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        if tag in self._SKIP:
            self._skip_depth += 1
            return
        if self._skip_depth:
            return
        if tag in self._BLOCK:
            self.parts.append("\n")
        if tag == "li":
            self.parts.append("- ")
        if tag in ("td", "th"):
            self.parts.append(" ")
        if tag == "a":
            href = dict(attrs).get("href") or ""
            self._href = href if href.lower().startswith(("http://", "https://")) else None
            self._link_text = []

    def handle_endtag(self, tag: str) -> None:
        if tag in self._SKIP:
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth:
            return
        if tag in self._BLOCK:
            self.parts.append("\n")
        if tag == "a" and self._href:
            shown = "".join(self._link_text).strip()
            if self._href not in shown:
                self.parts.append(f" ({self._href})")
            self._href = None

    def handle_data(self, data: str) -> None:
        if self._skip_depth:
            return
        self.parts.append(data)
        if self._href is not None:
            self._link_text.append(data)


def html_to_text(html: str) -> str:
    """Plain text from HTML (safe: tags are dropped, never executed or fetched)."""
    parser = _HtmlText()
    try:
        parser.feed(html[:2_000_000])
        parser.close()
    except Exception:  # noqa: BLE001 - malformed markup must not fail the import
        pass
    return _tidy("".join(parser.parts))


def _tidy(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\xa0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _addresses(msg: EmailMessage, header: str) -> List[Tuple[str, str]]:
    out: List[Tuple[str, str]] = []
    for value in msg.get_all(header) or []:
        try:
            pairs = [(a.display_name, a.addr_spec) for a in value.addresses]  # structured parse (keeps "Müller, Karin")
        except Exception:  # noqa: BLE001 - malformed header: fall back to the lenient parser
            pairs = getaddresses([str(value)])
        for name, addr in pairs:
            addr = (addr or "").strip()
            if addr and "@" in addr:
                out.append((_clean(name), addr))
    return out


def _clean(value: Any, limit: int = 500) -> str:
    text = "".join(ch for ch in str(value or "") if ch.isprintable() or ch in " \t")
    return " ".join(text.split())[:limit]


def _part_text(part: EmailMessage) -> str:
    try:
        return part.get_content()
    except Exception:  # noqa: BLE001 - unknown charset etc.
        payload = part.get_payload(decode=True) or b""
        return payload.decode(part.get_content_charset() or "utf-8", errors="replace")


def _safe_filename(name: Optional[str]) -> str:
    base = os.path.basename((name or "").replace("\\", "/"))
    base = "".join(ch for ch in base if ch.isprintable()).strip().strip(".")
    return base[:150] or "attachment"


def _walk(msg: EmailMessage):
    """Yield leaf parts without descending into attached messages (message/rfc822)."""
    if msg.is_multipart() and msg.get_content_type() != "message/rfc822":
        for sub in msg.iter_parts():
            yield from _walk(sub)
    else:
        yield msg


def normalize_message_id(value: Optional[str]) -> Optional[str]:
    text = (value or "").strip().strip("<>").strip().lower()
    return text or None


def parse_email(raw: bytes, *, limits: Optional[Limits] = None) -> ParsedEmail:
    """Parse raw e-mail bytes (an ``.eml`` file or pasted text). Raises EmailCaptureError when unusable."""
    limits = limits or Limits()
    if not raw or not raw.strip():
        raise EmailCaptureError("The e-mail is empty.")
    if len(raw) > limits.message:
        raise EmailCaptureError(f"The e-mail is larger than {limits.message // (1024 * 1024)} MB.")

    try:
        msg = BytesParser(policy=policy.default).parsebytes(raw)
    except Exception as exc:  # noqa: BLE001
        raise EmailCaptureError(f"The e-mail could not be read: {exc}") from exc

    digest = "noid:" + hashlib.sha256(raw).hexdigest()
    has_headers = msg.get("From") is not None or msg.get("Subject") is not None or msg.get("Message-ID") is not None
    if not has_headers:
        # Pasted body text without headers: keep it as it is.
        text = _tidy(raw.decode("utf-8", errors="replace"))
        first_line = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
        return ParsedEmail(
            subject=_clean(first_line, 100) or "E-mail", sender=None, to=[], cc=[], sent_at=None,
            message_id=digest, body=text, body_source="pasted" if text else "none", attachments=[], has_headers=False,
        )

    sent_at = None
    for header in ("Date", "Sent"):
        value = msg.get(header)
        if value:
            try:
                sent_at = parsedate_to_datetime(str(value))
                break
            except (TypeError, ValueError, IndexError):
                continue

    body, source = "", "none"
    plain_part = html_part = None
    for part in _walk(msg):
        ctype = part.get_content_type()
        if part.get_content_disposition() == "attachment" or part.get_filename():
            continue
        if ctype == "text/plain" and plain_part is None:
            plain_part = part
        elif ctype == "text/html" and html_part is None:
            html_part = part
    if plain_part is not None and _part_text(plain_part).strip():
        body, source = _tidy(_part_text(plain_part)), "plain"
    elif html_part is not None:
        body, source = html_to_text(_part_text(html_part)), "html"
    elif not msg.is_multipart() and msg.get_content_maintype() == "text":
        body, source = _tidy(_part_text(msg)), "plain"

    attachments: List[ParsedAttachment] = []
    for part in _walk(msg):
        ctype = part.get_content_type()
        disposition = part.get_content_disposition()
        filename = part.get_filename()
        if part is plain_part or part is html_part:
            continue
        if not (filename or disposition == "attachment" or ctype == "message/rfc822" or ctype.startswith(("image/", "application/"))):
            continue
        data = part.get_payload(decode=True) if ctype != "message/rfc822" else part.as_bytes()
        if not data:
            continue
        if ctype == "message/rfc822" and not filename:
            filename = "attached-message.eml"
        attachments.append(ParsedAttachment(
            filename=_safe_filename(filename or f"attachment.{ctype.split('/')[-1]}"), content_type=ctype, data=data,
            inline=disposition == "inline",
        ))

    sender = (_addresses(msg, "From") or [None])[0]
    return ParsedEmail(
        subject=_clean(msg.get("Subject"), 500) or "(no subject)",
        sender=sender, to=_addresses(msg, "To"), cc=_addresses(msg, "Cc"), sent_at=sent_at,
        message_id=normalize_message_id(msg.get("Message-ID")) or digest,
        body=body, body_source=source, attachments=attachments, has_headers=True,
    )


# ----------------------------------------------------------------------------- attachments


def _allowed_types() -> Dict[str, str]:
    from app.api.images import _ALLOWED_UPLOAD_TYPES  # same allow-list as the file upload

    return _ALLOWED_UPLOAD_TYPES


def classify_attachments(parsed: ParsedEmail, limits: Optional[Limits] = None) -> List[Dict[str, Any]]:
    """Per attachment: filename, size and whether it would be stored (``accepted``) or why not."""
    limits = limits or Limits()
    allowed = _allowed_types()
    total = 0
    result = []
    for index, att in enumerate(parsed.attachments):
        ext = att.filename.rsplit(".", 1)[-1].lower() if "." in att.filename else ""
        reason = None
        if index >= limits.attachment_count:
            reason = f"more than {limits.attachment_count} attachments"
        elif ext not in allowed:
            reason = f"file type '.{ext}' is not allowed" if ext else "unknown file type"
        elif allowed[ext].startswith("image/") and not file_safety.detect_raster_mime(att.data):
            reason = "the content is not a valid PNG, JPEG, GIF or WebP image"
        elif len(att.data) > limits.attachment:
            reason = f"larger than {limits.attachment // (1024 * 1024)} MB"
        elif total + len(att.data) > limits.attachments_total:
            reason = f"attachments together exceed {limits.attachments_total // (1024 * 1024)} MB"
        if reason is None:
            total += len(att.data)
        result.append({
            "filename": att.filename, "content_type": att.content_type, "size_bytes": len(att.data),
            "accepted": reason is None, "reason": reason, "mime_type": allowed.get(ext),
        })
    return result


# ----------------------------------------------------------------------------- contacts


def _fold(text: str) -> str:
    lowered = (text or "").casefold().replace("ß", "ss")
    return " ".join("".join(ch for ch in unicodedata.normalize("NFKD", lowered) if not unicodedata.combining(ch)).split())


def _name_keys(name: str) -> set:
    """Folded forms of a display name; "Last, First" also matches "First Last"."""
    name = _fold(name)
    keys = {name} if name else set()
    if "," in name:
        last, _, first = name.partition(",")
        keys.add(f"{first.strip()} {last.strip()}".strip())
    return keys


def match_addresses(db: Session, pairs: List[Tuple[str, str, str]]) -> Dict[str, Any]:
    """Suggestions only, for ``(role, display name, address)`` triples: existing customer contacts by
    e-mail address, people by display name. Nothing is created. Also used by the calendar import."""
    customers: Dict[int, Dict[str, Any]] = {}
    persons: Dict[int, Dict[str, Any]] = {}
    all_customers = db.query(CustomerModel).filter(CustomerModel.email.isnot(None)).all()
    by_email: Dict[str, List[CustomerModel]] = {}
    for customer in all_customers:
        by_email.setdefault((customer.email or "").strip().lower(), []).append(customer)
    all_people = db.query(PersonModel).all()
    people_by_name: Dict[str, List[PersonModel]] = {}
    for person in all_people:
        people_by_name.setdefault(_fold(person.name), []).append(person)

    for role, name, address in pairs:
        for customer in by_email.get((address or "").strip().lower(), []):
            customers.setdefault(customer.id, {
                "id": customer.id, "name": customer.name, "email": customer.email, "matched_address": address,
                "role_in_email": role, "match": "email", "account_ids": [a.id for a in customer.accounts],
            })
        for key in _name_keys(name):
            for person in people_by_name.get(key, []):
                persons.setdefault(person.id, {
                    "id": person.id, "name": person.name, "matched_address": address,
                    "role_in_email": role, "match": "name",
                })
    account_ids = list(dict.fromkeys(a for c in customers.values() for a in c["account_ids"]))
    return {"customers": list(customers.values()), "people": list(persons.values()), "account_ids": account_ids}


def match_contacts(db: Session, parsed: ParsedEmail) -> Dict[str, Any]:
    """Suggestions for the sender and recipients of a parsed e-mail (see ``match_addresses``)."""
    pairs: List[Tuple[str, str, str]] = []
    if parsed.sender:
        pairs.append(("from", *parsed.sender))
    pairs += [("to", n, a) for n, a in parsed.to] + [("cc", n, a) for n, a in parsed.cc]
    return match_addresses(db, pairs)


# ----------------------------------------------------------------------------- preview / import


def _find_existing(db: Session, message_id: str) -> Optional[Dict[str, Any]]:
    row = (
        db.query(EmailCapture)
        .filter(EmailCapture.message_id == message_id, EmailCapture.status == "imported", EmailCapture.note_id.isnot(None))
        .order_by(EmailCapture.id.desc())
        .first()
    )
    if not row:
        return None
    note = db.query(NoteModel).filter(NoteModel.id == row.note_id).first()
    if not note:
        return None
    return {"note_id": note.id, "title": note.title, "account_id": note.account_id}


def _addr(pair: Optional[Tuple[str, str]]) -> Optional[Dict[str, str]]:
    return {"name": pair[0], "address": pair[1]} if pair else None


def _fmt_pair(pair: Tuple[str, str]) -> str:
    name, address = pair
    return f"{name} ({address})" if name and name != address else address


def preview_email(db: Session, raw: bytes) -> Dict[str, Any]:
    """Everything the import would do, without writing anything."""
    parsed = parse_email(raw)
    return {
        "subject": parsed.subject,
        "from": _addr(parsed.sender),
        "to": [_addr(p) for p in parsed.to],
        "cc": [_addr(p) for p in parsed.cc],
        "date": parsed.sent_at.isoformat() if parsed.sent_at else None,
        "message_id": parsed.message_id,
        "body_source": parsed.body_source,
        "body_preview": parsed.body[:1500],
        "attachments": classify_attachments(parsed),
        "duplicate": _find_existing(db, parsed.message_id),
        "suggestions": match_contacts(db, parsed),
    }


def escape_body(text: str) -> str:
    """Make e-mail text safe for a Markdown + raw-HTML renderer and keep its line breaks."""
    text = text.replace("<", "&lt;").replace("![", "!\\[")
    lines = text.split("\n")
    out = []
    for i, line in enumerate(lines):
        nxt = lines[i + 1] if i + 1 < len(lines) else ""
        out.append(line + "  " if line.strip() and nxt.strip() else line)
    return "\n".join(out)


def build_content(parsed: ParsedEmail, image_refs: List[Tuple[str, str]], limits: Limits) -> str:
    header: List[str] = []
    if parsed.sender:
        header.append(f"**From:** {_fmt_pair(parsed.sender)}")
    if parsed.to:
        header.append(f"**To:** {', '.join(_fmt_pair(p) for p in parsed.to)}")
    if parsed.cc:
        header.append(f"**Cc:** {', '.join(_fmt_pair(p) for p in parsed.cc)}")
    if parsed.sent_at:
        header.append(f"**Date:** {parsed.sent_at.strftime('%Y-%m-%d %H:%M')}")
    body = parsed.body
    truncated = len(body) > limits.body_chars
    if truncated:
        body = body[: limits.body_chars]
    parts = []
    if header:
        parts.append("  \n".join(h.replace("<", "&lt;").replace("![", "!\\[") for h in header))
        parts.append("---")
    parts.append(escape_body(body) if body else "_(no text in this e-mail)_")
    if truncated:
        parts.append("_The text was cut after %d characters._" % limits.body_chars)
    if image_refs:
        parts.append("\n\n".join(f"![{name.replace(']', '')}](/api/images/{image_id})" for name, image_id in image_refs))
    return "\n\n".join(parts)


def _record(db: Session, parsed: ParsedEmail, *, note_id: Optional[int], source: str, filename: Optional[str], status: str, detail: Optional[str] = None) -> None:
    db.add(EmailCapture(
        message_id=parsed.message_id, note_id=note_id, subject=parsed.subject[:500],
        from_address=parsed.sender[1] if parsed.sender else None,
        source=source if source in SOURCES else "upload", filename=(filename or None), status=status, detail=detail,
    ))
    db.commit()


@as_source("import")
def import_email(
    db: Session,
    raw: bytes,
    *,
    account_id: Optional[int] = None,
    person_ids: Optional[List[int]] = None,
    customer_ids: Optional[List[int]] = None,
    is_sensitive: bool = False,
    allow_duplicate: bool = False,
    include_attachments: bool = True,
    source: str = "upload",
    filename: Optional[str] = None,
) -> Dict[str, Any]:
    """Create the email note. Returns ``created: False`` plus the existing note for a duplicate."""
    from app.api.notes import create_note
    from app.schemas.note import NoteCreate
    from app.services.default_account import get_or_create_default_account

    limits = Limits()
    parsed = parse_email(raw, limits=limits)
    suggestions = match_contacts(db, parsed)

    existing = None if allow_duplicate else _find_existing(db, parsed.message_id)
    if existing:
        _record(db, parsed, note_id=existing["note_id"], source=source, filename=filename, status="duplicate")
        return {"created": False, "duplicate": True, "note": existing, "subject": parsed.subject, "suggestions": suggestions}

    if account_id is not None:
        account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
        if not account:
            raise EmailCaptureError(f"Account {account_id} not found")
    else:
        account = get_or_create_default_account(db)
        db.commit()

    classified = classify_attachments(parsed, limits) if include_attachments else []
    images: List[NoteImageModel] = []
    image_refs: List[Tuple[str, str]] = []
    skipped = [] if include_attachments else [{**c, "accepted": False, "reason": "attachments were switched off"} for c in classify_attachments(parsed, limits)]
    for att, info in zip(parsed.attachments if include_attachments else [], classified):
        if not info["accepted"]:
            skipped.append(info)
            continue
        ext = att.filename.rsplit(".", 1)[-1].lower()
        mime = info["mime_type"]
        is_image = mime.startswith("image/")
        image = NoteImageModel(
            id=str(uuid.uuid4()), note_id=None, filename=f"{uuid.uuid4().hex}.{ext}", original_filename=att.filename,
            mime_type=mime, data=att.data, size_bytes=len(att.data), kind="image" if is_image else "file",
            vectorize=False, created_at=datetime.now(timezone.utc),
        )
        images.append(image)
        if is_image:
            image_refs.append((att.filename, image.id))

    note_date: Optional[date] = parsed.sent_at.date() if parsed.sent_at else None
    payload = NoteCreate(
        title=parsed.subject[:500], content=build_content(parsed, image_refs, limits), due_date=note_date,
        meeting_type="email", is_sensitive=bool(is_sensitive),
        assigned_person_ids=list(person_ids or []), customer_ids=list(customer_ids or []) or None,
    )
    try:
        # Images are linked by create_note via the Markdown references; the rest right after.
        for image in images:
            db.add(image)
        db.flush()
        note = create_note(account.id, payload, db)
        for image in images:
            image.note_id = note["id"]
        db.commit()
    except Exception:
        db.rollback()
        raise

    _record(db, parsed, note_id=note["id"], source=source, filename=filename, status="imported")
    assigned_customers = {c.id for c in (note.get("assigned_customers") or [])}
    assigned_people = {p.id for p in (note.get("assigned_persons") or [])}
    return {
        "created": True,
        "duplicate": False,
        "note": {"note_id": note["id"], "title": note["title"], "account_id": account.id, "account_name": account.name,
                 "due_date": note_date.isoformat() if note_date else None, "is_sensitive": bool(is_sensitive)},
        "attachments_stored": len(images),
        "attachments_skipped": skipped,
        "suggestions": {
            "customers": [c for c in suggestions["customers"] if c["id"] not in assigned_customers],
            "people": [p for p in suggestions["people"] if p["id"] not in assigned_people],
            "account_ids": suggestions["account_ids"],
        },
    }


def recent_captures(db: Session, limit: int = 20) -> List[Dict[str, Any]]:
    rows = db.query(EmailCapture).order_by(EmailCapture.id.desc()).limit(max(1, min(limit, 200))).all()
    return [
        {
            "id": r.id, "subject": r.subject, "from_address": r.from_address, "source": r.source, "status": r.status,
            "note_id": r.note_id, "filename": r.filename, "detail": r.detail,
            "captured_at": r.captured_at.isoformat() if r.captured_at else None,
        }
        for r in rows
    ]
