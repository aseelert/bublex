"""
LinkedIn Outreach API Endpoints
===============================

Generate LinkedIn outreach messages with the local LLM and track who was
contacted and how they reacted.

Endpoints:
    POST   /api/linkedin/generate            - Generate an outreach message
    GET    /api/linkedin/contacts            - List contacts (?account_id=), incl. their outreaches; ?follow_up_due=true:
                                               only those it is the user's turn to write to, most urgent first
                                               (``follow_up``: reason reply / first_message / nudge, since, days)
    POST   /api/linkedin/contacts            - Create a contact
    PUT    /api/linkedin/contacts/{id}       - Update a contact (status, name, url, …)
    PUT    /api/linkedin/contacts/{id}/info  - Save pasted info about a contact + summarize it (TL;DR)
    DELETE /api/linkedin/contacts/{id}       - Delete a contact (its outreaches are kept, unlinked)
    GET    /api/linkedin/outreaches          - List outreaches (?account_id=)
    POST   /api/linkedin/outreaches          - Save an outreach (optionally linked to a contact); ``sent_on`` = the day
                                               it was sent, when that was not today
    PUT    /api/linkedin/outreaches/{id}     - Update the message (the recipient is fixed once saved)
    DELETE /api/linkedin/outreaches/{id}     - Delete an outreach

Generation context:
    - Prompt: one of ai_settings.linkedin_outreach_prompts (selected by id)
    - Templates: any of ai_settings.linkedin_outreach_templates
    - Products: any of ai_settings.linkedin_outreach_products (none = no product is named)
    - Account information: account details and/or selected notes (archived and
      sensitive notes are never sent to the LLM)
    - Recipient: free-text name/title, or an existing contact (then earlier
      outreaches to that contact are included, for follow-ups, plus the
      TL;DR of the info pasted about them)

Related Files:
    - app/models/linkedin.py: LinkedInContact, LinkedInOutreach
    - app/models/ai_settings.py: default prompts/templates
    - frontend/src/components/linkedin/: LinkedIn Outreach tab
"""
import re
import logging
from datetime import date, datetime, time, timedelta
from typing import List, Optional, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy.orm import Session, selectinload
from sqlalchemy import func

from app.database import get_db
from app.features import is_enabled
from app.models.account import Account as AccountModel
from app.models.note import Note as NoteModel
from app.models.linkedin import FOLLOW_UP_REASONS, LINKEDIN_CONTACT_STATUSES, LinkedInContact, LinkedInOutreach
from app.models.ai_settings import (
    load_linkedin_outreach_prompts, load_linkedin_outreach_templates, load_linkedin_outreach_products,
)
from app.services.ollama_service import OllamaService
from app.services.text_generation import complete, model_used

logger = logging.getLogger(__name__)

LINKEDIN_FLAG = "linkedin_outreach"


def _require_enabled(db: Session = Depends(get_db)) -> None:
    if not is_enabled(db, LINKEDIN_FLAG):
        raise HTTPException(status_code=403, detail="LinkedIn outreach is switched off (Settings → Admin → Features).")


from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts

router = APIRouter(dependencies=[Depends(_require_enabled)])

ContactStatus = Literal["sent", "accepted", "responded", "ghosted"]

# How each status is described to the model for follow-ups.
FOLLOW_UP_SITUATIONS = {
    "sent": "They have not reacted to our last message yet.",
    "accepted": "They accepted the connection request but have not written back yet. This is the first real message of the conversation.",
    "responded": "They replied to us - continue that conversation (see the sender's notes for what they said).",
    "ghosted": "They have not replied for a while. Send one short, friendly nudge with a new angle - no guilt, no pressure.",
}

# Keep the prompt within a local model's context window.
MAX_NOTE_CHARS = 1500
DEFAULT_NOTE_COUNT = 5
# Pasted contact info is cut here before it is summarized.
MAX_INFO_CHARS = 12000

