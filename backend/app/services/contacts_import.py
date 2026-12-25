"""
Customer contacts from the Contacts app (#279)
==============================================

Reads vCards (a ``.vcf`` file exported from Contacts, Outlook or a phone, or the text the Mac app reads from the Contacts
app) and proposes what to do with each one. ``preview`` writes nothing; ``apply`` does only what the person ticked.

* A contact is matched by e-mail address first, then by name (``duplicate_detection.normalize_name``). When a name fits
  more than one contact nothing is guessed: the row says so.
* The same name with another e-mail address may be another person: the row is marked ``sure: false``.
* Empty fields are filled. A value that differs is changed only when it was ticked for that contact (``overwrite``).
* A new contact is proposed with the account whose name is the contact's company.
* One way only: nothing is written back to the Contacts app, and nothing runs in the background.

The Mac app hands its text over in ``Inbox``: one text in memory for half an hour, never on disk.
"""
from __future__ import annotations

import quopri
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.customer import Customer
from app.services.archive_filter import filter_active
from app.services.duplicate_detection import normalize_name
from app.services.entity_history import as_source

FLAG = "contacts_import"
MAX_BYTES = 20 * 1024 * 1024
MAX_CARDS = 5000
FIELDS = {"title": 200, "email": 320, "phone": 100, "address": 500}


class ContactsError(ValueError):
    """The input cannot be used; the text is written for people."""


@dataclass
class Card:
    name: str
    title: str = ""
    email: str = ""
    phone: str = ""
    address: str = ""
    company: str = ""
    emails: List[str] = field(default_factory=list)


# --------------------------------------------------------------------------- vCard text


def decode(data: bytes) -> str:
    if len(data) > MAX_BYTES:
        raise ContactsError(f"The file is larger than {MAX_BYTES // (1024 * 1024)} MB. Export the contacts without pictures, or fewer of them.")
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16", errors="replace")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def _unfold(text: str) -> List[str]:
    lines: List[str] = []
    for raw in re.split(r"\r\n|\r|\n", text):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        elif lines and lines[-1].endswith("=") and "QUOTED-PRINTABLE" in lines[-1].split(":", 1)[0].upper():
            lines[-1] = lines[-1][:-1] + raw  # soft line break of vCard 2.1
        else:
            lines.append(raw)
    return lines


def _split(value: str, sep: str) -> List[str]:
    """Split at unescaped separators."""
    return re.split(r"(?<!\\)" + re.escape(sep), value)


def _text(value: str, limit: int = 500) -> str:
    out = re.sub(r"\\([nN,;:\\])", lambda m: " " if m.group(1) in "nN" else m.group(1), value)
    return " ".join("".join(c if c.isprintable() else " " for c in out).split())[:limit]


def parse_vcards(text: str) -> List[Card]:
    cards: List[Card] = []
    props: Optional[List[Any]] = None
    for line in _unfold(text):
        upper = line.strip().upper()
        if upper == "BEGIN:VCARD":
            props = []
        elif upper == "END:VCARD" and props is not None:
            card = _card(props)
            if card:
                cards.append(card)
                if len(cards) > MAX_CARDS:
                    raise ContactsError(f"More than {MAX_CARDS} contacts. Export a smaller group.")
            props = None
        elif props is not None and ":" in line:
            head, value = line.split(":", 1)
            name, *params = head.split(";")
            name = name.rsplit(".", 1)[-1].upper()  # "item1.EMAIL"
            flags = ";".join(params).upper()
            if "QUOTED-PRINTABLE" in flags:
                charset = re.search(r"CHARSET=([\w-]+)", flags)
                try:
                    value = quopri.decodestring(value.encode("latin-1", "replace")).decode(charset.group(1) if charset else "utf-8", "replace")
                except LookupError:
                    pass
            props.append((name, flags, value))
    if not cards:
        raise ContactsError("No contacts found. Choose a vCard file (.vcf), for example from Contacts → File → Export.")
    return cards


def _best(props: List[Any], name: str) -> List[str]:
    """Values of one property, the preferred one first, work before home, fax last."""
    rows = [(flags, value) for prop, flags, value in props if prop == name and value.strip(" ;")]
    rows.sort(key=lambda r: ("FAX" in r[0], "PREF" not in r[0], "WORK" not in r[0]))
    return [value for _, value in rows]


