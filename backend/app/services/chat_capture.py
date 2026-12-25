"""
Slack and Teams chats as a note (#275)
======================================

``read`` takes what the person pasted: the text of a chat, or the link of a message. Text needs no account anywhere and is
kept as it is. A link is read with the person's own Slack token or Microsoft sign-in: only that thread, only reading, only
when asked. ``save`` makes the note through the normal way, so the note limit, webhooks and the search index see it.

The note ends with ``Source: Slack · <key>``. The key names the thread (or the pasted text), so the same chat is recognised
when it is captured again. No database change.
"""
from __future__ import annotations

import hashlib
import html
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qs, quote, unquote, urlsplit

from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.note import Note
from app.services.connections import microsoft, store
from app.services.connections.http import ConnectionProblem, call
from app.services.email_capture import escape_body, html_to_text, match_addresses
from app.services.entity_history import as_source

FLAG = "chat_capture"
SLACK_TOKEN = "slack"
MAX_CHARS = 200_000
MAX_MESSAGES = 1000
MAX_PEOPLE = 100


@dataclass
class Message:
    name: str
    text: str
    at: Optional[datetime] = None
    email: str = ""


@dataclass
class Chat:
    source: str  # Slack | Teams | Chat
    key: str
    messages: List[Message] = field(default_factory=list)
    text: str = ""  # a pasted chat, as it was
    link: str = ""
    cut: bool = False

    @property
    def names(self) -> List[str]:
        return list(dict.fromkeys(m.name for m in self.messages if m.name))


def _key(*parts: str) -> str:
    return hashlib.sha256("\n".join(parts).encode("utf-8")).hexdigest()[:20]


# --------------------------------------------------------------------------- what was pasted


def read(value: str) -> Chat:
    value = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not value:
        raise ConnectionProblem("Paste a chat or the link of a message.")
    if re.fullmatch(r"https?://\S+", value):
        parts = urlsplit(value)
        host = (parts.hostname or "").lower()
        if host.endswith(".slack.com"):
            return _slack(value, parts)
        if host in ("teams.microsoft.com", "teams.cloud.microsoft"):
            return _teams(value, parts)
        raise ConnectionProblem("This is not the link of a Slack or Teams message. Copy the link from the menu of the message, or paste the text of the chat.")
    if len(value) > MAX_CHARS:
        raise ConnectionProblem(f"The chat is longer than {MAX_CHARS:,} characters. Paste a part of it.")
    return Chat("Chat", _key("text", " ".join(value.split())), [Message(n, "") for n in _speakers(value)], text=value)


_SPEAKER = (
    re.compile(r"^\[[^\]\n]*\d{1,2}[:.]\d{2}[^\]\n]*\]\s*([^:\n]{2,60}?)\s*(?::.*)?$"),  # [25.12.2026 10:31] Alex Morgan: text
    re.compile(r"^([^\d\n:\[][^\n:\[]{1,59}?)\s*\[?\s*\d{1,2}:\d{2}(?:\s?[AaPp][Mm])?\]?\s*$"),  # Alex Morgan  10:31 AM
)