# Turns pasted profile/post text into a short TL;DR used in outreach prompts.
CONTACT_TLDR_PROMPT = """You summarize what an sales professional collected about ONE business contact (e.g. a copied LinkedIn profile, posts, a CV, an email signature or their own notes) into a short TL;DR used to prepare outreach.

# CONTACT
{contact}

# RULES
- Use ONLY facts from the text below. Never invent or guess anything.
- The text may contain page clutter (navigation, buttons, ads, "people also viewed", other people's profiles, reaction counts) - ignore it and only describe the contact above.
- Keep names, companies, products and dates exactly as written.
- Write in the same language as most of the text.

# TEXT
<info>
{info}
</info>

# OUTPUT
3-6 short bullet points starting with "- ", most useful first:
- current role and company (since when, if stated)
- relevant earlier roles, education or background
- topics they care about or recently posted about
- anything else that helps start a conversation (shared interests, events, certifications)
Leave out what the text does not say. Return ONLY the bullet points - no heading, no preamble, no closing sentence."""


# ── Schemas ──────────────────────────────────────────────────────────────────

class OutreachSummary(BaseModel):
    id: int
    message: str
    prompt_name: Optional[str] = None
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class FollowUp(BaseModel):
    """Why it is the user's turn to write (see ``follow_up_due`` in models/linkedin.py)."""
    reason: Literal["reply", "first_message", "nudge"]
    since: datetime
    days: int


class ContactResponse(BaseModel):
    id: int
    account_id: int
    name: str
    title: Optional[str] = None
    linkedin_url: Optional[str] = None
    customer_id: Optional[int] = None
    status: Optional[str] = None
    notes: Optional[str] = None
    status_changed_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    outreaches: List[OutreachSummary] = []
    # Pasted info about the person and its LLM summary (used for outreaches)
    info: Optional[str] = None
    info_tldr: Optional[str] = None
    info_updated_at: Optional[datetime] = None
    # Computed; null when nothing is due.
    follow_up: Optional[FollowUp] = None

    model_config = ConfigDict(from_attributes=True)


def _profile_url(value: Optional[str]) -> Optional[str]:
    """A profile address is shown as a link: add a missing https://, refuse anything that is not a web address."""
    url = (value or "").strip()
    if not url:
        return None
    if re.match(r"https?://", url, re.IGNORECASE):
        return url
    if re.match(r"[a-z][a-z0-9+-]*:", url, re.IGNORECASE) or "://" in url:
        raise ValueError("The LinkedIn profile must be a web address (https://...)")
    return f"https://{url}"


class ContactCreate(BaseModel):
    account_id: int
    name: str
    title: Optional[str] = None
    linkedin_url: Optional[str] = None
    customer_id: Optional[int] = None
    # No status until an outreach is saved (then 'sent').
    status: Optional[ContactStatus] = None
    notes: Optional[str] = None

    _url = field_validator("linkedin_url")(_profile_url)


class ContactUpdate(BaseModel):
    name: Optional[str] = None
    title: Optional[str] = None
    linkedin_url: Optional[str] = None
    customer_id: Optional[int] = None
    # Sent explicitly as null to clear the status; omitted to leave unchanged.
    status: Optional[ContactStatus] = None
    notes: Optional[str] = None

    _url = field_validator("linkedin_url")(_profile_url)


class ContactInfoUpdate(BaseModel):
    # Empty / null clears the info and its TL;DR.
    info: Optional[str] = None


class OutreachResponse(BaseModel):
    id: int
    account_id: int
    contact_id: Optional[int] = None
    # Name the outreach was sent to (snapshot, see LinkedInOutreach.recipient_name).
    recipient_name: Optional[str] = None
    message: str
    prompt_name: Optional[str] = None
    template_names: Optional[str] = None
    product_names: Optional[str] = None
    llm_model_used: Optional[str] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class OutreachCreate(BaseModel):
    account_id: int
    contact_id: Optional[int] = None
    message: str
    prompt_name: Optional[str] = None
    template_names: Optional[str] = None
    product_names: Optional[str] = None
    llm_model_used: Optional[str] = None
    # The day it was sent (YYYY-MM-DD) when it is logged later; default now.
    sent_on: Optional[date] = None

    @field_validator("sent_on")
    @classmethod
    def _not_in_the_future(cls, value: Optional[date]) -> Optional[date]:
        # a day of slack: "today" of the user can be tomorrow in UTC
        if value and value > datetime.utcnow().date() + timedelta(days=1):
            raise ValueError("The day a message was sent cannot be in the future")
        return value


