"""
Prompt library
==============

User-created prompts that can be used by the AI features.

* **Built-in prompts** stay in ``ai_settings`` (editable there, recoverable with
  *Reset prompts*). They are never stored in or modified by the library.
* **Custom prompts** live in the ``prompts`` table (migration 0003). Each belongs
  to one *application area* (summary, rewrite, title, …). A *logical prompt* is
  the pair (application, name); its **variants** are rows with different
  ``language`` values (for example German and English).

Safety: a custom prompt must keep every placeholder the built-in prompt of its
application uses (``{context}``, ``{content}``, …) and may not introduce unknown
ones, because the AI features fill them in at run time.
"""
import string
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import Column, DateTime, Integer, MetaData, String, Table, Text, delete, func, insert, select, update
from sqlalchemy.orm import Session

from app.models import ai_settings as defaults

# Separate metadata: the table is created by migration 0003, not by create_all.
_metadata = MetaData()
prompts_table = Table(
    "prompts", _metadata,
    Column("id", Integer, primary_key=True),
    Column("name", String(200), nullable=False),
    Column("application", String(50), nullable=False),
    Column("language", String(10)),
    Column("model_hint", String(100)),
    Column("description", String(500)),
    Column("body", Text, nullable=False),
    Column("created_at", DateTime),
    Column("updated_at", DateTime),
)

assignments_table = Table(
    "prompt_assignments", _metadata,
    Column("application", String(50), primary_key=True),
    Column("prompt_id", Integer),
    Column("updated_at", DateTime),
)

LANGUAGES = ("de", "en")


@dataclass(frozen=True)
class Application:
    key: str
    label: str
    description: str
    # AISettings field(s) holding the built-in prompt: {language or None: field}
    fields: Dict[Optional[str], str]
    # Built-in default text per field (used when settings are unavailable / for "start from default")
    defaults: Dict[str, str]
    placeholders: Tuple[str, ...] = ()
    # False when the prompt text is used as-is (no str.format), so braces are free
    # and only a plain ``{content}`` substitution is required.
    formatted: bool = True

    @property
    def languages(self) -> List[str]:
        return [lang for lang in self.fields if lang]


def _app(key, label, description, fields, placeholders=(), formatted=True) -> Application:
    return Application(
        key=key, label=label, description=description, fields=fields,
        defaults={f: getattr(defaults, "DEFAULT_" + f.upper()) for f in fields.values()},
        placeholders=placeholders, formatted=formatted,
    )


APPLICATIONS: List[Application] = [
    _app("summary", "AI Summary", "Summary of a single note.", {None: "summary_prompt"},
         ("account_name", "context", "lang_instruction")),
    _app("rewrite", "AI Rewrite", "Rewrites a note for readability (German / English variants).",
         {"de": "rewrite_prompt_de", "en": "rewrite_prompt_en"}, ("content",), formatted=False),
    _app("title", "Title generation", "Generates a note title (German / English variants).",
         {"de": "title_prompt_de", "en": "title_prompt_en"}, ("content", "max_length")),
    _app("manager_report", "Manager report", "System prompt for the manager report chat.",
         {None: "manager_report_prompt"}, formatted=False),
    _app("action_item_summary", "Activity summary", "Summary of a single activity.",
         {None: "action_item_summary_prompt"}, formatted=False),
    _app("rag_chat", "Chat (RAG)", "Grounded answers in the AI chat.", {None: "rag_chat_prompt"},
         ("context", "lang_instruction", "question", "structure")),
    _app("document_summary", "Attachment summary", "Summary of attached documents.",
         {None: "document_summary_prompt"}, ("content", "filename", "lang_instruction")),
    _app("classification", "Query classification", "Routes a chat question to people- or content-focused search.",
         {None: "classification_prompt"}, ("query",)),
]
_APP_BY_KEY = {a.key: a for a in APPLICATIONS}
_FIELD_TO_APP: Dict[str, Tuple[Application, Optional[str]]] = {
    field: (app, lang) for app in APPLICATIONS for lang, field in app.fields.items()
}


def get_application(key: str) -> Optional[Application]:
    return _APP_BY_KEY.get(key)


def application_for_field(field_name: str) -> Optional[Tuple[Application, Optional[str]]]:
    """Map an ai_settings field name to its application and language."""
    return _FIELD_TO_APP.get(field_name)


class PromptError(ValueError):
    """Invalid prompt data (maps to HTTP 422)."""