def _card(props: List[Any]) -> Optional[Card]:
    first = lambda name: next(iter(_best(props, name)), "")  # noqa: E731
    name = _text(first("FN"), 200)
    if not name:
        parts = [_text(p) for p in _split(first("N"), ";")] + ["", ""]
        name = f"{parts[1]} {parts[0]}".strip()[:200]
    company = _text(_split(first("ORG"), ";")[0], 200)
    emails = [e for e in (re.sub(r"^mailto:", "", _text(v, 320), flags=re.I) for v in _best(props, "EMAIL")) if "@" in e]
    is_company = any(p == "X-ABSHOWAS" and "COMPANY" in v.upper() for p, _, v in props)
    if not name or is_company:
        return None
    street = _split(first("ADR"), ";") + [""] * 7
    town = " ".join(p for p in (_text(street[5]), _text(street[3])) if p)
    address = ", ".join(p for p in (_text(street[2]), town, _text(street[6])) if p)
    return Card(name=name, title=_text(first("TITLE"), 200), email=emails[0] if emails else "", emails=emails,
                phone=re.sub(r"^tel:", "", _text(first("TEL"), 100), flags=re.I), address=address[:500], company=company)


# --------------------------------------------------------------------------- preview


_LEGAL = re.compile(r"\b(gmbh|ag|se|kg|kgaa|co|inc|ltd|llc|plc|corp|corporation|company|sa|bv|nv|spa|oy|ab)\b")


def _company_key(name: str) -> str:
    return " ".join(_LEGAL.sub(" ", normalize_name(name)).split())


class _Known:
    """The contacts and accounts in the database, looked up by e-mail, name and company."""

    def __init__(self, db: Session) -> None:
        self.by_email: Dict[str, List[Customer]] = {}
        self.by_name: Dict[str, List[Customer]] = {}
        self.by_company: Dict[str, List[Account]] = {}
        for c in db.query(Customer).order_by(Customer.id).all():
            if (c.email or "").strip():
                self.by_email.setdefault(c.email.strip().lower(), []).append(c)
            self.by_name.setdefault(normalize_name(c.name), []).append(c)
        for a in filter_active(db.query(Account).order_by(Account.id).all()):
            key = _company_key(a.name)
            if key:
                self.by_company.setdefault(key, []).append(a)

    def find(self, card: Card):
        """(customers, reason): one customer is a match, several are a question for the person."""
        for address in card.emails:
            hits = self.by_email.get(address.lower())
            if hits:
                return hits, "email"
        hits = self.by_name.get(normalize_name(card.name), [])
        return hits, "name" if hits else ""

    def account_for(self, card: Card) -> Optional[Account]:
        hits = self.by_company.get(_company_key(card.company), []) if card.company else []
        return hits[0] if len(hits) == 1 else None


def _row(index: int, card: Card, known: _Known) -> Dict[str, Any]:
    row: Dict[str, Any] = {"key": str(index), "name": card.name, "title": card.title, "email": card.email, "phone": card.phone,
                           "address": card.address, "company": card.company, "customer": None, "match": None, "fill": {}, "differs": {}, "account": None, "sure": True}
    hits, reason = known.find(card)
    active = filter_active(hits)
    if len(active) > 1:
        return {**row, "status": "unclear", "match": reason}
    if not active and hits:
        return {**row, "status": "archived", "match": reason, "customer": {"id": hits[0].id, "name": hits[0].name}}
    if not active:
        account = known.account_for(card)
        return {**row, "status": "new", "account": {"id": account.id, "name": account.name} if account else None}
    customer = active[0]
    fill, differs = {}, {}
    for name in FIELDS:
        new, old = getattr(card, name), (getattr(customer, name) or "").strip()
        if new and not old:
            fill[name] = new
        elif new and not _same(name, new, old, card):
            differs[name] = {"from": old, "to": new}
    sure = reason == "email" or "email" not in differs
    account = None if sure else known.account_for(card)  # for the choice "new contact"
    return {**row, "status": "update" if fill or differs else "same", "match": reason, "fill": fill, "differs": differs, "sure": sure,
            "account": {"id": account.id, "name": account.name} if account else None,
            "customer": {"id": customer.id, "name": customer.name}}