class OutreachUpdate(BaseModel):
    message: Optional[str] = None


class GenerateRequest(BaseModel):
    account_id: int
    prompt_id: str
    template_ids: List[str] = []
    # Products to tailor the message to; empty = address no product.
    product_ids: List[str] = []
    include_account_details: bool = True
    # None = the most recent notes; [] = no notes.
    note_ids: Optional[List[int]] = None
    contact_id: Optional[int] = None
    recipient_name: Optional[str] = None
    recipient_title: Optional[str] = None
    additional_context: Optional[str] = None
    language: Literal["de", "en"] = "de"


class GenerateResponse(BaseModel):
    message: str
    prompt_name: str
    template_names: List[str]
    product_names: List[str] = []
    llm_model_used: Optional[str] = None


# ── Helpers ──────────────────────────────────────────────────────────────────

def _get_account(db: Session, account_id: int) -> AccountModel:
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    return account


def _get_contact(db: Session, contact_id: int) -> LinkedInContact:
    contact = db.query(LinkedInContact).filter(LinkedInContact.id == contact_id).first()
    if not contact:
        raise HTTPException(status_code=404, detail="LinkedIn contact not found")
    return contact


def _outreach_response(o: LinkedInOutreach) -> OutreachResponse:
    return OutreachResponse(
        id=o.id,
        account_id=o.account_id,
        contact_id=o.contact_id,
        recipient_name=o.recipient_name,
        message=o.message,
        prompt_name=o.prompt_name,
        template_names=o.template_names,
        product_names=o.product_names,
        llm_model_used=o.llm_model_used,
        created_at=o.created_at,
        updated_at=o.updated_at,
    )


def _clean_note_content(content: str) -> str:
    """Strip images and collapse whitespace so notes use fewer tokens."""
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", content or "")
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if len(text) > MAX_NOTE_CHARS:
        text = text[:MAX_NOTE_CHARS].rstrip() + " …"
    return text


def _build_account_context(db: Session, account: AccountModel, include_details: bool, note_ids: Optional[List[int]]) -> str:
    parts: List[str] = []
    if include_details:
        details = [f"Company: {account.name}"]
        # regional_zuordnung is an internal sales territory - never sent.
        if account.location_city:
            details.append(f"City: {account.location_city}")
        opp_titles = [o.get("title") for o in (account.salesforce_opportunities or []) if o.get("title")]
        if opp_titles:
            details.append(f"Topics we are working on with them: {', '.join(opp_titles[:8])}")
        customers = [c.name + (f" ({c.title})" if c.title else "") for c in (account.assigned_customers or [])]
        if customers:
            details.append(f"Known customer contacts: {', '.join(customers[:15])}")
        parts.append("\n".join(details))
    else:
        parts.append(f"Company: {account.name}")

    q = db.query(NoteModel).filter(
        NoteModel.account_id == account.id,
        NoteModel.is_archived == False,  # noqa: E712
        NoteModel.is_sensitive == False,  # noqa: E712
    )
    if note_ids is None:
        notes = q.order_by(func.coalesce(NoteModel.updated_at, NoteModel.created_at).desc()).limit(DEFAULT_NOTE_COUNT).all()
    elif note_ids:
        notes = q.filter(NoteModel.id.in_(note_ids)).order_by(NoteModel.created_at.desc()).all()
    else:
        notes = []

    if notes:
        # Explicit label: small models otherwise treat note content (e.g. an
        # internal workshop) as the recipient's own work.
        parts.append(
            "## INTERNAL NOTES (background only)\n"
            "Written by colleagues for internal use - not by or about the recipient. Meetings, workshops and "
            "events mentioned here are NOT the recipient's work or projects. Never mention them in the message."
        )
    for n in notes:
        date = (n.created_at.strftime("%Y-%m-%d") if n.created_at else "")
        body = _clean_note_content(n.content or "")
        parts.append(f"### Internal note: {n.title} ({date})\n{body}" if body else f"### Internal note: {n.title} ({date})")

    return "\n\n".join(parts)


