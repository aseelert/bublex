"""
Account brief ("before I meet them")
====================================

    POST /api/accounts/{account_id}/brief[?refresh=1]   one page: facts from the data plus a model-written situation,
                                                       three questions to ask and three watch-outs

The facts are collected without the model (deterministic): the last 3 notes (never sensitive or archived ones), open
activities split into "we owe" (an internal person is on them, or no customer contact) and "they owe" (a customer
contact and no internal person), the open pipeline and the stale opportunities (threshold
``stale_opportunity_days`` of Settings → Activities), and the key people (account team with roles, customer contacts
with titles). Plays are added when the personal sources feature has them. The model (text generation feature
``account_brief``, local Ollama unless routed elsewhere) then writes ``text``: ``situation``, ``questions[]``,
``risks[]``, in the language of most notes. If the model fails the facts are still returned with ``text: null`` and
``error``. The last brief per account is cached in memory for 30 minutes (``refresh=1`` skips the cache). Nothing is
stored in the database.

Response: ``{account_id, account_name, facts, text, error, model, generated_at, cached}``
"""
from __future__ import annotations

import json
import logging
import re
import time
from datetime import date, datetime, timezone
from typing import Any, Callable, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem as ActionItemModel
from app.models.note import Note as NoteModel
from app.models.opportunity import Opportunity as OpportunityModel
from app.services import ai_activity

logger = logging.getLogger(__name__)
router = APIRouter()

FEATURE = "account_brief"
CACHE_SECONDS = 30 * 60
EXCERPT_CHARS = 280
_cache: Dict[int, Dict[str, Any]] = {}

_GERMAN = {"der", "die", "das", "und", "nicht", "ist", "mit", "für", "wir", "ich", "ein", "eine", "auf", "zu", "den", "dem", "von", "sie", "haben", "wird", "bei", "auch", "noch", "aber", "kunde", "termin"}
_ENGLISH = {"the", "and", "is", "with", "for", "we", "of", "to", "a", "an", "on", "that", "have", "will", "customer", "meeting", "not", "this", "are", "was", "also"}


def _de(d: Optional[date]) -> Optional[str]:
    return d.strftime("%d.%m.%Y") if d else None