def validate_prompt(application: str, body: str, language: Optional[str]) -> Application:
    app = get_application(application)
    if app is None:
        raise PromptError(f"Unknown application: {application}")
    if language is not None and language not in LANGUAGES:
        raise PromptError(f"Language must be one of {', '.join(LANGUAGES)} or empty")
    if not (body or "").strip():
        raise PromptError("Prompt text is required")
    if app.placeholders:
        if app.formatted:
            try:
                used = {f for _, f, _, _ in string.Formatter().parse(body) if f}
            except ValueError as exc:
                raise PromptError(f"Invalid placeholder syntax ({exc}). Use {{name}} for placeholders and {{{{ }}}} for literal braces.")
            unknown = sorted(used - set(app.placeholders))
            if unknown:
                raise PromptError("Unknown placeholder(s): " + ", ".join("{%s}" % u for u in unknown)
                                  + ". Allowed: " + ", ".join("{%s}" % p for p in app.placeholders))
        else:
            used = {p for p in app.placeholders if "{%s}" % p in body}
        missing = [p for p in app.placeholders if p not in used]
        if missing:
            raise PromptError("Missing required placeholder(s): " + ", ".join("{%s}" % m for m in missing))
    return app


def _clean(value: Optional[str]) -> Optional[str]:
    value = (value or "").strip()
    return value or None


def _row(row) -> Dict[str, Any]:
    data = dict(row._mapping)
    for key in ("created_at", "updated_at"):
        if data.get(key) is not None:
            data[key] = str(data[key])
    return data


def _exists_same_variant(db: Session, application: str, name: str, language: Optional[str], exclude_id: Optional[int] = None) -> bool:
    q = select(prompts_table.c.id).where(
        prompts_table.c.application == application,
        func.lower(prompts_table.c.name) == name.lower(),
        prompts_table.c.language.is_(None) if language is None else prompts_table.c.language == language,
    )
    if exclude_id is not None:
        q = q.where(prompts_table.c.id != exclude_id)
    return db.execute(q).first() is not None


def list_prompts(db: Session, application: Optional[str] = None) -> List[Dict[str, Any]]:
    q = select(prompts_table).order_by(prompts_table.c.application, func.lower(prompts_table.c.name), prompts_table.c.language)
    if application:
        q = q.where(prompts_table.c.application == application)
    return [_row(r) for r in db.execute(q).all()]


def get_prompt_row(db: Session, prompt_id: int) -> Optional[Dict[str, Any]]:
    row = db.execute(select(prompts_table).where(prompts_table.c.id == prompt_id)).first()
    return _row(row) if row else None


def create_prompt(db: Session, data: Dict[str, Any]) -> Dict[str, Any]:
    name = _clean(data.get("name"))
    if not name:
        raise PromptError("Name is required")
    language = _clean(data.get("language"))
    validate_prompt(data.get("application", ""), data.get("body", ""), language)
    if _exists_same_variant(db, data["application"], name, language):
        raise PromptError(f"A prompt named “{name}” already exists for this application and language")
    result = db.execute(insert(prompts_table).values(
        name=name, application=data["application"], language=language,
        model_hint=_clean(data.get("model_hint")), description=_clean(data.get("description")),
        body=data["body"], created_at=func.now(), updated_at=func.now(),
    ))
    db.commit()
    return get_prompt_row(db, result.inserted_primary_key[0])