def _build_recipient(db: Session, request: GenerateRequest) -> str:
    lines: List[str] = []
    name, title = request.recipient_name, request.recipient_title
    contact = _get_contact(db, request.contact_id) if request.contact_id else None
    if contact:
        name = name or contact.name
        title = title or contact.title
    lines.append(f"Name: {name.strip()}" if name and name.strip() else "Name: unknown (use a neutral greeting)")
    if title and title.strip():
        lines.append(f"Role: {title.strip()}")
    if contact and contact.outreaches:
        # Plain-language situation instead of the raw status value, so the
        # model doesn't echo it ("after you accepted my invitation").
        if contact.status in FOLLOW_UP_SITUATIONS:
            lines.append(f"Situation: {FOLLOW_UP_SITUATIONS[contact.status]}")
        last = contact.outreaches[-1].created_at
        if last:
            days = (datetime.utcnow() - last.replace(tzinfo=None)).days
            lines.append(f"Our last message was {days} day{'s' if days != 1 else ''} ago.")
        lines.append("Earlier messages we sent them (this is a follow-up - do not repeat or summarize them):")
        for o in contact.outreaches[-3:]:
            date = o.created_at.strftime("%Y-%m-%d") if o.created_at else ""
            lines.append(f"- ({date}) {o.message}")
    if contact and contact.notes and contact.notes.strip():
        lines.append(f"Sender's notes about this person (e.g. what they replied): {contact.notes.strip()}")
    if contact and contact.info_tldr and contact.info_tldr.strip():
        lines.append(
            "What we know about them (from their profile / posts; you may refer to one point naturally, "
            "don't list them):\n" + contact.info_tldr.strip()
        )
    return "\n".join(lines)


_PREAMBLE_RE = re.compile(
    r"^(here is|here's|hier ist|hier die|hier eine|sure[,!]|gerne[,!])[^\n]*:\s*\n+",
    re.IGNORECASE,
)


def _clean_generated(text: str) -> str:
    text = (text or "").strip()
    text = _PREAMBLE_RE.sub("", text).strip()
    # Some models wrap the whole message in quotes.
    if len(text) >= 2 and text[0] in "\"„“'" and text[-1] in "\"“”'":
        text = text[1:-1].strip()
    return text


# ── Generation ───────────────────────────────────────────────────────────────

@router.post("/linkedin/generate", response_model=GenerateResponse)
def generate_outreach(request: GenerateRequest, db: Session = Depends(get_db)):
    """Generate a LinkedIn outreach message from a prompt, templates and account context."""
    account = _get_account(db, request.account_id)
    settings = OllamaService._get_db_settings()

    prompts = load_linkedin_outreach_prompts(settings.linkedin_outreach_prompts if settings else None)
    prompt = next((p for p in prompts if p["id"] == request.prompt_id), None)
    if not prompt:
        raise HTTPException(status_code=404, detail="LinkedIn outreach prompt not found")

    all_templates = load_linkedin_outreach_templates(settings.linkedin_outreach_templates if settings else None)
    templates = [t for t in all_templates if t["id"] in request.template_ids]
    all_products = load_linkedin_outreach_products(settings.linkedin_outreach_products if settings else None)
    products = [p for p in all_products if p["id"] in request.product_ids]

    fields = {
        "account_context": _build_account_context(db, account, request.include_account_details, request.note_ids),
        "recipient": _build_recipient(db, request),
        "templates": "\n\n".join(f"### {t['name']}\n{t['content']}" for t in templates) or "(none)",
        "products": (
            "Tailor the message to these own products:\n"
            + "\n".join(f"- {p['name']}: {p['content']}" for p in products)
            if products
            else "none - do not name any specific product"
        ),
        "additional_context": (request.additional_context or "").strip() or "(none)",
        "lang_instruction": (
            "Write the entire message in German (use the informal 'Du' unless the instructions say otherwise)."
            if request.language == "de"
            else "Write the entire message in English."
        ),
    }

    # Plain replace (not str.format) so JSON/braces in user prompts are safe.
    # Context blocks whose placeholder is missing are appended, so a custom
    # prompt can never silently drop the grounding.
    text = prompt["prompt"]
    missing = []
    for key, value in fields.items():
        token = "{" + key + "}"
        if token in text:
            text = text.replace(token, value)
        elif key == "products" and not products:
            continue  # prompts without {products} stay unchanged when none is selected
        elif key != "lang_instruction":
            missing.append(f"# {key.replace('_', ' ').upper()}\n{value}")
        else:
            missing.append(value)
    if missing:
        text = text + "\n\n" + "\n\n".join(missing)

    ollama = OllamaService()
    try:
        raw = complete(text, feature="linkedin")
    except Exception as e:
        logger.error(f"LinkedIn outreach generation failed: {e}", exc_info=True)
        raise HTTPException(status_code=502, detail=f"Error generating outreach: {e}")

    message = _clean_generated(raw)
    if not message:
        raise HTTPException(status_code=502, detail="The model returned an empty message")

    return GenerateResponse(
        message=message,
        prompt_name=prompt["name"],
        template_names=[t["name"] for t in templates],
        product_names=[p["name"] for p in products],
        llm_model_used=model_used("linkedin", ollama.model),
    )