def _same(name: str, new: str, old: str, card: Card) -> bool:
    if name == "email":
        return old.lower() in {e.lower() for e in card.emails}
    if name == "phone":
        digits = lambda v: re.sub(r"^(00|0)", "", re.sub(r"\D", "", v))  # noqa: E731
        a, b = digits(new), digits(old)
        return a == b or (min(len(a), len(b)) >= 7 and (a.endswith(b) or b.endswith(a)))
    return " ".join(new.split()).casefold() == " ".join(old.split()).casefold()


def preview(db: Session, text: str) -> Dict[str, Any]:
    known = _Known(db)
    rows = [_row(i, card, known) for i, card in enumerate(parse_vcards(text))]
    counts = {status: sum(r["status"] == status for r in rows) for status in ("new", "update", "same", "unclear", "archived")}
    order = {"update": 0, "new": 1, "unclear": 2, "archived": 3, "same": 4}
    rows.sort(key=lambda r: (order[r["status"]], r["status"] == "new" and r["account"] is None, r["name"].casefold()))
    return {"contacts": rows, "counts": counts}


# --------------------------------------------------------------------------- apply


def _value(name: str, raw: Any) -> Optional[str]:
    return _text(str(raw or ""), FIELDS[name]) or None


@as_source("import")
def apply(db: Session, items: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Create or update the chosen contacts in one transaction. Running it again creates nothing twice."""
    created, updated, skipped = [], [], []
    known = _Known(db)
    accounts = {a.id: a for a in filter_active(db.query(Account).all())}
    for item in items:
        name = _text(str(item.get("name") or ""), 200)
        values = {f: _value(f, item.get(f)) for f in FIELDS}
        wanted = item.get("account_ids") or []
        missing = [i for i in wanted if i not in accounts]
        if missing:
            raise ContactsError(f"Account {missing[0]} does not exist or is archived.")
        if item.get("customer_id"):
            customer = db.get(Customer, item["customer_id"])
            if customer is None or customer.archived_at is not None:
                skipped.append({"name": name, "reason": "the contact no longer exists or is archived"})
                continue
            changes = {f: v for f, v in values.items() if v and v != getattr(customer, f)
                       and (not (getattr(customer, f) or "").strip() or f in (item.get("overwrite") or []))}
            for f, v in changes.items():
                setattr(customer, f, v)
            new_links = [accounts[i] for i in wanted if accounts[i] not in customer.accounts]
            customer.accounts.extend(new_links)
            (updated if changes or new_links else skipped).append(
                {"id": customer.id, "name": customer.name, "fields": sorted(changes)} if changes or new_links
                else {"name": customer.name, "reason": "nothing to change"})
            continue
        if not name:
            skipped.append({"name": "", "reason": "no name"})
            continue
        hits, reason = known.find(Card(name=name, email=values["email"] or "", emails=[values["email"]] if values["email"] else []))
        # the same name with another e-mail address is another person, and the preview offered it as a new contact
        if hits and (reason == "email" or not values["email"] or any(not (c.email or "").strip() for c in hits)):
            skipped.append({"name": name, "reason": "already there"})
            continue
        customer = Customer(name=name, **values)
        customer.accounts = [accounts[i] for i in dict.fromkeys(wanted)]
        db.add(customer)
        db.flush()
        known.by_name.setdefault(normalize_name(name), []).append(customer)
        if customer.email:
            known.by_email.setdefault(customer.email.lower(), []).append(customer)
        created.append({"id": customer.id, "name": customer.name})
    db.commit()
    return {"created": created, "updated": updated, "skipped": skipped}


# --------------------------------------------------------------------------- handover from the Mac app


class Inbox:
    """One text, in memory only, for ``ttl`` seconds."""

    def __init__(self, ttl: float = 1800) -> None:
        self.ttl, self._lock, self._text, self._until = ttl, threading.Lock(), None, 0.0

    def put(self, text: str) -> None:
        with self._lock:
            self._text, self._until = text, time.monotonic() + self.ttl

    def peek(self) -> Optional[str]:
        with self._lock:
            if self._text is not None and time.monotonic() > self._until:
                self._text = None
            return self._text

    def clear(self) -> None:
        with self._lock:
            self._text = None


inbox = Inbox()
