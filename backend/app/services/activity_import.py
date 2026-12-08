"""
Pasted activities (JSON) -> activity notes on their accounts
=============================================================

The format is the PreSales Loop ledger entry, so the same JSON works from Copilot, Bob Shell, a colleague or by hand:

    [{"date": "2026-10-14", "account": "Acme Motors", "type": "workshop", "outcome": "next_step",
      "role": "lead", "title": "CDC workshop with the FIS team", "notes": "PoC scope agreed",
      "next_step": "Kim sends the source tables", "due": "2026-10-24"}]

Required: date (YYYY-MM-DD), account, title. Accounts are matched to existing Bublex accounts and never created.

Other shapes are read too, and the preview says what was assumed: a weekly summary such as
{"period": {"start", "end"}, "activities": [{"type", "title", "status"}], "open_followups": ["..."]} gives each
entry the period's end as date (never after today), the account named in its title (else General Activities),
a ledger type for common other types ("customer_account", "sales_play", "campaign"...), an outcome from a
free-text "status", and turns each open follow-up into an open activity. Keys it does not use are listed.
Each entry becomes one note "<date> · <title>" (tags presales-activity, type, outcome) that ends with a
"Source: activity · <key>" line; the key is made from date, account and title, so pasting the same entry again
updates it instead of adding a copy. An entry with "next_step" and "due" also gets an activity with that date.
"""
from __future__ import annotations

from app.services.entity_history import as_source
import hashlib
import json
import re
from typing import Any, Dict, List, Optional, Tuple

from app.services.personal_sources import match_account

TYPES = ["discovery", "workshop", "demo", "poc", "deal", "event", "outreach", "request", "asset", "enablement", "feedback", "internal"]
OUTCOMES = ["open", "held", "next_step", "qualified", "disqualified", "accepted", "built", "done", "won", "lost", "stopped"]
ROLES = ["lead", "support", "speaker", "organiser", "co-host", "attendee"]
MEETING = {"discovery": "customer", "workshop": "customer", "demo": "customer", "poc": "customer", "deal": "customer",
           "outreach": "email", "event": "generic"}


# other words for the ledger's types and outcomes, as other tools write them
TYPE_SYNONYMS = {"customer_account": "discovery", "customer": "discovery", "meeting": "discovery", "call": "discovery",
                 "sales_play": "enablement", "training": "enablement", "campaign": "outreach", "webinar": "event",
                 "conference": "event", "initiative": "internal", "calendar": "internal", "focus": "internal",
                 "proof_of_concept": "poc", "opportunity": "deal", "followup": "request", "follow_up": "request"}
STATUS_OUTCOMES = [(r"\b(won|closed won)\b", "won"), (r"\b(lost|closed lost)\b", "lost"),
                   (r"\b(cancel+ed|stopped|dropped|dead)\b", "stopped"), (r"\bdisqualified\b", "disqualified"),
                   (r"\bqualified\b", "qualified"), (r"follow[- ]?up (defined|agreed)|next step", "next_step"),
                   (r"\b(completed|done|finished)\b", "done"), (r"\b(held|attended|took place|delivered)\b", "held"),
                   (r"\b(approved|accepted)\b", "accepted"), (r"\b(built|created|published)\b", "built"),
                   (r"\b(active|in progress|started|planned|preparation|open|ongoing|pending)\b", "open")]
LIST_KEYS = ("entries", "activities", "seed", "items")
UPDATE_KEYS = ("updates",)  # changes to earlier activities (PreSales Loop extractor): imported as "Update: ..." notes
FOLLOWUP_KEYS = ("open_followups", "followups", "follow_ups", "next_steps", "todos", "to_dos")
USED_KEYS = set(LIST_KEYS) | set(UPDATE_KEYS) | set(FOLLOWUP_KEYS) | {"date", "account", "period", "week"}


def _document_date(doc: Dict[str, Any], today: str) -> Tuple[str, str]:
    """(date, where it comes from) for entries without their own date: the document's date or the end of its
    period, never after today."""
    period = doc.get("period") if isinstance(doc.get("period"), dict) else {}
    for value, label in ((doc.get("date"), "the document date"), (period.get("end"), "the end of the period"),
                         (period.get("start"), "the start of the period")):
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(value or "")):
            return min(str(value), today), label
    return "", ""