# ── Contacts ─────────────────────────────────────────────────────────────────

@router.get("/linkedin/contacts", response_model=List[ContactResponse])
def list_contacts(account_id: Optional[int] = None, include_private: bool = False, follow_up_due: bool = False,
                  db: Session = Depends(get_db)):
    q = db.query(LinkedInContact).options(selectinload(LinkedInContact.outreaches))
    if account_id is not None:
        q = q.filter(LinkedInContact.account_id == account_id)
    else:
        q = exclude_personal_accounts(exclude_archived_accounts(q, LinkedInContact.account_id), LinkedInContact.account_id, include_private)
    contacts = q.order_by(LinkedInContact.created_at.desc()).all()
    if follow_up_due:
        due = [(c.follow_up, c) for c in contacts]
        contacts = [c for f, c in sorted((x for x in due if x[0]), key=lambda x: (FOLLOW_UP_REASONS.index(x[0]["reason"]), -x[0]["days"]))]
    return contacts


@router.post("/linkedin/contacts", response_model=ContactResponse, status_code=201)
def create_contact(payload: ContactCreate, db: Session = Depends(get_db)):
    _get_account(db, payload.account_id)
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name cannot be empty")
    contact = LinkedInContact(**{**payload.model_dump(), "name": name})
    if contact.status:
        contact.status_changed_at = func.now()
    db.add(contact)
    db.commit()
    db.refresh(contact)
    return contact


@router.put("/linkedin/contacts/{contact_id}", response_model=ContactResponse)
def update_contact(contact_id: int, payload: ContactUpdate, db: Session = Depends(get_db)):
    contact = _get_contact(db, contact_id)
    data = payload.model_dump(exclude_unset=True)
    if "name" in data:
        if not (data["name"] or "").strip():
            raise HTTPException(status_code=400, detail="Name cannot be empty")
        data["name"] = data["name"].strip()
    if "status" in data and data["status"] != contact.status:
        if data["status"] is not None and data["status"] not in LINKEDIN_CONTACT_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid status")
        contact.status_changed_at = func.now() if data["status"] else None
    for key, value in data.items():
        setattr(contact, key, value)
    db.commit()
    db.refresh(contact)
    return contact


@router.delete("/linkedin/contacts/{contact_id}", status_code=204)
def delete_contact(contact_id: int, db: Session = Depends(get_db)):
    contact = _get_contact(db, contact_id)
    # Keep the messages; just unlink them (sqlite does not enforce SET NULL).
    db.query(LinkedInOutreach).filter(LinkedInOutreach.contact_id == contact_id).update({"contact_id": None})
    db.delete(contact)
    db.commit()
    return None