# A name in front of a time: capitalised words and name particles ("Ludwig van Beethoven"), or one handle ("alex.morgan").
# "Budget review moved to 12:00" also ends with a time, but it is a sentence.
_PARTICLES = {"van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "du", "la", "le", "el", "al", "bin", "ibn", "ben", "ter", "ten", "zu", "zum", "zur", "und", "and", "y", "e"}


def _is_name(text: str) -> bool:
    words = text.split()
    if len(words) == 1:
        return True
    return len(words) <= 6 and all(w in _PARTICLES or not w.lstrip("(\"'“‘")[:1].islower() for w in words) and words[-1] not in _PARTICLES


def _speaker(line: str) -> str:
    """The name when the line only says who wrote and when, else ""."""
    line = line.strip()
    if m := _SPEAKER[0].match(line):
        return m.group(1).strip()
    m = _SPEAKER[1].match(line)
    return m.group(1).strip() if m and _is_name(m.group(1)) else ""


def _speakers(text: str) -> List[str]:
    """Names in front of a time, only to suggest people. The text itself is not changed."""
    return list(dict.fromkeys(name for line in text.split("\n") if (name := _speaker(line))))[:MAX_PEOPLE]


# --------------------------------------------------------------------------- Slack


_SLACK_PROBLEMS = {
    "auth": ("invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"),
    "missing": ("channel_not_found", "not_in_channel", "thread_not_found", "message_not_found"),
}


def _slack_call(method: str, params: Dict[str, Any], token: Optional[str] = None) -> Dict[str, Any]:
    token = token or store.get_token(SLACK_TOKEN)
    if not token:
        raise ConnectionProblem("Connect Slack first (Settings → Connected tools → Chats), or paste the text of the chat.", "auth")
    out = call("Slack", "GET", f"https://slack.com/api/{method}", hosts=["slack.com"], params=params, headers={"Authorization": f"Bearer {token}"}) or {}
    if out.get("ok"):
        return out
    code = str(out.get("error") or "")[:60]
    if code in _SLACK_PROBLEMS["auth"]:
        raise ConnectionProblem("Slack did not accept the token. Enter a new one (Settings → Connected tools → Chats).", "auth", code)
    if code in _SLACK_PROBLEMS["missing"]:
        raise ConnectionProblem("Slack does not find this message, or the token may not read this conversation.", "missing", code)
    if code == "missing_scope":
        raise ConnectionProblem(f"The Slack token needs the permission {str(out.get('needed') or '')[:80]}.", "forbidden", code)
    raise ConnectionProblem(f"Slack refused the request ({code}).", "other", code)


def check_slack(token: str) -> str:
    """The workspace of a token that works."""
    return str(_slack_call("auth.test", {}, token).get("team") or "Slack")


def _slack(link: str, parts) -> Chat:
    found = re.match(r"^/archives/([A-Z0-9]+)/p(\d{10})(\d{6})$", parts.path.rstrip("/"))
    if not found:
        raise ConnectionProblem("This Slack link has no message in it. Use Copy link in the menu of the message.")
    channel = found.group(1)
    thread = (parse_qs(parts.query).get("thread_ts") or [f"{found.group(2)}.{found.group(3)}"])[0]
    if not re.fullmatch(r"\d{10}\.\d{6}", thread):
        raise ConnectionProblem("This Slack link is not complete. Copy it again.")
    rows: List[Dict[str, Any]] = []
    cursor = ""
    while len(rows) < MAX_MESSAGES:
        page = _slack_call("conversations.replies", {"channel": channel, "ts": thread, "limit": 200, **({"cursor": cursor} if cursor else {})})
        rows += page.get("messages") or []
        cursor = (page.get("response_metadata") or {}).get("next_cursor") or ""
        if not cursor:
            break
    people: Dict[str, Dict[str, str]] = {}

    def person(user: str) -> Dict[str, str]:
        if user not in people:
            info: Dict[str, Any] = {}
            if len(people) < MAX_PEOPLE:
                try:
                    info = _slack_call("users.info", {"user": user}).get("user") or {}
                except ConnectionProblem as problem:
                    if problem.kind not in ("forbidden", "missing", "other"):
                        raise
            profile = info.get("profile") or {}
            people[user] = {"name": info.get("real_name") or profile.get("real_name") or info.get("name") or user, "email": profile.get("email") or ""}
        return people[user]

    messages = []
    for row in rows[:MAX_MESSAGES]:
        who = person(row["user"]) if row.get("user") else {"name": row.get("username") or (row.get("bot_profile") or {}).get("name") or "App", "email": ""}
        text = _slack_text(row.get("text") or "", lambda u: person(u)["name"])
        files = [f"[File: {f.get('name') or f.get('title') or 'without a name'}]" for f in row.get("files") or []]
        text = "\n".join(filter(None, [text, *files]))
        if text:
            messages.append(Message(who["name"], text, datetime.fromtimestamp(float(row["ts"]), timezone.utc), who["email"]))
    if not messages:
        raise ConnectionProblem("This thread has no text.", "missing")
    return Chat("Slack", _key("slack", channel, thread), messages, link=link, cut=bool(cursor) or len(rows) > MAX_MESSAGES)


def _slack_text(text: str, name_of) -> str:
    def replace(match: re.Match) -> str:
        target, _, label = match.group(1).partition("|")
        if target.startswith("@"):
            return "@" + (label or name_of(target[1:]))
        if target.startswith("#"):
            return "#" + (label or target[1:])
        if target.startswith("!"):
            return label or "@" + target[1:].split("^")[0]
        address = target.removeprefix("mailto:")
        return f"{label} ({address})" if label and label != address else address
    return html.unescape(re.sub(r"<([^<>\n]+)>", replace, text)).strip()


# --------------------------------------------------------------------------- Teams


def _teams(link: str, parts) -> Chat:
    found = re.match(r"^/l/message/([^/]+)/(\d+)$", parts.path.rstrip("/"))
    if not found:
        raise ConnectionProblem("This Teams link has no message in it. Use Copy link in the menu of the message.")
    place, message = unquote(found.group(1)), found.group(2)
    query = parse_qs(parts.query)
    team = (query.get("groupId") or [""])[0]
    cut = False
    if team:
        root = (query.get("parentMessageId") or [message])[0]
        if not re.fullmatch(r"\d+", root):
            raise ConnectionProblem("This Teams link is not complete. Copy it again.")
        base = f"/teams/{quote(team, safe='')}/channels/{quote(place, safe='')}/messages/{root}"
        rows = [_graph(base)]
        path: Optional[str] = f"{base}/replies"
        params: Optional[Dict[str, Any]] = {"$top": 50}
        while path and len(rows) < MAX_MESSAGES:
            page = _graph(path, params)
            rows += page.get("value") or []
            path, params = page.get("@odata.nextLink"), None
        cut = bool(path)
        key = _key("teams", team, place, root)
    else:  # a chat has no threads: the link names one message
        rows = [_graph(f"/chats/{quote(place, safe='')}/messages/{message}")]
        key = _key("teams", place, message)
    messages = [m for m in map(_teams_message, rows[:MAX_MESSAGES]) if m]
    if not messages:
        raise ConnectionProblem("This thread has no text.", "missing")
    messages.sort(key=lambda m: m.at or datetime.min.replace(tzinfo=timezone.utc))
    return Chat("Teams", key, messages, link=link, cut=cut)


def _graph(path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    try:
        return microsoft.graph(FLAG, "GET", path, params=params) or {}
    except ConnectionProblem as problem:
        if problem.kind == "forbidden" and "/channels/" in path:
            raise ConnectionProblem("Reading a channel needs the permission ChannelMessage.Read.All. Sign in again with it, or paste the text of the chat.", "forbidden") from None
        raise


def _teams_message(row: Dict[str, Any]) -> Optional[Message]:
    if row.get("messageType", "message") != "message" or row.get("deletedDateTime"):
        return None
    sender = row.get("from") or {}
    name = ((sender.get("user") or {}).get("displayName")) or ((sender.get("application") or {}).get("displayName")) or "Unknown"
    body = row.get("body") or {}
    content = body.get("content") or ""
    text = html_to_text(content) if body.get("contentType") == "html" else content.strip()
    files = [f"[File: {a['name']}]" for a in row.get("attachments") or [] if a.get("name")]
    text = "\n".join(filter(None, [text, *files]))
    try:
        at = datetime.fromisoformat(re.sub(r"\.\d+", "", row.get("createdDateTime") or "").replace("Z", "+00:00"))
        at = at if at.tzinfo else at.replace(tzinfo=timezone.utc)
    except ValueError:
        at = None
    return Message(name, text, at) if text else None


# --------------------------------------------------------------------------- the note


def _title(chat: Chat) -> str:
    first = chat.messages[0].text if not chat.text else next((line for line in chat.text.split("\n") if line.strip() and not _speaker(line)), "")
    words = " ".join(first.split())
    words = words if len(words) <= 70 else words[:70].rsplit(" ", 1)[0] + "…"
    return f"{chat.source}: {words}" if words else chat.source


def _day(chat: Chat) -> date:
    first = next((m.at for m in chat.messages if m.at), None)
    return first.astimezone().date() if first else date.today()


def _content(chat: Chat) -> str:
    if chat.text:
        body = escape_body(chat.text)
    else:
        blocks = []
        for m in chat.messages:
            when = f" · {m.at.astimezone().strftime('%d.%m.%Y %H:%M')}" if m.at else ""
            blocks.append(f"**{escape_body(re.sub(r'[*_`]', '', m.name))}**{when}  \n{escape_body(m.text)}")
        body = "\n\n".join(blocks)
        if len(body) > MAX_CHARS:
            body, chat.cut = body[:MAX_CHARS].rsplit("\n", 1)[0], True
    end = ["*The chat is longer than this note.*"] if chat.cut else []
    if chat.link:
        end.append(f"[Open in {chat.source}]({quote(chat.link, safe=':/?&=%.-_~@+')})")
    return "\n\n".join([body, *end, f"---\n{_marker(chat)}"])


def _confirm(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()[:16]


def _marker(chat: Chat) -> str:
    return f"Source: {chat.source} · {chat.key}"


def _existing(db: Session, chat: Chat) -> Optional[Dict[str, Any]]:
    note = db.query(Note).filter(Note.content.contains(_marker(chat), autoescape=True)).order_by(Note.id).first()
    return {"note_id": note.id, "title": note.title, "account_id": note.account_id} if note else None


def preview(db: Session, value: str) -> Dict[str, Any]:
    """What the note would hold. Writes nothing."""
    chat = read(value)
    content = _content(chat)
    return {
        "source": chat.source, "title": _title(chat), "date": _day(chat).isoformat(), "content": content,
        "messages": 0 if chat.text else len(chat.messages), "people": chat.names, "cut": chat.cut, "confirm": _confirm(content), "duplicate": _existing(db, chat),
        "suggestions": match_addresses(db, [("chat", m.name, m.email) for m in {(m.name, m.email): m for m in chat.messages}.values()]),
    }


@as_source("import")
def save(db: Session, value: str, *, account_id: Optional[int] = None, title: str = "", person_ids: Optional[List[int]] = None,
         customer_ids: Optional[List[int]] = None, is_sensitive: bool = False, with_customer: bool = False, allow_duplicate: bool = False, confirm: str = "") -> Dict[str, Any]:
    """``confirm`` is the code of the preview. A thread behind a link can grow, so there it is needed."""
    from app.api.notes import create_note
    from app.schemas.note import NoteCreate
    from app.services.default_account import get_or_create_default_account

    account = db.get(Account, account_id) if account_id is not None else get_or_create_default_account(db)
    if account is None:
        raise ConnectionProblem(f"Account {account_id} was not found.", "missing")
    chat = read(value)
    existing = None if allow_duplicate else _existing(db, chat)
    if existing:
        return {"created": False, "duplicate": True, "note": existing}
    content = _content(chat)
    if not chat.text and confirm != _confirm(content):
        raise ConnectionProblem("The thread has changed since the preview. Read the new text, then save." if confirm else "Look at the preview first and pass its confirm code.", "changed")
    note = create_note(account.id, NoteCreate(
        title=(" ".join(title.split()) or _title(chat))[:500], content=content, due_date=_day(chat), meeting_type="customer" if with_customer else "internal",
        is_sensitive=is_sensitive, assigned_person_ids=person_ids or [], customer_ids=customer_ids or None), db)
    return {"created": True, "duplicate": False, "note": {"note_id": note["id"], "title": note["title"], "account_id": account.id, "account_name": account.name}}