def normalize(data: Any, today: str = "") -> Tuple[List[Dict[str, Any]], List[str]]:
    """Entries in the ledger format from the shapes other tools write, each with ``_assumed`` notes for the
    preview, plus the keys that were not used."""
    from datetime import date

    today = today or date.today().isoformat()
    if isinstance(data, list):
        doc, items, followups = {}, data, []
    elif isinstance(data, dict):
        doc = data
        items = next((data[k] for k in LIST_KEYS if isinstance(data.get(k), list)), None)
        updates = [dict(u, title=f"Update: {u.get('title') or u.get('summary') or u.get('id') or ''}".strip())
                   for k in UPDATE_KEYS for u in (data.get(k) or []) if isinstance(u, dict)]
        if updates:
            items = list(items or []) + updates
        followups = [f for k in FOLLOWUP_KEYS for f in (data.get(k) or []) if isinstance(data.get(k), list)]
        if items is None:
            items = [] if followups else [data]
    else:
        return [], []
    doc_date, date_from = _document_date(doc, today) if doc else ("", "")
    entries = []
    for raw in list(items) + [{"title": f, "_followup": True} if isinstance(f, str) else dict(f, _followup=True) for f in followups]:
        if not isinstance(raw, dict):
            continue
        e, assumed = dict(raw), []
        if not e.get("date") and doc_date:
            e["date"] = doc_date
            assumed.append(f"date {doc_date} from {date_from}")
        if not e.get("account") and doc.get("account"):
            e["account"] = doc["account"]
        t = str(e.get("type") or "").strip().lower().replace("-", "_").replace(" ", "_")
        if t and t not in TYPES and t in TYPE_SYNONYMS:
            e["type"] = TYPE_SYNONYMS[t]
            assumed.append(f"type {raw.get('type')!r} read as {e['type']}")
        if not e.get("outcome"):
            status = str(e.get("status") or "")
            hit = next((o for pattern, o in STATUS_OUTCOMES if re.search(pattern, status, re.I)), None)
            if e.get("_followup"):
                e["outcome"] = "open"
            elif hit:
                e["outcome"] = hit
                assumed.append(f"outcome {hit} from status {status!r}")
        if e.get("status") and not e.get("notes"):
            e["notes"] = f"Status: {e['status']}"
        if assumed:
            e["_assumed"] = assumed
        entries.append(e)
    ignored = [] if (not doc or items == [doc]) else sorted(k for k in doc if k not in USED_KEYS)
    return entries, ignored


def parse(text: str) -> Tuple[List[Dict[str, Any]], str]:
    """The pasted text as a list of ledger entries (see ``parse_document``)."""
    entries, error, _ = parse_document(text)
    return entries, error


DASHBOARD_MARKER = re.compile(r"json for (the )?dashboard", re.I)


def extract_json(text: str) -> Optional[Any]:
    """The JSON inside an assistant's reply: after a "JSON for dashboard" line if there is one, then a ```json
    block, then the first {...} or [...] that parses (the readable part before it may contain brackets too)."""
    text = text or ""
    m = DASHBOARD_MARKER.search(text)
    tails = [text[m.end():]] if m else []
    tails += re.findall(r"```(?:json)?\s*(.*?)```", text, re.S) + [text]
    decoder = json.JSONDecoder()
    for tail in tails:
        tail = tail.strip().strip("`")
        for i, ch in enumerate(tail):
            if ch in "[{":
                try:
                    value, _ = decoder.raw_decode(tail[i:])
                except ValueError:
                    continue
                if isinstance(value, (list, dict)) and value != [] or (m and value == []):
                    return value
    return None


def parse_document(text: str) -> Tuple[List[Dict[str, Any]], str, List[str]]:
    """The pasted text as a list of entries, an error, and the top-level keys that were not used. Accepts a JSON
    list, a single object, {"entries": [...]}, other tools' summaries (see ``normalize``) and a ```json fenced
    block, as chat assistants often answer that way."""
    raw = (text or "").strip()
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        data = extract_json(raw)  # a whole reply: readable summary, then the JSON
        if data is None:
            return [], f"Not valid JSON: {exc.msg} (line {exc.lineno}, column {exc.colno}).", []
    if isinstance(data, list) and not all(isinstance(x, dict) for x in data):
        return [], "Expected a list of objects, one per activity.", []
    if not isinstance(data, (list, dict)):
        return [], "Expected a list of objects, one per activity.", []
    entries, ignored = normalize(data)
    return entries, "", ignored


def key(entry: Dict[str, Any]) -> str:
    base = f"{entry.get('date', '')}|{(entry.get('account') or '').strip().lower()}|{(entry.get('title') or '').strip().lower()}"
    return hashlib.sha1(base.encode("utf-8")).hexdigest()[:12]


def check(entry: Dict[str, Any]) -> List[str]:
    """Problems that stop an entry from being imported (unknown type/outcome only warn: they are kept as given)."""
    problems = []
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(entry.get("date") or "")):
        problems.append("date must be YYYY-MM-DD")
    if not str(entry.get("account") or "").strip():
        problems.append("account is missing")
    if not str(entry.get("title") or "").strip():
        problems.append("title is missing")
    if entry.get("due") and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(entry["due"])):
        problems.append("due must be YYYY-MM-DD")
    return problems


def warnings(entry: Dict[str, Any]) -> List[str]:
    out = []
    if entry.get("type") and entry["type"] not in TYPES:
        out.append(f"unknown type {entry['type']!r}")
    if entry.get("outcome") and entry["outcome"] not in OUTCOMES:
        out.append(f"unknown outcome {entry['outcome']!r}")
    return out