def update_prompt(db: Session, prompt_id: int, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    current = get_prompt_row(db, prompt_id)
    if current is None:
        return None
    merged = {**current, **{k: v for k, v in data.items() if v is not None or k in ("language", "model_hint", "description")}}
    name = _clean(merged.get("name"))
    if not name:
        raise PromptError("Name is required")
    language = _clean(merged.get("language"))
    validate_prompt(current["application"], merged["body"], language)
    if _exists_same_variant(db, current["application"], name, language, exclude_id=prompt_id):
        raise PromptError(f"A prompt named “{name}” already exists for this application and language")
    db.execute(update(prompts_table).where(prompts_table.c.id == prompt_id).values(
        name=name, language=language, model_hint=_clean(merged.get("model_hint")),
        description=_clean(merged.get("description")), body=merged["body"], updated_at=func.now(),
    ))
    db.commit()
    return get_prompt_row(db, prompt_id)


def delete_prompt(db: Session, prompt_id: int) -> bool:
    """Delete a prompt. An assignment pointing at it moves to a remaining language
    variant of the same logical prompt, or is cleared (back to the built-in default)."""
    row = get_prompt_row(db, prompt_id)
    if row is None:
        return False
    assigned = db.execute(select(assignments_table.c.application).where(assignments_table.c.prompt_id == prompt_id)).all()
    db.execute(delete(prompts_table).where(prompts_table.c.id == prompt_id))
    if assigned:
        sibling = db.execute(
            select(prompts_table.c.id).where(
                prompts_table.c.application == row["application"],
                func.lower(prompts_table.c.name) == row["name"].lower(),
            ).order_by(prompts_table.c.id)
        ).first()
        for (application,) in assigned:
            if sibling:
                db.execute(update(assignments_table).where(assignments_table.c.application == application)
                           .values(prompt_id=sibling[0], updated_at=func.now()))
            else:
                db.execute(delete(assignments_table).where(assignments_table.c.application == application))
    db.commit()
    return True


def duplicate_prompt(db: Session, prompt_id: int, name: Optional[str] = None, language: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Copy a prompt. With ``language`` (and no name) the copy becomes a variant of the same logical prompt."""
    source = get_prompt_row(db, prompt_id)
    if source is None:
        return None
    new_language = _clean(language)
    if name:
        new_name = name
    elif new_language and new_language != source["language"]:
        new_name = source["name"]
    else:
        new_name = f"{source['name']} (copy)"
        i = 2
        while _exists_same_variant(db, source["application"], new_name, source["language"]):
            new_name = f"{source['name']} (copy {i})"
            i += 1
    return create_prompt(db, {
        "name": new_name, "application": source["application"],
        "language": new_language if new_language else source["language"],
        "model_hint": source["model_hint"], "description": source["description"], "body": source["body"],
    })


def builtin_prompts(db: Session) -> List[Dict[str, Any]]:
    """Current system prompt text per application/language, with the shipped default."""
    from app.models.ai_settings import AISettings
    settings = db.query(AISettings).filter(AISettings.id == 1).first()
    result = []
    for app in APPLICATIONS:
        variants = []
        for lang, field in app.fields.items():
            text_value = (getattr(settings, field, None) if settings else None) or app.defaults[field]
            variants.append({"language": lang, "field": field, "body": text_value,
                             "default_body": app.defaults[field],
                             "customized": text_value != app.defaults[field]})
        result.append({"application": app.key, "variants": variants})
    return result


def system_prompts(db: Session) -> List[Dict[str, Any]]:
    """Every system (built-in) prompt stored in ai_settings, with its shipped default and
    whether it has been overwritten. Includes prompts that are not library applications
    (the manager-report quick questions), for which ``application`` is None."""
    from app.api.ai_settings import DEFAULT_PROMPT_FIELDS
    from app.models.ai_settings import AISettings

    settings = db.query(AISettings).filter(AISettings.id == 1).first()
    result = []
    for field, default_body in DEFAULT_PROMPT_FIELDS.items():
        mapped = application_for_field(field)
        body = (getattr(settings, field, None) if settings else None) or default_body
        result.append({
            "field": field,
            "application": mapped[0].key if mapped else None,
            "language": mapped[1] if mapped else None,
            "body": body,
            "default_body": default_body,
            "overwritten": body != default_body,
        })
    return result


# --------------------------------------------------------------------------- #
# Assignments: which prompt an application area uses
# --------------------------------------------------------------------------- #
def get_assignments(db: Session) -> Dict[str, int]:
    rows = db.execute(select(assignments_table.c.application, assignments_table.c.prompt_id)).all()
    return {application: prompt_id for application, prompt_id in rows if prompt_id is not None}


def set_assignment(db: Session, application: str, prompt_id: Optional[int]) -> None:
    """Assign a custom prompt to an application area, or clear it (``None`` = built-in default)."""
    app = get_application(application)
    if app is None:
        raise PromptError(f"Unknown application: {application}")
    if prompt_id is not None:
        row = get_prompt_row(db, prompt_id)
        if row is None:
            raise PromptError("Prompt not found")
        if row["application"] != application:
            raise PromptError(f"That prompt belongs to “{row['application']}”, not “{application}”")
    db.execute(delete(assignments_table).where(assignments_table.c.application == application))
    if prompt_id is not None:
        db.execute(insert(assignments_table).values(application=application, prompt_id=prompt_id, updated_at=func.now()))
    db.commit()


def _pick_variant(variants: List[Dict[str, Any]], assigned_id: int, language: Optional[str]) -> Dict[str, Any]:
    """Language variant of a logical prompt: exact match, else 'any', else the assigned row."""
    if language:
        for v in variants:
            if v["language"] == language:
                return v
    for v in variants:
        if v["language"] is None:
            return v
    return next(v for v in variants if v["id"] == assigned_id)


def resolve_assigned_body(db: Session, application: str, language: Optional[str] = None) -> Optional[str]:
    """Text of the custom prompt assigned to ``application`` (language variant applied).

    Returns ``None`` — meaning *use the built-in default* — when nothing is
    assigned or the assigned prompt no longer exists.
    """
    assigned_id = get_assignments(db).get(application)
    if assigned_id is None:
        return None
    row = get_prompt_row(db, assigned_id)
    if row is None:
        return None  # deleted out from under the assignment: safe fallback
    variants = [
        _row(r) for r in db.execute(select(prompts_table).where(
            prompts_table.c.application == application,
            func.lower(prompts_table.c.name) == row["name"].lower(),
        )).all()
    ]
    return _pick_variant(variants or [row], assigned_id, language)["body"]


def list_assignments(db: Session) -> List[Dict[str, Any]]:
    """Per application: the assigned logical prompt (if any) and the effective source."""
    assigned = get_assignments(db)
    result = []
    for app in APPLICATIONS:
        row = get_prompt_row(db, assigned[app.key]) if app.key in assigned else None
        result.append({
            "application": app.key,
            "label": app.label,
            "prompt_id": row["id"] if row else None,
            "prompt_name": row["name"] if row else None,
            "source": "custom" if row else "builtin",
        })
    return result