def _plain(text: Optional[str]) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[#*_>`\[\]]", "", text or "")).strip()


def detect_language(texts: List[str]) -> str:
    """'German' or 'English' by counting common words in the notes (German wins ties: the owner's notes are mostly German)."""
    words = re.findall(r"[a-zäöüß]+", " ".join(texts).lower())
    de = sum(1 for w in words if w in _GERMAN)
    en = sum(1 for w in words if w in _ENGLISH)
    return "English" if en > de else "German"


def _status(item: ActionItemModel) -> str:
    return item.status.value if hasattr(item.status, "value") else str(item.status)


def collect_facts(db: Session, account: AccountModel) -> Dict[str, Any]:
    """Everything the brief says without the model. Sensitive and archived notes are not read at all."""
    from app.api.opportunities import is_stale
    from app.services import notifications

    today = date.today()
    notes = (db.query(NoteModel).filter(NoteModel.account_id == account.id, NoteModel.is_archived.is_(False),
                                        NoteModel.is_sensitive.is_(False))
             .order_by(NoteModel.updated_at.desc(), NoteModel.id.desc()).limit(40).all())
    notes.sort(key=lambda n: (n.due_date or (n.created_at.date() if n.created_at else date.min)), reverse=True)
    last_notes = [{"id": n.id, "title": n.title, "date": _de(n.due_date or (n.created_at.date() if n.created_at else None)),
                   "meeting_type": n.meeting_type, "excerpt": _plain(n.content)[:EXCERPT_CHARS]} for n in notes[:3]]

    items = (db.query(ActionItemModel).filter(ActionItemModel.account_id == account.id, ActionItemModel.is_archived.is_(False)).all())
    open_items = [i for i in items if _status(i) in ("open", "in_progress")]
    open_items.sort(key=lambda i: (i.due_date is None, i.due_date or date.max, i.id))
    we_owe: List[Dict[str, Any]] = []
    they_owe: List[Dict[str, Any]] = []
    for i in open_items:
        theirs = bool(i.assigned_customers) and not i.person_assignments
        row = {"id": i.id, "title": i.title, "due": _de(i.due_date), "overdue": bool(i.due_date and i.due_date < today),
               "who": [c.name for c in i.assigned_customers] if theirs else [a.person.name for a in i.person_assignments if a.person]}
        (they_owe if theirs else we_owe).append(row)

    stale_days = notifications.get_thresholds(db)["stale_opportunity_days"]
    opps = db.query(OpportunityModel).filter(OpportunityModel.account_id == account.id, OpportunityModel.archived.is_(False),
                                             OpportunityModel.stage.isnot(None), OpportunityModel.stage != "closed").all()
    open_pipeline: List[Dict[str, Any]] = []
    totals: Dict[str, float] = {}
    for o in opps:
        stale = is_stale({"last_checked": o.last_checked.isoformat() if o.last_checked else None}, stale_days)
        open_pipeline.append({"id": o.id, "title": o.title, "stage": o.stage, "amount": o.amount, "currency": o.currency or "EUR",
                              "last_checked": _de(o.last_checked), "stale": stale})
        if o.amount is not None:
            totals[o.currency or "EUR"] = totals.get(o.currency or "EUR", 0) + o.amount

    facts: Dict[str, Any] = {
        "last_notes": last_notes,
        "activities": {"we_owe": we_owe, "they_owe": they_owe, "overdue": sum(1 for r in we_owe + they_owe if r["overdue"])},
        "pipeline": {"open": open_pipeline, "open_total": totals, "stale": [o for o in open_pipeline if o["stale"]], "stale_days": stale_days},
        "people": {"team": [{"name": p.name, "role": p.role.name if p.role else None} for p in account.assigned_persons],
                   "customers": [{"name": c.name, "title": c.title} for c in account.assigned_customers]},
        "plays": _plays(db, account),
        "language": detect_language([f"{n.title} {n.content or ''}" for n in notes[:10]]),
    }
    return facts


def _plays(db: Session, account: AccountModel) -> List[Dict[str, Any]]:
    """The account's top plays when the personal sources feature is on; any problem there just means no plays."""
    try:
        from app.api import personal_sources
        from app.features import is_enabled

        if not is_enabled(db, personal_sources.FLAG):
            return []
        data = personal_sources.account_overview(db, account)
        return [{"play": p.get("play"), "raised": bool(p.get("raised")), "mentions": p.get("mentions", 0), "next_step": p.get("next_step")}
                for p in (data.get("plays") or [])[:3]]
    except Exception as exc:  # optional extra, never blocks the brief
        logger.info("brief: plays not available: %s", exc)
        return []


def _facts_text(account: AccountModel, facts: Dict[str, Any]) -> str:
    lines = [f"Account: {account.name}", "", "Last notes:"]
    lines += [f"- {n['date']} {n['title']}: {n['excerpt']}" for n in facts["last_notes"]] or ["- none"]
    a = facts["activities"]
    lines += ["", "We owe (open activities):"] + [f"- {r['title']} (due {r['due'] or 'no date'}{', OVERDUE' if r['overdue'] else ''})" for r in a["we_owe"][:8]]
    lines += ["", "They owe (open activities with the customer):"] + [f"- {r['title']} (due {r['due'] or 'no date'}; {', '.join(r['who'])})" for r in a["they_owe"][:8]]
    p = facts["pipeline"]
    lines += ["", f"Open pipeline ({len(p['open'])} entries), stale = not checked for {p['stale_days']} days:"]
    lines += [f"- {o['title']} [{o['stage']}] {o['currency']} {o['amount'] or '?'}{' STALE' if o['stale'] else ''}" for o in p["open"][:8]]
    lines += ["", "Our team: " + (", ".join(f"{t['name']} ({t['role'] or 'no role'})" for t in facts["people"]["team"]) or "none")]
    lines += ["Customer contacts: " + (", ".join(f"{c['name']} ({c['title'] or 'no title'})" for c in facts["people"]["customers"]) or "none")]
    if facts["plays"]:
        lines += ["Plays: " + "; ".join(f"{x['play']} ({'raised' if x['raised'] else 'not raised yet'})" for x in facts["plays"])]
    return "\n".join(lines)


def build_prompt(account: AccountModel, facts: Dict[str, Any]) -> str:
    lang = facts["language"]
    return (
        f"You prepare a seller for a meeting with the customer account below. Use ONLY the facts given; do not invent names, "
        f"numbers or dates. Answer in {lang}.\n\n{_facts_text(account, facts)}\n\n"
        "Reply with JSON only, no other text, in this shape:\n"
        '{"situation": "exactly 3 sentences on where things stand", "questions": ["3 concrete questions to ask in the meeting"], '
        '"risks": ["3 risks or watch-outs, for example overdue items, stale opportunities, missing contacts"]}'
    )


def parse_model_text(raw: str) -> Dict[str, Any]:
    """The model's JSON (it may wrap it in a code fence or add words). Raises ValueError when nothing usable is in it."""
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("The model did not answer with the expected JSON")
    data = json.loads(raw[start:end + 1])
    situation = str(data.get("situation") or "").strip()
    questions = [str(q).strip() for q in (data.get("questions") or []) if str(q).strip()][:3]
    risks = [str(r).strip() for r in (data.get("risks") or []) if str(r).strip()][:3]
    if not (situation or questions or risks):
        raise ValueError("The model's answer was empty")
    return {"situation": situation, "questions": questions, "risks": risks}


def _default_generate(prompt: str) -> str:
    from app.services.playbooks import generate

    return generate(prompt, max_tokens=1200, feature=FEATURE)


def _model_name() -> Optional[str]:
    try:
        from app.services import text_generation
        from app.services.ollama_service import OllamaService

        return text_generation.model_used(FEATURE, OllamaService().model)
    except Exception:
        return None


def build_brief(db: Session, account: AccountModel, refresh: bool = False, generate: Optional[Callable[[str], str]] = None,
                now: Optional[float] = None) -> Dict[str, Any]:
    """The brief of an account: facts always, text when the model answers. ``generate`` is injectable for tests."""
    clock = time.time() if now is None else now
    hit = _cache.get(account.id)
    if hit and not refresh and clock - hit["at"] < CACHE_SECONDS and hit["brief"].get("text") is not None:
        return dict(hit["brief"], cached=True)
    facts = collect_facts(db, account)
    text: Optional[Dict[str, Any]] = None
    error: Optional[str] = None
    try:
        text = parse_model_text((generate or _default_generate)(build_prompt(account, facts)))
    except ai_activity.AiStopped:
        raise  # stopped by the user: no half brief, the page keeps what it showed before
    except Exception as exc:  # Ollama down, provider failure, unusable answer: the facts are still worth showing
        logger.info("brief: model failed for account %s: %s", account.id, exc)
        error = f"The model could not write the summary: {str(exc)[:200]}"
    brief = {"account_id": account.id, "account_name": account.name, "facts": facts, "text": text, "error": error,
             "model": _model_name(), "generated_at": datetime.now(timezone.utc).isoformat(), "cached": False}
    if text is not None:
        _cache[account.id] = {"at": clock, "brief": brief}
    return brief


@router.post("/accounts/{account_id}/brief")
def post_account_brief(account_id: int, refresh: bool = False, db: Session = Depends(get_db)) -> Dict[str, Any]:
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    return build_brief(db, account, refresh=refresh)
