"""
Promises tracker
================

Finds every commitment in a note ("I will send the draft by Friday", "- [ ] **Chris**: Preise schicken",
the "Next steps / Nächste Schritte" section) so the user can review them in ONE card and create the
activities with one click. Nothing is saved here.

Sources, merged and de-duplicated:
    - ``checkbox``    open ``- [ ]`` lines (deterministic, owner from a ``**Name**:`` prefix)
    - ``next_steps``  bullets under a "Next steps / Nächste Schritte / To-do ..." heading (deterministic)
    - ``ai``          the chat model (feature id ``activity_draft``), asked for all commitments as JSON

Each promise has an owner side (``ours`` = somebody on our team owes it, ``customer`` = they owe it),
the owner matched to a person (account team) or a customer contact of the account, a due date resolved
from German / English phrases relative to the note date, and a short source quote. Promises that already
exist as an activity linked to the note (fuzzy title match) are left out.

Sensitive notes are refused by the callers (the text never goes to the model from here).
"""
from __future__ import annotations

import json
import logging
import re
import unicodedata
from datetime import date, datetime, timedelta
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional

from app.services.text_generation import complete

logger = logging.getLogger(__name__)

FEATURE_ID = "activity_draft"  # shared with "activity from note"; no separate routing id
MAX_CONTENT_CHARS = 6000
MAX_TEXT_CHARS = 160
MAX_QUOTE_CHARS = 200
MAX_PROMISES = 30

PROMISES_PROMPT = """You find ALL commitments (promises, to-dos, next steps, agreed actions) in a note.
The note may be German or English. Write "text" and "source_quote" in the SAME LANGUAGE as the note.
Today is {today}. The note is dated {note_date}. Resolve relative dates ("bis Freitag", "next week", "morgen",
"Ende des Monats", "by 15.12.") relative to the NOTE date and answer as YYYY-MM-DD, otherwise null.

Reply with ONLY a JSON array, no markdown. Every element has exactly these keys:
- "text": the commitment as a short imperative to-do, max 100 characters
- "owner_side": "ours" if somebody on our side (we, I, our team, a colleague) has to do it, "customer" if the customer side owes it
- "owner_name": the name of the person who owes it, or null
- "due_date": YYYY-MM-DD or null
- "source_quote": the short original phrase from the note (max 120 characters)

Only real commitments that someone still has to do. No summaries, no facts, no wishes without an owner. If there are none reply [].
Known people on our side: {people}
Known customer contacts: {customers}

Note title: {title}
Note content:
{content}"""