def note_body(entry: Dict[str, Any]) -> str:
    facts = " · ".join(x for x in (entry.get("type"), entry.get("outcome"), entry.get("role") and f"my role: {entry['role']}") if x)
    parts = [str(entry.get("notes") or "").strip()]
    if entry.get("next_step"):
        parts.append(f"Next step: {entry['next_step']}" + (f" (due {entry['due']})" if entry.get("due") else ""))
    if facts:
        parts.append(facts)
    return "\n\n".join(p for p in parts if p)


ACTIVITY_MARKERS = set(LIST_KEYS) | set(FOLLOWUP_KEYS)


def activities_json(text: str) -> Optional[str]:
    """The activities JSON inside a text (an e-mail body, a .json or .txt file, a whole assistant reply), or None
    when there is none: an activities list or ledger-style entries."""
    data = extract_json(text or "")
    if isinstance(data, dict):
        return json.dumps(data) if (ACTIVITY_MARKERS | set(UPDATE_KEYS)) & set(data) else None
    if isinstance(data, list) and data and all(isinstance(r, dict) and r.get("title") and (r.get("date") or r.get("account")) for r in data):
        return json.dumps(data)
    return None


def guess_account(title: str, accounts: List[Any], config: Dict[str, Any]) -> Any:
    """The account a title names: by a Bublex account name, or by a name the sources use for it ("Acme" in
    ``account_map`` -> Acme Motors), with the configured aliases."""
    by_id = {a.id: a for a in accounts}
    names = [(a.name, a) for a in accounts]
    names += [(k, by_id[int(v)]) for k, v in (config.get("account_map") or {}).items()
              if isinstance(v, int) and v in by_id and not str(k).startswith("acct-")]
    hit = match_account(title, names, config.get("account_aliases"), name_of=lambda n: n[0])
    return hit[1] if hit else None


@as_source("import")
def run_import(db, text: str, dry_run: bool = True, config: Dict[str, Any] = None) -> Dict[str, Any]:
    """Preview (dry_run) or import pasted activities. A real import holds the sync lock (raises SyncBusy)."""
    from app.services.personal_sources_sync import SYNC_LOCK, Sync, SyncBusy

    entries, error, ignored = parse_document(text)
    if error:
        return {"ok": False, "error": error, "rows": []}
    if not dry_run and not SYNC_LOCK.acquire(blocking=False):
        raise SyncBusy("A sync is running. Try again when it has finished.")
    try:
        return dict(_import(db, entries, dry_run, config or {}), ignored=ignored)
    finally:
        if not dry_run:
            SYNC_LOCK.release()


def _import(db, entries: List[Dict[str, Any]], dry_run: bool, config: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.personal_sources_sync import Sync

    sync = Sync(db, config, dry_run)
    rows = []
    for e in entries:
        assumed = list(e.get("_assumed") or [])
        acc, matched = None, None
        if not str(e.get("account") or "").strip() and str(e.get("title") or "").strip():
            # no account: the one the title names ("Acme Digital Twin" -> Acme Motors), else General Activities
            acc = guess_account(str(e["title"]), sync.accounts, config)
            if acc:
                assumed.append(f"account {acc.name} from the title")
            else:
                acc = sync.default_account()  # None only in a preview before the account exists
                matched = acc.name if acc else "General Activities (created on import)"
                assumed.append("no account named: General Activities")
            e["account"] = acc.name if acc else "General Activities"
        problems = check(e)
        if not problems and acc is None and matched is None:
            acc = sync.account_for(str(e["account"]).strip(), str(e["account"]).strip())
            if not acc:
                problems.append(f"no Bublex account matches {e['account']!r}")
        row = {"date": e.get("date"), "account": e.get("account"), "matched": acc.name if acc else matched,
               "type": e.get("type"), "outcome": e.get("outcome"), "title": e.get("title"),
               "problems": problems, "warnings": assumed + warnings(e)}
        rows.append(row)
        if problems or acc is None:  # acc is None only in a preview that would create General Activities
            continue
        k = key(e)
        if e.get("_followup"):  # an open follow-up is something to do, not something that happened
            sync.activity("activity", f"followup {k}", acc, str(e["title"]).strip()[:200], f"Follow-up from the summary of {e['date']}.",
                          due=e.get("due"))
            continue
        tags = ["presales-activity"] + [t for t in (e.get("type"), e.get("outcome")) if t]
        sync.note("activity", k, acc, f"{e['date']} · {str(e['title']).strip()[:150]}", note_body(e), tags,
                  meeting_type=MEETING.get(e.get("type"), "internal"), note_date=e["date"])
        if e.get("next_step") and e.get("due"):
            sync.activity("activity", f"next {k}", acc, str(e["next_step"])[:200], f"Next step from the activity {e['date']} · {e['title']}.",
                          due=e["due"])
    if dry_run:
        db.rollback()
    else:
        sync.state.save()
    return {"ok": True, "dry_run": dry_run, "rows": rows, "errors": sync.report["errors"], "created": sync.report["created"], "updated": sync.report["updated"],
            "imported": sum(1 for r in rows if not r["problems"]), "rejected": sum(1 for r in rows if r["problems"])}