@router.put("/linkedin/contacts/{contact_id}/info", response_model=ContactResponse)
def update_contact_info(contact_id: int, payload: ContactInfoUpdate, db: Session = Depends(get_db)):
    """Save pasted info about a contact and summarize it into a TL;DR with the local LLM.

    Nothing is saved if the summary fails, so the info and its TL;DR always match. While AI is switched off
    (feature flag ``ai``) the info is saved without a TL;DR.
    """
    contact = _get_contact(db, contact_id)
    info = (payload.info or "").strip()
    if not info:
        contact.info = contact.info_tldr = contact.info_updated_at = None
        db.commit()
        db.refresh(contact)
        return contact

    account = db.query(AccountModel).filter(AccountModel.id == contact.account_id).first()
    who = contact.name + (f" ({contact.title})" if contact.title else "") + (f", {account.name}" if account else "")
    excerpt = info if len(info) <= MAX_INFO_CHARS else info[:MAX_INFO_CHARS].rstrip() + " …"
    prompt = CONTACT_TLDR_PROMPT.replace("{contact}", who).replace("{info}", excerpt)
    from app.services.ai_switch import ai_enabled

    if not ai_enabled():  # AI switched off (#94): keep the info, no TL;DR
        contact.info, contact.info_tldr, contact.info_updated_at = info, None, func.now()
        db.commit()
        db.refresh(contact)
        return contact
    try:
        tldr = _clean_generated(complete(prompt, feature="linkedin"))
    except Exception as e:
        logger.error(f"Contact TL;DR generation failed: {e}", exc_info=True)
        raise HTTPException(status_code=502, detail=f"Error summarizing the info: {e}")
    if not tldr:
        raise HTTPException(status_code=502, detail="The model returned an empty summary")

    contact.info = info
    contact.info_tldr = tldr
    contact.info_updated_at = func.now()
    db.commit()
    db.refresh(contact)
    return contact


# ── Outreaches ───────────────────────────────────────────────────────────────

@router.get("/linkedin/outreaches", response_model=List[OutreachResponse])
def list_outreaches(account_id: Optional[int] = None, include_private: bool = False, db: Session = Depends(get_db)):
    q = db.query(LinkedInOutreach)
    if account_id is not None:
        q = q.filter(LinkedInOutreach.account_id == account_id)
    else:
        q = exclude_personal_accounts(exclude_archived_accounts(q, LinkedInOutreach.account_id), LinkedInOutreach.account_id, include_private)
    return [_outreach_response(o) for o in q.order_by(LinkedInOutreach.created_at.desc()).all()]


@router.post("/linkedin/outreaches", response_model=OutreachResponse, status_code=201)
def create_outreach(payload: OutreachCreate, db: Session = Depends(get_db)):
    _get_account(db, payload.account_id)
    if not payload.message.strip():
        raise HTTPException(status_code=400, detail="Message cannot be empty")
    recipient_name = None
    # an earlier day is kept as noon UTC, which is that day in nearly every time zone; today is simply now
    earlier = payload.sent_on is not None and payload.sent_on < datetime.utcnow().date()
    sent_at = datetime.combine(payload.sent_on, time(12)) if earlier else None
    if payload.contact_id is not None:
        contact = _get_contact(db, payload.contact_id)
        if contact.account_id != payload.account_id:
            raise HTTPException(status_code=400, detail="Contact belongs to a different account")
        recipient_name = contact.name
        # First outreach to a not-yet-contacted person marks them as sent.
        if not contact.status:
            contact.status = "sent"
            contact.status_changed_at = sent_at or func.now()
    outreach = LinkedInOutreach(**{
        **payload.model_dump(exclude={"sent_on"}),
        **({"created_at": sent_at} if sent_at else {}),
        "message": payload.message.strip(),
        "recipient_name": recipient_name,
    })
    db.add(outreach)
    db.commit()
    db.refresh(outreach)
    return _outreach_response(outreach)


@router.put("/linkedin/outreaches/{outreach_id}", response_model=OutreachResponse)
def update_outreach(outreach_id: int, payload: OutreachUpdate, db: Session = Depends(get_db)):
    outreach = db.query(LinkedInOutreach).filter(LinkedInOutreach.id == outreach_id).first()
    if not outreach:
        raise HTTPException(status_code=404, detail="Outreach not found")
    data = payload.model_dump(exclude_unset=True)
    if "message" in data:
        if not (data["message"] or "").strip():
            raise HTTPException(status_code=400, detail="Message cannot be empty")
        outreach.message = data["message"].strip()
    db.commit()
    db.refresh(outreach)
    return _outreach_response(outreach)


@router.delete("/linkedin/outreaches/{outreach_id}", status_code=204)
def delete_outreach(outreach_id: int, db: Session = Depends(get_db)):
    outreach = db.query(LinkedInOutreach).filter(LinkedInOutreach.id == outreach_id).first()
    if not outreach:
        raise HTTPException(status_code=404, detail="Outreach not found")
    db.delete(outreach)
    db.commit()
    return None