_NEXT_STEPS_HEADING = re.compile(
    r"^\s{0,3}(?:#{1,6}\s*|\*\*|__)?\s*(?:next\s*steps?|n[aä]chste\s*schritte?|action\s*items?|actions?|to-?dos?|"
    r"aufgaben|massnahmen|maßnahmen|offene\s*punkte|follow-?\s*ups?|vereinbarungen)\s*(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?\s*$",
    re.IGNORECASE,
)
_HEADING = re.compile(r"^\s{0,3}#{1,6}\s+\S")
_CHECKBOX = re.compile(r"^\s*[-*+]\s*\[( |x|X)\]\s+(.*\S)\s*$")
_BULLET = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+(?!\[)(.*\S)\s*$")
_OWNER_PREFIX = re.compile(r"^\*\*([^*]{2,60})\*\*\s*[:\-–—]\s*(.+)$")
_OWNER_PREFIX_PLAIN = re.compile(r"^([A-ZÄÖÜ][\w.'’-]+(?:\s+[A-ZÄÖÜ][\w.'’-]+){0,2})\s*:\s+(.+)$")

_WEEKDAYS = {
    "montag": 0, "monday": 0, "dienstag": 1, "tuesday": 1, "mittwoch": 2, "wednesday": 2, 
    "donnerstag": 3, "thursday": 3, "freitag": 4, "friday": 4, "samstag": 5, "saturday": 5,
    "sonntag": 6, "sunday": 6,
}


def fold(text: str) -> str:
    """Lowercase, accent-free, German umlauts transliterated, for fuzzy comparison."""
    lowered = (text or "").casefold().replace("ß", "ss")
    lowered = lowered.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue")
    return "".join(ch for ch in unicodedata.normalize("NFKD", lowered) if not unicodedata.combining(ch))


def _strip_md(text: str) -> str:
    text = re.sub(r"\*\*|__|`", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


# ----------------------------------------------------------------------------- dates


def resolve_due_date(text: str, base: date) -> Optional[date]:
    """Find a due date in ``text`` relative to ``base`` (the note date). Handles dd.mm.[yyyy], ISO, "bis Freitag",
    "next Monday", "morgen / tomorrow", "übermorgen". Returns None when nothing is named."""
    t = fold(text)
    m = re.search(r"\b(\d{4})-(\d{2})-(\d{2})\b", t)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    m = re.search(r"\b(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}|\d{2}))?(?!\d)", t)
    if m:
        day, month = int(m.group(1)), int(m.group(2))
        year_s = m.group(3)
        try:
            if year_s:
                year = int(year_s) + (2000 if len(year_s) == 2 else 0)
                return date(year, month, day)
            candidate = date(base.year, month, day)
            return candidate if candidate >= base else date(base.year + 1, month, day)
        except ValueError:
            return None
    if re.search(r"\bubermorgen\b|\bday after tomorrow\b", t):
        return base + timedelta(days=2)
    if re.search(r"\bmorgen\b(?!\s*(frueh|fruh|abend|mittag))|\btomorrow\b", t):
        return base + timedelta(days=1)
    m = re.search(r"\b(bis|am|by|until|before|on|spaetestens|naechste[nrs]?|next|kommende[nrs]?)\s+(?:(?:bis|am)\s+)?([a-z]{5,10})\b", t)
    if m and m.group(2) in _WEEKDAYS:
        idx = _WEEKDAYS[m.group(2)]
        ahead = (idx - base.weekday()) % 7 or 7
        if m.group(1).startswith(("naechste", "next", "kommende")) and ahead < 7 - base.weekday():
            ahead += 7
        return base + timedelta(days=ahead)
    if re.search(r"\b(ende|end of)\s+(der\s+|the\s+)?(woche|week)\b", t):
        return base + timedelta(days=(4 - base.weekday()) % 7)
    if re.search(r"\b(naechste woche|next week)\b", t):
        return base + timedelta(days=7 - base.weekday())
    return None


def _valid_date(value: Any, today: date) -> Optional[date]:
    parsed: Optional[date] = None
    if isinstance(value, str):
        try:
            parsed = datetime.strptime(value.strip()[:10], "%Y-%m-%d").date()
        except ValueError:
            return None
    return parsed if parsed and parsed >= today else None


# ----------------------------------------------------------------------------- deterministic parsing


def _split_owner(text: str) -> tuple[Optional[str], str]:
    cleaned = text.strip()
    m = _OWNER_PREFIX.match(cleaned) or _OWNER_PREFIX_PLAIN.match(cleaned)
    if m:
        return _strip_md(m.group(1)), m.group(2).strip()
    return None, cleaned


def parse_structured_lines(content: str, base: date) -> List[Dict[str, Any]]:
    """Open checkboxes and bullets under a next-steps heading. Ticked boxes are done and skipped."""
    found: List[Dict[str, Any]] = []
    in_steps = False
    for raw in (content or "").splitlines():
        line = raw.rstrip()
        if _NEXT_STEPS_HEADING.match(line):
            in_steps = True
            continue
        if _HEADING.match(line) or (in_steps and re.match(r"^\s*\*\*[^*]+\*\*\s*:?\s*$", line)):
            in_steps = False
        box = _CHECKBOX.match(line)
        source = None
        body = None
        if box:
            if box.group(1).lower() == "x":
                continue
            source, body = "checkbox", box.group(2)
        elif in_steps:
            bullet = _BULLET.match(line)
            if bullet:
                source, body = "next_steps", bullet.group(1)
        if not body:
            continue
        owner, text = _split_owner(body)
        text = _strip_md(text)
        if len(text) < 3:
            continue
        due = resolve_due_date(text, base)
        found.append({
            "text": text[:MAX_TEXT_CHARS],
            "owner_side": None,
            "owner_name": owner,
            "due_date": due.isoformat() if due else None,
            "source_quote": _strip_md(body)[:MAX_QUOTE_CHARS],
            "source": source,
        })
    return found


def has_promise_signals(content: str) -> bool:
    """Cheap check (no model): the note has open checkboxes or a next-steps section with bullets."""
    return bool(parse_structured_lines(content or "", date.today()))


# ----------------------------------------------------------------------------- model


def _parse_json_array(text: str) -> List[Dict[str, Any]]:
    if not text:
        return []
    match = re.search(r"\[.*\]", text, re.DOTALL)
    if not match:
        return []
    try:
        data = json.loads(match.group(0))
    except (ValueError, TypeError):
        return []
    return [d for d in data if isinstance(d, dict)] if isinstance(data, list) else []


def _ask_model(note, people: List[str], customers: List[str], base: date, today: date) -> List[Dict[str, Any]]:
    prompt = PROMISES_PROMPT.format(
        today=today.isoformat(),
        note_date=base.isoformat(),
        people=", ".join(people[:25]) or "(none)",
        customers=", ".join(customers[:25]) or "(none)",
        title=note.title,
        content=(note.content or "")[:MAX_CONTENT_CHARS] or "(empty)",
    )
    rows: List[Dict[str, Any]] = []
    for item in _parse_json_array(complete(prompt, feature=FEATURE_ID)):
        text = _strip_md(str(item.get("text") or ""))
        if len(text) < 3:
            continue
        side = str(item.get("owner_side") or "").strip().lower()
        owner = str(item.get("owner_name") or "").strip() or None
        quote = _strip_md(str(item.get("source_quote") or ""))
        due = _valid_date(item.get("due_date"), today) or resolve_due_date(f"{quote} {text}", base)
        rows.append({
            "text": text[:MAX_TEXT_CHARS],
            "owner_side": side if side in ("ours", "customer") else None,
            "owner_name": owner if owner and owner.lower() not in ("null", "none", "unknown") else None,
            "due_date": due.isoformat() if due and due >= today else None,
            "source_quote": quote[:MAX_QUOTE_CHARS],
            "source": "ai",
        })
    return rows


# ----------------------------------------------------------------------------- matching and merging


def _similar(a: str, b: str) -> bool:
    fa, fb = fold(a), fold(b)
    if not fa or not fb:
        return False
    if fa == fb or (min(len(fa), len(fb)) >= 12 and (fa in fb or fb in fa)):
        return True
    ta, tb = set(re.findall(r"\w{3,}", fa)), set(re.findall(r"\w{3,}", fb))
    overlap = len(ta & tb) / max(1, min(len(ta), len(tb))) if ta and tb else 0
    return SequenceMatcher(None, fa, fb).ratio() >= 0.72 or (overlap >= 0.8 and min(len(ta), len(tb)) >= 3)


def match_owner(name: Optional[str], people: list, customers: list) -> Dict[str, Optional[int]]:
    """Match a name to exactly one person (our side) or customer contact. Unique full-name, then unique
    first-or-last-name token match; ambiguous or unknown stays unmatched."""
    result: Dict[str, Optional[int]] = {"person_id": None, "customer_id": None}
    if not name:
        return result
    wanted = fold(name).strip()
    wanted_tokens = set(re.findall(r"\w{2,}", wanted))
    if not wanted_tokens:
        return result

    def pick(rows: list) -> Optional[int]:
        exact = [r for r in rows if fold(r.name).strip() == wanted]
        if len(exact) == 1:
            return exact[0].id
        loose = [r for r in rows if wanted_tokens & set(re.findall(r"\w{2,}", fold(r.name)))
                 and wanted_tokens <= set(re.findall(r"\w{2,}", fold(r.name)))]
        return loose[0].id if len(loose) == 1 else None

    person = pick(people)
    customer = pick(customers)
    if person and not customer:
        result["person_id"] = person
    elif customer and not person:
        result["customer_id"] = customer
    return result


def _existing_titles(db, note) -> List[str]:
    from app.models.action_item import ActionItem, ActionItemNote

    rows = (
        db.query(ActionItem.title)
        .join(ActionItemNote, ActionItemNote.action_item_id == ActionItem.id)
        .filter(ActionItemNote.note_id == note.id)
        .all()
    )
    return [r[0] for r in rows if r[0]]


def find_promises(db, note, today: Optional[date] = None, use_model: bool = True) -> Dict[str, Any]:
    """Return the review list for ``note``. Never saves anything. The caller refuses sensitive notes."""
    today = today or date.today()
    base = note.due_date if isinstance(note.due_date, date) else today
    content = note.content or ""

    account = note.account
    people = list(getattr(account, "assigned_persons", None) or [])
    customers = list(getattr(account, "assigned_customers", None) or [])
    # people attached to the note itself count even when they are not on the account team
    seen_p = {p.id for p in people}
    people += [a.person for a in note.assignments if a.person and a.person.id not in seen_p]
    seen_c = {c.id for c in customers}
    customers += [c for c in note.assigned_customers if c.id not in seen_c]

    candidates = parse_structured_lines(content, base)
    ai_used = False
    ai_error: Optional[str] = None
    from app.services.ai_switch import ai_enabled

    if use_model and content.strip() and not ai_enabled():  # AI switched off (#94): the deterministic part only
        ai_error = "AI is switched off; only checkboxes and next steps were read."
    elif use_model and content.strip():
        try:
            candidates += _ask_model(note, [p.name for p in people], [c.name for c in customers], base, today)
            ai_used = True
        except Exception as exc:  # model down: the deterministic part still works
            logger.warning("Promise search without the model: %s", exc)
            ai_error = "The AI model is not available; only checkboxes and next steps were read."

    existing = _existing_titles(db, note)
    merged: List[Dict[str, Any]] = []
    skipped = 0
    for cand in candidates:
        if any(_similar(cand["text"], e) for e in existing):
            skipped += 1
            continue
        dup = next((m for m in merged if _similar(m["text"], cand["text"])), None)
        if dup:  # keep the deterministic row, fill gaps from the other
            for key in ("owner_name", "owner_side", "due_date"):
                dup[key] = dup[key] or cand[key]
            continue
        merged.append(cand)

    out: List[Dict[str, Any]] = []
    for cand in merged[:MAX_PROMISES]:
        owner = match_owner(cand["owner_name"], people, customers)
        side = cand["owner_side"]
        if owner["customer_id"]:
            side = "customer"
        elif owner["person_id"]:
            side = "ours"
        out.append({
            "text": cand["text"],
            "owner_side": side or "ours",
            "owner_name": cand["owner_name"],
            "person_id": owner["person_id"],
            "customer_id": owner["customer_id"],
            "due_date": cand["due_date"],
            "source_quote": cand["source_quote"],
            "source": cand["source"],
        })
    return {
        "note_id": note.id,
        "account_id": note.account_id,
        "promises": out,
        "already_tracked": skipped,
        "ai_used": ai_used,
        "ai_error": ai_error,
        "people": [{"id": p.id, "name": p.name} for p in people],
        "customers": [{"id": c.id, "name": c.name} for c in customers],
    }
