"""
Agent service
=============

A tool-calling chat loop on top of the Bublex MCP tools. The tools are called in-process (the same
``TOOL_HANDLERS`` the ``/mcp`` endpoint uses), so the agent can read and write exactly what an outside MCP
client could, with the same duplicate checks and the same sensitive-note protection.

Flow (``run``): send the transcript and tool schemas to the provider; if the model asks for tools, run the
read tools and feed the results back, until it answers or reaches the turn budget. A **write** tool (create / update)
is never run directly: the loop stops with ``status = needs_confirmation`` and the pending calls; the client
shows them and calls again with ``approved`` true or false. The transcript is neutral and travels with the
client, so the server keeps no state. When the model answers after a wiki search whose best passage was only part of
the page, and it did not open a page, it is asked once to open it (``WIKI_CHECK_PROMPT``, issue #99).

Transcript items:  {role: user|assistant|tool, content, tool_calls?: [{id, name, arguments}], tool_call_id?, name?}
Providers (see ``agent_providers``): local Ollama (``/api/chat``), OpenAI-compatible, Anthropic.
"""
from __future__ import annotations

import json
import logging
import os
import re
import uuid
from contextvars import ContextVar
from copy import deepcopy
from datetime import date
from threading import Event
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

import httpx
from sqlalchemy.orm import Session

from app import branding
from app.services import agent_providers, ai_activity, ai_http, bob_shell, entity_history
from app.services.agent_context import compact_transcript, format_result

logger = logging.getLogger(__name__)

MAX_STEPS = {"local": 12, "external": 20}
CONTEXT_BUDGET = {"local": 28000, "external": 160000}  # serialized transcript characters, excluding system and tools
TOOL_RESULT_LIMIT = 12000
HTTP_TIMEOUT = 300.0
_GPT_REASONING = re.compile(r"^(?:gpt-[5-9]|o[134])(?:[.\-]|$)", re.I)
_CLAUDE_EFFORT = re.compile(r"^claude-(?:opus-4-[5-8]|sonnet-4-6|(?:opus|sonnet|haiku|fable|mythos)-5|mythos-preview)(?:-|$)", re.I)
_CLAUDE_ADAPTIVE_4 = re.compile(r"^claude-(?:opus-4-[6-8]|sonnet-4-6)(?:-|$)", re.I)

# Two tool scopes:
#   local    the built-in Ollama. Small local models cope badly with 100+ tools, so the default is a day-to-day set
#            (find and read, notes and activities, people / customers / relations / opportunities, no deletes;
#            25 tools, plus the two wiki tools while Personal sources is on). There is no hard limit: a larger
#            local model can use a bigger preset or any hand-picked list. What matters is not the number of tools but the size
#            of their definitions: above TOOL_TOKENS_HINT the settings explain that the model needs a larger context
#            window and more memory, and _ollama_turn sizes num_ctx so the definitions and the chat always fit.
#   external Claude, ChatGPT and Bob: every tool by default and no limit (they cope with it). Anything that is not a
#            plain read, deletes included, still waits for the user's Confirm.
# Both scopes offer the presets below (the MCP presets of Settings → MCP → Tools plus the small set) or a custom list.
DEFAULT_READ_TOOLS = [
    "bublex_find", "bublex_get_account_overview", "bublex_get_person_overview", "bublex_get_customer_overview",
    "bublex_list_accounts", "bublex_list_people", "bublex_list_notes", "bublex_get_note", "bublex_search_notes",
    "bublex_list_action_items", "bublex_list_opportunities", "bublex_get_notifications",
    "bublex_check_duplicates", "bublex_suggest_note_metadata", "bublex_get_note_lineage",
    # the user's wiki (My sources): only offered while Personal sources is switched on
    "bublex_search_wiki", "bublex_get_wiki_page",
]
DEFAULT_WRITE_TOOLS = [
    "bublex_create_note", "bublex_update_note", "bublex_create_action_item", "bublex_update_action_item",
    "bublex_create_customer", "bublex_update_customer", "bublex_update_account", "bublex_create_note_link",
    "bublex_create_opportunity", "bublex_update_opportunity",
]
DEFAULT_TOOLS = DEFAULT_READ_TOOLS + DEFAULT_WRITE_TOOLS
MAX_TOOLS = 27  # size of the small preset with the two wiki tools (kept for the status payload; no longer a limit)
TOOL_TOKENS_HINT = 12000  # local scope: tool definitions above this need a larger context window and more memory
OLLAMA_MIN_CTX = 16384
OLLAMA_MAX_CTX = 131072
OLLAMA_ANSWER_RESERVE = 4096
# Tool presets of the AI Bubbler: "small" is the day-to-day set above; the others are the MCP presets (mcp_features.PRESETS).
SMALL_PRESET = "small"
CUSTOM_PRESET = "custom"
DEFAULT_PRESET = {"local": SMALL_PRESET, "external": "all"}
# Never offered: they carry whole files as base64 or move whole accounts around.
EXCLUDED_TOOLS = {"bublex_export_account", "bublex_import_account", "bublex_preview_account_import", "bublex_export_share", "bublex_preview_share_import", "bublex_import_share", "bublex_run_email_watcher",
                  "bublex_search_company_pages"}  # company pages never become part of an AI answer in Bublex

DEFAULT_SYSTEM_PROMPT = """You are the Bublex assistant, built into a local-first notes and account tool used by a pre-sales / customer-success person.
Bublex holds ACCOUNTS (customers), NOTES (meetings, calls, ideas), ACTIVITIES (action items with a due date and status), PEOPLE (the internal team) and CUSTOMER CONTACTS (people at the customer).

How to work:
- Use the tools to look things up. Never invent accounts, notes, people, dates or numbers. If a tool returns nothing, say so.
- A name is not an id. Call bublex_find first to turn a name into an id, then use the specific tools. Leave out its `types` argument unless you are sure: `people` are the internal colleagues, `customers` are the contact persons at the customer, so a customer's name is NOT found under people. If a name is found nowhere, say so and ask; never drop a person from the request silently.
- Prefer the overview tools (bublex_get_account_overview, bublex_get_person_overview) over several small calls.
- For requests covering all notes on an account, page through bublex_list_notes until has_more is false. Use topic searches and their snippets to assess relevance, and read notes or additional content sections when needed. For stacking, check existing stack links and gather the full set before proposing changes together. Use bublex_stack_note, or bublex_create_note_link with link_type "stacked" (source is the parent, target is the child). Report what actually changed and any notes you could not assess.
- To create a note or activity: find the account first, call bublex_check_duplicates for notes, then call the create tool. The user is asked to confirm every create or update, so do not ask again in text; just call the tool with complete arguments.
- People and relations: assign colleagues with assigned_person_ids and customer contacts with customer_ids (ids from bublex_find or bublex_list_people); put people or customers on an account with bublex_update_account (add_person_ids / add_customer_ids). Link two notes with bublex_create_note_link (follows, blocks, references, related). bublex_suggest_note_metadata finds people, customers and tags named in a text.
- Add a customer contact only when the user asks for it, after bublex_find shows there is none yet; link it to the account in the same call (account_ids).
- E-mail addresses of other companies in what the user pasted (not colleagues) are customer contacts. Put the note or activity on the right account and mention them in the content; the confirmation card offers to add the ones that are missing and link them, so do not create those contacts yourself.
- Dates are ISO (YYYY-MM-DD). Today is {today}. Resolve "tomorrow", "next Friday" yourself.
- Formatting of notes and activities you write (the tools fix the safe parts and report the rest in formatting_notes; full guide: bublex_get_formatting_guide): note content is markdown with ## and ### headings only (never # and never the title again); meeting notes use ## Goal, ## What we discussed, ## Decisions, ## Next steps; bullets are "- ", tasks "- [ ]", tables are GFM with a header row; dates in note text DD.MM.YYYY (fields like due_date stay YYYY-MM-DD), times HH:MM; people by name; product names plain; no HTML, no emoji headings. Titles are short, with no date in them. Activity descriptions are one or two lines, a "- [ ]" checklist for steps, no headings.
- Answer in the language the user writes in (German or English). Be short and concrete: bullets, names, dates. No filler.
- Sensitive notes show only their title; never try to get around that.
- If the request is unclear (which account?), ask one short question instead of guessing."""

# What a user should know when picking a model for tool use (shown in the UI).
MODEL_ADVICE = (
    "Tool calling needs a model that supports it. Local: gemma4 works for lookups and simple creates; for long "
    "multi-step work a larger tool-capable model (qwen3, llama3.1 70B, mistral-small) is more reliable. "
    "gemma3 and most German fine-tunes cannot call tools. Through an external API: Claude and GPT-4 class models are the "
    "most reliable but receive the text the agent reads (not sensitive notes)."
)


class AgentError(Exception):
    pass


class AgentStopped(Exception):
    pass


StepUpdate = Callable[[int, Dict[str, Any]], None]
_STOP: ContextVar[Optional[Event]] = ContextVar("agent_stop", default=None)
_BOB_UPDATE: ContextVar[Optional[StepUpdate]] = ContextVar("agent_bob_update", default=None)


def _check_stopped() -> None:
    event = _STOP.get()
    if event is not None and event.is_set():
        raise AgentStopped


# --------------------------------------------------------------------------- tools


def _all_tools() -> Dict[str, Dict[str, Any]]:
    """Every tool the agent may be offered: not excluded, no base64 files, its feature switched on and not turned off
    by hand in Settings → MCP → Tools (the same choice MCP clients get)."""
    from app.api import mcp_features
    from app.api.mcp import TOOLS

    allowed = set(mcp_features.offered_tool_names([t["name"] for t in TOOLS]))
    out = {}
    for tool in TOOLS:
        if tool["name"] not in allowed:
            continue
        props = (tool.get("inputSchema") or {}).get("properties") or {}
        if tool["name"] in EXCLUDED_TOOLS or any("base64" in key for key in props):
            continue
        out[tool["name"]] = tool
    return out


def tool_kind(name: str) -> str:
    from app.api.mcp import _tool_kind

    return _tool_kind(name)


def scope_for(provider: Optional[Dict[str, Any]]) -> str:
    """local for the built-in Ollama, external for everything else (Claude, ChatGPT, Bob)."""
    return "local" if not provider or provider.get("id") == agent_providers.LOCAL_ID or not provider.get("external", True) else "external"


def tool_limit(scope: str) -> Optional[int]:
    """No hard limit in either scope; see ``token_hint`` for the local note."""
    return None


def token_hint(scope: str) -> Optional[int]:
    """Tokens of tool definitions above which the settings explain the cost for the local model (None: no note)."""
    return TOOL_TOKENS_HINT if scope == "local" else None


def ollama_context(messages: List[Dict[str, Any]], tools: List[Dict[str, Any]]) -> int:
    """num_ctx for one local turn: the system prompt, chat and tool definitions plus room for the answer, rounded up to
    2048, at least OLLAMA_MIN_CTX (the old fixed value) and at most OLLAMA_MAX_CTX. Characters / 3.5 is a cautious
    token estimate. Without this, a big tool selection (Everything is about 27,000 tokens) would not fit."""
    used = int(len(json.dumps(messages, ensure_ascii=False)) / 3.5) + int(len(json.dumps(tools, ensure_ascii=False)) / 3.5)
    needed = -(-(used + OLLAMA_ANSWER_RESERVE) // 2048) * 2048
    return max(OLLAMA_MIN_CTX, min(OLLAMA_MAX_CTX, needed))


def presets() -> List[Dict[str, str]]:
    """The presets the user can pick for the AI Bubbler: the small day-to-day set and the MCP presets."""
    from app.api import mcp_features

    small = {"key": SMALL_PRESET, "label": "Small model",
             "description": "The 25 day-to-day tools (plus the two wiki tools while Personal sources is on): best for small local models."}
    return [small] + [{"key": k, "label": label, "description": text} for k, label, text in mcp_features.PRESETS]


def _preset_names(key: str) -> List[str]:
    from app.api import mcp_features

    if key == SMALL_PRESET:
        return list(DEFAULT_TOOLS)
    return sorted(mcp_features.preset_tools(key))


def preset_count(key: str) -> int:
    """How many tools a preset offers now (after the feature switches and Settings → MCP → Tools)."""
    available = _all_tools()
    return len(available) if key == "all" else sum(1 for n in _preset_names(key) if n in available)


def preset_tokens(key: str) -> int:
    """About how many tokens the definitions of a preset's offered tools cost (as in Settings → MCP)."""
    from app.api import mcp_features

    available = _all_tools()
    costs = mcp_features.tool_costs()
    names = list(available) if key == "all" else [n for n in _preset_names(key) if n in available]
    return sum(costs.get(n, 0) for n in names)


def validate_preset(key: str) -> str:
    keys = [p["key"] for p in presets()]
    if key not in keys:
        raise ValueError(f"Unknown preset '{key}'. Use one of: {', '.join(keys)}.")
    return key


def active_preset(scope: str = "local") -> str:
    """The preset in use for ``scope``: a stored preset, the scope's default when nothing is stored, else custom."""
    stored = agent_providers.get_tools_preset(scope)
    if stored and stored in {p["key"] for p in presets()}:
        return stored
    return DEFAULT_PRESET[scope] if agent_providers.get_tools(scope) is None else CUSTOM_PRESET


def active_tool_names(scope: str = "local") -> List[str]:
    """The tools the agent may use now: the preset in use (default: small for local, all for external) or the
    user's own list, minus whatever is not offered (feature switches, Settings → MCP → Tools). No hard limit."""
    available = _all_tools()
    preset = active_preset(scope)
    if preset == CUSTOM_PRESET:
        names = agent_providers.get_tools(scope) or []
    elif preset == "all":
        names = list(available)
    else:
        names = _preset_names(preset)
    return [n for n in dict.fromkeys(names) if n in available]


def validate_tools(names: List[str], scope: str = "local") -> List[str]:
    """Raise ValueError when the selection names a tool that is not offered."""
    names = list(dict.fromkeys(branding.canonical_tool_name(n) for n in names))
    unknown = [n for n in names if n not in _all_tools()]
    if unknown:
        raise ValueError(f"Not available to the assistant: {', '.join(unknown)}")
    return names


def catalog(scope: str = "local") -> List[Dict[str, Any]]:
    """Every tool the user can choose from: name, description, kind (read|write|delete) and whether it is selected."""
    from app.api import mcp_features

    selected = set(active_tool_names(scope))
    costs = mcp_features.tool_costs()
    return [{"name": n, "description": t["description"], "kind": tool_kind(n), "selected": n in selected, "default": n in DEFAULT_TOOLS,
             "tokens": costs.get(n, 0)}
            for n, t in sorted(_all_tools().items())]


def tool_specs(scope: str = "local") -> List[Dict[str, Any]]:
    """[{name, description, schema, write}] for the tools the agent may use."""
    available = _all_tools()
    specs = []
    pinned = ACCOUNT_SCOPE.get()
    for name in active_tool_names(scope):
        tool = available[name]
        if pinned is not None and not account_scope_allows(name, tool):
            continue
        schema = dict(tool["inputSchema"])
        schema.pop("additionalProperties", None)
        if pinned is not None and "account_id" in (schema.get("properties") or {}) and not name.startswith("bublex_update_"):
            # the account is fixed: the model neither sees nor needs the argument
            schema["properties"] = {k: v for k, v in schema["properties"].items() if k != "account_id"}
            schema["required"] = [r for r in schema.get("required", []) if r != "account_id"]
        specs.append({"name": name, "description": tool["description"], "schema": schema, "write": is_write(name)})
    return specs


def is_write(name: str) -> bool:
    """Everything that is not a plain read waits for the user's confirmation (create, update, delete, import)."""
    return tool_kind(name) != "read"


def _is_write_call(call: Dict[str, Any]) -> bool:
    if branding.canonical_tool_name(call["name"]) == "bublex_merge_notes" and call["arguments"].get("dry_run") is True:
        return False
    return is_write(call["name"])


# Run by the server itself after the user ticked a customer on the confirmation card; the model cannot call them.
INTERNAL_TOOLS = ["bublex_create_customer", "bublex_update_customer"]

# Set for one chat turn by POST /api/agent/chat (body include_private): cross-account tools then also see personal accounts.
INCLUDE_PRIVATE: ContextVar[bool] = ContextVar("agent_include_private", default=False)


# Set for one chat turn by POST /api/agent/chat (body account_id): the "Account Bubbler". Every tool call is then
# pinned to this one account, whatever the model writes into the arguments.
ACCOUNT_SCOPE: ContextVar[Optional[int]] = ContextVar("agent_account_scope", default=None)

# Tools that read or change things across accounts (or whole accounts): not offered in an account chat.
ACCOUNT_SCOPE_EXCLUDED = {
    "bublex_find", "bublex_list_accounts", "bublex_create_account", "bublex_delete_account", "bublex_archive", "bublex_restore",
    "bublex_get_person_overview", "bublex_get_customer_overview", "bublex_create_person", "bublex_update_person",
    "bublex_delete_person", "bublex_create_customer", "bublex_update_customer", "bublex_delete_customer",
    "bublex_merge_notes", "bublex_get_week_review", "bublex_get_manager_report_data", "bublex_get_notifications",
    "bublex_get_cleanup", "bublex_get_product_heatmap", "bublex_get_opportunity_summary",
}
# Arguments that name one record of an account: the record must belong to the pinned account.
_OWNED_ID_ARGS = {
    "note_id": "note", "source_note_id": "note", "target_note_id": "note", "under_note_id": "note", "parent_note_id": "note",
    "action_item_id": "activity", "opportunity_id": "opportunity",
}


def account_scope_allows(name: str, spec: Optional[Dict[str, Any]]) -> bool:
    """A tool is offered in an account chat when it can be pinned: it takes an account_id, or names a note, activity or
    opportunity of an account (checked on every call), and it does not work across accounts."""
    if name in ACCOUNT_SCOPE_EXCLUDED or not spec:
        return False
    props = (spec.get("inputSchema") or {}).get("properties") or {}
    return "account_id" in props or any(k in props for k in _OWNED_ID_ARGS)


def _record_account(db: Session, kind: str, value: Any) -> Optional[int]:
    from app.models.action_item import ActionItem
    from app.models.note import Note
    from app.models.opportunity import Opportunity

    try:
        model = {"opportunity": Opportunity, "note": Note}.get(kind, ActionItem)
        row = db.query(model).filter(model.id == int(value)).first()
    except (TypeError, ValueError):
        row = None
    return getattr(row, "account_id", None) if row else None


def scope_violation(db: Session, name: str, arguments: Dict[str, Any], account_id: int) -> Optional[str]:
    """None when the call stays on the account; otherwise the refusal text. Pins account_id in ``arguments``."""
    spec = next((t for t in _all_tools().values() if t["name"] == name), None)
    props = ((spec or {}).get("inputSchema") or {}).get("properties") or {}
    if "account_id" in props:
        # update_* tools use account_id as "move to this account": never to another one
        if name.startswith("bublex_update_") and arguments.get("account_id") not in (None, account_id):
            return "This chat is limited to one account; records cannot be moved to another account."
        if not name.startswith("bublex_update_"):
            arguments["account_id"] = account_id
            if name == "bublex_get_account_overview":
                arguments.pop("name", None)
    for key, kind in _OWNED_ID_ARGS.items():
        values = arguments.get(key)
        if values in (None, ""):
            continue
        for value in (values if isinstance(values, list) else [values]):
            owner = _record_account(db, kind, value)
            if owner is not None and owner != account_id:
                return f"The {kind} {value} belongs to another account. This chat is limited to one account."
            if owner is None:
                return f"The {kind} {value} was not found on this account."
    for value in [v for key in ("note_ids", "add_note_ids", "remove_note_ids") for v in arguments.get(key) or []]:
        owner = _record_account(db, "note", value)
        if owner is not None and owner != account_id:
            return f"The note {value} belongs to another account. This chat is limited to one account."
    return None


def run_tool(db: Session, name: str, arguments: Dict[str, Any], internal: bool = False, scope: str = "local") -> Tuple[str, bool]:
    """(text, ok). Only the agent's own tool list for ``scope`` can run (plus INTERNAL_TOOLS when the server asks)."""
    from app.api.mcp import TOOL_HANDLERS

    name = branding.canonical_tool_name(name)  # old synaptik_* names still work
    if name not in active_tool_names(scope) and not (internal and name in INTERNAL_TOOLS):
        return f"Tool {name} is not available to the agent.", False
    handler = TOOL_HANDLERS.get(name)
    if handler is None:
        return f"Unknown tool {name}.", False
    arguments = dict(arguments or {})
    pinned = ACCOUNT_SCOPE.get()
    if pinned is not None and not internal:
        if not account_scope_allows(name, _all_tools().get(name)):
            return f"Tool {name} is not available in an account chat.", False
        refusal = scope_violation(db, name, arguments, pinned)
        if refusal:
            return refusal, False
    if name == "bublex_find":
        # Small models narrow `types` to the wrong kind (a customer contact searched under `people`) and then
        # report "not found". The lookup is cheap: always search accounts, people, customers and notes.
        arguments.pop("types", None)
    if name == "bublex_get_note":
        arguments.setdefault("content_limit", 4500)
    # The user's switch decides, never the model: a model that writes include_private=true into a
    # tool call must not reach personal accounts when the "Include private" chip is off.
    spec = next((t for t in __import__("app.api.mcp", fromlist=["TOOLS"]).TOOLS if t["name"] == name), None)
    if spec and "include_private" in (spec.get("inputSchema", {}).get("properties") or {}):
        arguments["include_private"] = bool(INCLUDE_PRIVATE.get())
    try:
        with entity_history.event_source("assistant"):
            result = handler(db, arguments)
    except ai_activity.AiStopped:
        db.rollback()  # the user stopped a model call inside the tool: nothing of it is kept, the run ends
        raise
    except (TypeError, ValueError, KeyError) as exc:
        db.rollback()
        return f"Invalid arguments: {exc}", False
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        logger.exception("Agent tool %s failed", name)
        return f"The tool failed: {exc}", False
    return format_result(result, TOOL_RESULT_LIMIT), True


# --------------------------------------------------------------------------- customers from e-mail addresses

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_NAME_BEFORE = re.compile(r"([A-ZÄÖÜ][\wäöüßéèáàç.'\-]+(?:\s+[A-ZÄÖÜ][\wäöüßéèáàç.'\-]+){0,3})\s*[<(\[]\s*$")


def internal_domains() -> List[str]:
    """Your own e-mail domains (``BUBLEX_INTERNAL_DOMAINS``, comma separated, e.g. ``acme.example``): addresses there are
    colleagues, not customer contacts. Empty by default; colleagues saved as a person are skipped by their address anyway."""
    from app import branding

    return [d.strip().lower().lstrip("@") for d in (branding.env("INTERNAL_DOMAINS") or "").split(",") if d.strip()]


def _name_from_email(email: str) -> str:
    local = email.split("@")[0]
    parts = [p for p in re.split(r"[._\-+]+", local) if p and not p.isdigit()]
    return " ".join(p.capitalize() for p in parts) or email


def customer_candidates(db: Session, texts: List[str]) -> List[Dict[str, Any]]:
    """External e-mail addresses in `texts` that look like customer contacts.

    Each: {name, email, customer_id|None}. ``customer_id`` is set when a customer contact with that e-mail
    already exists. Colleagues (a person with that e-mail) and addresses of your own domains (``BUBLEX_INTERNAL_DOMAINS``) are skipped. Deterministic: no model.
    """
    from app.models.customer import Customer
    from app.models.person import Person

    internal = internal_domains()
    found: Dict[str, str] = {}
    for text in texts:
        for match in _EMAIL.finditer(text or ""):
            email = match.group(0).strip(".").lower()
            domain = email.split("@")[1]
            if any(domain == d or domain.endswith("." + d) for d in internal) or email in found:
                continue
            before = _NAME_BEFORE.search(text[max(0, match.start() - 60):match.start()])
            found[email] = before.group(1).strip() if before else _name_from_email(email)
    if not found:
        return []
    colleagues = {(p.email or "").lower() for p in db.query(Person).filter(Person.email.isnot(None)).all()}
    existing = {(c.email or "").lower(): c.id for c in db.query(Customer).filter(Customer.email.isnot(None)).all()}
    return [{"name": name, "email": email, "customer_id": existing.get(email)}
            for email, name in found.items() if email not in colleagues]


def _scan_texts(call: Dict[str, Any], transcript: List[Dict[str, Any]]) -> List[str]:
    texts = [v for v in (call.get("arguments") or {}).values() if isinstance(v, str)]
    last_user = next((t["content"] for t in reversed(transcript) if t["role"] == "user"), "")
    return [last_user] + texts


def apply_customers(call: Dict[str, Any], chosen: List[Dict[str, Any]], execute: Callable) -> None:
    """Create (or reuse) the customers the user ticked, link them to the account and to the new note/activity."""
    account_id = (call.get("arguments") or {}).get("account_id")
    ids: List[int] = list((call["arguments"].get("customer_ids") or []))
    for item in chosen:
        email, name = (item.get("email") or "").strip(), (item.get("name") or "").strip()
        if not email or not name:
            continue
        customer_id = item.get("customer_id")
        if customer_id:
            if account_id:
                args = {"customer_id": customer_id, "add_account_ids": [account_id]}
                execute({"name": "bublex_update_customer", "arguments": args}, internal=True)
        else:
            args = {"name": name, "email": email, **({"account_ids": [account_id]} if account_id else {})}
            text, ok = execute({"name": "bublex_create_customer", "arguments": args}, internal=True)
            if ok:
                try:
                    created = json.loads(text)
                    customer_id = (created.get("customer") or (created.get("existing") or [{}])[0]).get("id")
                except (ValueError, AttributeError, IndexError):
                    customer_id = None
        if customer_id and customer_id not in ids:
            ids.append(customer_id)
    if ids:
        call["arguments"]["customer_ids"] = ids


# --------------------------------------------------------------------------- providers


def _post(url: str, *, optional_params: Tuple[str, ...] = (), **kwargs: Any) -> Dict[str, Any]:
    """One provider request. Inside a run that can be stopped (the Bubbler stream, or any request tracked in
    ``ai_activity``) a stop closes the connection, so the provider stops writing, and raises AgentStopped. A short
    outage of the provider is tried again (``ai_http.wait_to_retry``)."""
    from app.services.ai_switch import require_ai

    require_ai()  # AI switched off: nothing is sent to a provider
    stop = _STOP.get()
    tries = 0
    while True:
        tries += 1
        try:
            if stop is None:
                with httpx.Client(timeout=HTTP_TIMEOUT) as client:
                    response = client.post(url, **kwargs)
            else:
                _check_stopped()
                try:
                    response = ai_http.post(url, stop=stop, timeout=HTTP_TIMEOUT, **kwargs)
                except ai_activity.AiStopped:
                    raise AgentStopped from None
        except httpx.HTTPError as exc:
            raise AgentError(f"Could not reach {url}: {exc}") from exc
        if not ai_http.wait_to_retry(response.status_code, tries, stop):
            break
    if response.status_code >= 400:
        lower = response.text[:300].lower()
        if (response.status_code in (400, 422) and any(key in lower for key in optional_params)
                and re.search(r"unsupported|not support|unknown|unrecognized|extra inputs|unexpected", lower)):
            body = {key: value for key, value in kwargs.pop("json").items() if key not in optional_params}
            return _post(url, json=body, **kwargs)
        raise AgentError(f"The provider answered {ai_http.error_text(response)}")
    try:
        return response.json()
    except ValueError as exc:
        raise AgentError("The provider returned an invalid response.") from exc


def _args(value: Any) -> Dict[str, Any]:
    if isinstance(value, dict):
        return value
    try:
        parsed = json.loads(value or "{}")
        return parsed if isinstance(parsed, dict) else {}
    except ValueError:
        return {}


def _ollama_turn(provider: Dict[str, Any], system: str, transcript: List[Dict[str, Any]], specs: List[Dict[str, Any]]) -> Dict[str, Any]:
    messages: List[Dict[str, Any]] = [{"role": "system", "content": system}]
    for item in transcript:
        if item["role"] == "assistant" and item.get("tool_calls"):
            messages.append({"role": "assistant", "content": item.get("content") or "",
                             "tool_calls": [{"function": {"name": c["name"], "arguments": c["arguments"]}} for c in item["tool_calls"]]})
        elif item["role"] == "tool":
            messages.append({"role": "tool", "tool_name": item.get("name"), "content": item["content"]})
        else:
            messages.append({"role": item["role"], "content": item["content"]})
    body = {
        "model": provider["model"], "messages": messages, "stream": False,
        "tools": [{"type": "function", "function": {"name": s["name"], "description": s["description"], "parameters": s["schema"]}} for s in specs],
    }
    body["options"] = {"num_ctx": ollama_context(messages, body["tools"])}
    data = _post(f"{provider['base_url']}/api/chat", json=body)
    message = data.get("message") or {}
    calls = [{"id": f"call_{uuid.uuid4().hex[:8]}", "name": (c.get("function") or {}).get("name", ""), "arguments": _args((c.get("function") or {}).get("arguments"))}
             for c in message.get("tool_calls") or []]
    return {"content": message.get("content") or "", "tool_calls": calls}


def _openai_request(provider: Dict[str, Any], system: str, transcript: List[Dict[str, Any]], specs: List[Dict[str, Any]]) -> Tuple[str, Dict[str, Any], Dict[str, str], Tuple[str, ...]]:
    """URL, JSON body, headers and optional body keys (dropped on a "not supported" answer) of one OpenAI-compatible turn."""
    messages: List[Dict[str, Any]] = [{"role": "system", "content": system}]
    for item in transcript:
        if item["role"] == "assistant" and item.get("tool_calls"):
            messages.append({"role": "assistant", "content": item.get("content") or None,
                             "tool_calls": [{"id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": json.dumps(c["arguments"])}} for c in item["tool_calls"]]})
        elif item["role"] == "tool":
            messages.append({"role": "tool", "tool_call_id": item["tool_call_id"], "content": item["content"]})
        else:
            messages.append({"role": item["role"], "content": item["content"]})
    body = {
        "model": provider["model"], "messages": messages,
        "tools": [{"type": "function", "function": {"name": s["name"], "description": s["description"], "parameters": s["schema"]}} for s in specs],
    }
    if not specs:
        body.pop("tools")
    if _GPT_REASONING.match(provider["model"]) and "-chat-latest" not in provider["model"]:
        body["reasoning_effort"] = "medium"
    headers = {"Authorization": f"Bearer {provider.get('api_key', '')}"} if provider.get("api_key") else {}
    return f"{provider['base_url']}/chat/completions", body, headers, ("reasoning_effort",) if "reasoning_effort" in body else ()


def _openai_turn(provider: Dict[str, Any], system: str, transcript: List[Dict[str, Any]], specs: List[Dict[str, Any]]) -> Dict[str, Any]:
    url, body, headers, optional = _openai_request(provider, system, transcript, specs)
    data = _post(url, json=body, headers=headers, optional_params=optional)
    message = (data.get("choices") or [{}])[0].get("message") or {}
    calls = [{"id": c.get("id") or f"call_{uuid.uuid4().hex[:8]}", "name": (c.get("function") or {}).get("name", ""), "arguments": _args((c.get("function") or {}).get("arguments"))}
             for c in message.get("tool_calls") or []]
    return {"content": message.get("content") or "", "tool_calls": calls}


def _anthropic_request(provider: Dict[str, Any], system: str, transcript: List[Dict[str, Any]], specs: List[Dict[str, Any]], max_tokens: int = 4096) -> Tuple[str, Dict[str, Any], Dict[str, str], Tuple[str, ...]]:
    """URL, JSON body, headers and optional body keys of one Claude turn (see ``_openai_request``)."""
    messages: List[Dict[str, Any]] = []
    model = provider["model"]
    effort = _CLAUDE_EFFORT.match(model)
    origin = [provider.get("id"), model]
    for item in transcript:
        if item["role"] == "assistant" and item.get("tool_calls"):
            blocks: List[Dict[str, Any]] = [{"type": "text", "text": item["content"]}] if item.get("content") else []
            blocks += [{"type": "tool_use", "id": c["id"], "name": c["name"], "input": c["arguments"]} for c in item["tool_calls"]]
            if item.get("anthropic_origin") == origin and item.get("anthropic_blocks"):
                blocks = item["anthropic_blocks"]  # Claude requires signed thinking blocks in their original order.
            messages.append({"role": "assistant", "content": blocks})
        elif item["role"] == "tool":
            block = {"type": "tool_result", "tool_use_id": item["tool_call_id"], "content": item["content"]}
            if messages and messages[-1]["role"] == "user" and isinstance(messages[-1]["content"], list):
                messages[-1]["content"].append(block)  # several results go into one user turn
            else:
                messages.append({"role": "user", "content": [block]})
        else:
            messages.append({"role": item["role"], "content": item["content"]})
    body = {
        "model": provider["model"], "max_tokens": max_tokens, "system": system, "messages": messages,
        "tools": [{"name": s["name"], "description": s["description"], "input_schema": s["schema"]} for s in specs],
    }
    if not specs:
        body.pop("tools")
    if effort:
        body["output_config"] = {"effort": "medium"}
        if max_tokens == 4096:
            body["max_tokens"] = 16000
    if _CLAUDE_ADAPTIVE_4.match(model):
        body["thinking"] = {"type": "adaptive"}
    headers = {"x-api-key": provider.get("api_key", ""), "anthropic-version": "2023-06-01"}
    return f"{provider['base_url']}/v1/messages", body, headers, tuple(key for key in ("output_config", "thinking") if key in body)


def _anthropic_turn(provider: Dict[str, Any], system: str, transcript: List[Dict[str, Any]], specs: List[Dict[str, Any]], max_tokens: int = 4096) -> Dict[str, Any]:
    origin = [provider.get("id"), provider["model"]]
    url, body, headers, optional = _anthropic_request(provider, system, transcript, specs, max_tokens)
    data = _post(url, json=body, headers=headers, optional_params=optional)
    blocks = data.get("content") or []
    text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
    calls = [{"id": b["id"], "name": b["name"], "arguments": b.get("input") or {}} for b in blocks if b.get("type") == "tool_use"]
    replay = {"anthropic_origin": origin, "anthropic_blocks": blocks} if calls and any(b["type"] in ("thinking", "redacted_thinking") for b in blocks) else {}
    return {"content": text, "tool_calls": calls, **replay}


def _sse_events(lines: Iterator[str]) -> Iterator[Dict[str, Any]]:
    """The JSON payloads of a server-sent-events answer (``data: {...}`` lines); ``[DONE]`` ends it."""
    for line in lines:
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            return
        try:
            event = json.loads(data)
        except ValueError:
            continue
        if isinstance(event, dict):
            yield event


def stream_text(provider: Dict[str, Any], system: str, transcript: List[Dict[str, Any]], max_tokens: int = 16000,
                stop: Optional[Event] = None) -> Iterator[str]:
    """Yield the answer of a Claude or OpenAI-compatible provider piece by piece (``stream: true``, no tools).

    A set ``stop`` flag or closing the generator closes the connection, so the provider stops writing; the flag
    raises ``ai_activity.AiStopped``. Provider and network errors raise AgentError. Like ``_post``, a request that is
    refused because of an optional key (``reasoning_effort``, ``thinking``, ...) is sent again without it, and a
    short outage is tried again."""
    kind = provider["kind"]
    if kind == "anthropic":
        url, body, headers, optional = _anthropic_request(provider, system, transcript, [], max_tokens)
    elif kind == "openai":
        url, body, headers, optional = _openai_request(provider, system, transcript, [])
    else:
        raise AgentError(f"{provider.get('name') or kind} cannot stream.")
    body["stream"] = True
    tries = 0
    while True:
        tries += 1
        try:
            lines = ai_http.post_lines(url, stop=stop, timeout=HTTP_TIMEOUT, json=body, headers=headers)
            for event in _sse_events(lines):
                if kind == "anthropic":
                    if event.get("type") == "error":
                        raise AgentError(f"The provider answered an error: {str((event.get('error') or {}).get('message') or event)[:300]}")
                    delta = event.get("delta") or {}
                    text = delta.get("text") if event.get("type") == "content_block_delta" and delta.get("type") == "text_delta" else ""
                    if event.get("type") == "message_stop":
                        return
                else:
                    if event.get("error"):
                        raise AgentError(f"The provider answered an error: {str(event['error'])[:300]}")
                    text = ((event.get("choices") or [{}])[0].get("delta") or {}).get("content") or ""
                if text:
                    yield text
            return
        except httpx.HTTPStatusError as exc:
            lower = exc.response.text[:300].lower()
            retry = exc.response.status_code in (400, 422) and any(key in lower for key in optional) \
                and re.search(r"unsupported|not support|unknown|unrecognized|extra inputs|unexpected", lower)
            if retry:
                body = {key: value for key, value in body.items() if key not in optional}
                optional = ()
                continue
            if ai_http.wait_to_retry(exc.response.status_code, tries, stop):
                continue
            raise AgentError(f"The provider answered {ai_http.error_text(exc.response)}") from exc
        except httpx.HTTPError as exc:
            raise AgentError(f"Could not reach {url}: {exc}") from exc


def bob_workspace() -> None:
    """Write the managed Bob workspace: the selected read tools auto-approved, every other Bublex tool disabled for Bob."""
    from app.api.mcp import TOOL_HANDLERS
    from app.database import SessionLocal
    from app.services.mcp_token import get_or_create_token

    reads = [n for n in active_tool_names("external") if not is_write(n)]
    db = SessionLocal()
    try:
        token = get_or_create_token(db)
    finally:
        db.close()
    bob_shell.write_workspace(token, os.getenv("BACKEND_PORT", "8000"), reads, list(TOOL_HANDLERS))


def _bob_step_name(name: str) -> str:
    return name[len(bob_shell.TOOL_PREFIX):] if name.startswith(bob_shell.TOOL_PREFIX) else name


def _bob_turn(provider: Dict[str, Any], system: str, transcript: List[Dict[str, Any]], specs: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Bob runs the whole read-only tool conversation itself; changes come back as proposals for the review card."""
    write_specs = [s for s in specs if s["write"]]
    # Right after a change was run or cancelled Bob only reports it in text: a model that is allowed to propose again
    # tends to propose the very same change a second time.
    report_only = bool(transcript) and transcript[-1]["role"] == "tool"
    if report_only:
        write_specs = []
    try:
        bob_workspace()
        prompt = bob_shell.build_prompt(system, transcript, write_specs, bool(write_specs))
        on_step = _BOB_UPDATE.get()
        stop = _STOP.get()
        live: Dict[str, Any] = {}
        if on_step:
            live["on_step"] = lambda i, step: on_step(i, {**step, "tool": _bob_step_name(step["tool"])})
        if stop is not None:
            live["stop"] = stop  # a stop kills the Bob process (and its children)
        parsed = bob_shell.run_turn(provider["api_key"], prompt, write_kind=is_write, **live)
    except bob_shell.BobError as exc:
        raise AgentError(str(exc)) from exc
    text, calls, problems = bob_shell.parse_proposals(parsed["text"], [s["name"] for s in write_specs])
    if report_only:
        problems = []  # blocks in a report-only answer are ignored without a warning
    if problems:
        text = (text + "\n\n" if text else "") + "\n".join(f"_{p}_" for p in problems)
    steps = [{**st, "tool": _bob_step_name(st["tool"])} for st in parsed["steps"]]
    return {"content": text, "tool_calls": calls, "steps": steps, "cost": parsed["cost"]}


_TURNS = {"ollama": _ollama_turn, "openai": _openai_turn, "anthropic": _anthropic_turn, "bob": _bob_turn}


def resolve_provider(provider_id: Optional[str], model: Optional[str], db: Session) -> Dict[str, Any]:
    """The built-in local Ollama (id ``local-ollama``) or a stored external provider."""
    if not provider_id or provider_id == agent_providers.LOCAL_ID:
        from app.services.ollama_service import OllamaService

        ollama = OllamaService()
        return {"id": agent_providers.LOCAL_ID, "name": "Local Ollama", "kind": "ollama", "base_url": ollama.base_url.rstrip("/"),
                "model": model or ollama.model, "api_key": "", "external": False}
    provider = agent_providers.get_provider(provider_id)
    if provider is None:
        raise AgentError("Unknown provider")
    if provider["kind"] == "bob":
        if not provider.get("api_key"):
            raise AgentError("Bob has no API key yet. Import the key in the assistant settings.")
        return {**provider, "model": "Bob Shell", "base_url": "", "external": True}
    try:  # the file can be edited by hand: the URL rule is checked again at use time
        provider = {**provider, "base_url": agent_providers.normalize_url(provider["kind"], provider["base_url"])}
    except ValueError as exc:
        raise AgentError(str(exc)) from exc
    return {**provider, "model": model or provider["model"], "external": True}


def system_prompt(scope: str = "local") -> str:
    """The user's prompt (or the default) plus the writing rules, which are always added so notes stay structured."""
    from app.services import content_guidelines

    base = (agent_providers.get_system_prompt() or DEFAULT_SYSTEM_PROMPT).replace("{today}", date.today().isoformat())
    return base + "\n\n" + content_guidelines.ASSISTANT_RULES + wiki_prompt(scope) + account_scope_prompt()


WIKI_PROMPT = ("\n\nWIKI: the user keeps a wiki with general knowledge (products, features, standard answers, methods). "
               "For a question about what something is, how it works or how to answer a customer, call bublex_search_wiki "
               "first. The passage in a search result is only an excerpt of the page: unless the best hit says whole_page "
               "true, open that page with bublex_get_wiki_page before you answer, and answer from the page, not from the "
               "passage (details such as steps, conditions, limits and prices are often further down). Name the page you "
               "used and link it with its url, like [Page title](/wiki/...). The wiki is background knowledge: what "
               "happened with a customer is in the notes and activities, not in the wiki.")

# Sent once in a run when the model answers after a wiki search without opening a page whose passage was cut
# (issue #99: a local model answered from the short passage and left out a detail further down the page).
WIKI_CHECK_PROMPT = ("\n\nWIKI CHECK: you searched the wiki but did not open a page, and the passage of the best hit is only "
                     "part of the page \"{slug}\". Call bublex_get_wiki_page with slug \"{slug}\" now and answer from the "
                     "whole page. Only if the passage already holds the complete answer, give your answer again without a tool.")


def _cut_wiki_hit(text: str) -> Optional[str]:
    """The slug of the best hit of a bublex_search_wiki result when its passage is not the whole page, else None."""
    try:
        pages = json.loads(text).get("pages") or []
    except (ValueError, AttributeError):
        return None
    best = pages[0] if pages and isinstance(pages[0], dict) else {}
    return str(best["slug"]) if best.get("slug") and not best.get("whole_page") else None


def wiki_prompt(scope: str = "local") -> str:
    """How to use the wiki, added while the wiki search is one of the agent's tools (empty otherwise)."""
    try:
        return WIKI_PROMPT if "bublex_search_wiki" in active_tool_names(scope) else ""
    except Exception:  # noqa: BLE001 - the prompt must never fail because of the tool list
        return ""


def account_scope_prompt() -> str:
    """Extra rules for the Account Bubbler (empty in the normal chat)."""
    if ACCOUNT_SCOPE.get() is None:
        return ""
    return ("\n\nACCOUNT CHAT: this conversation is about ONE account only (account id " + str(ACCOUNT_SCOPE.get()) + "). "
            "Every question refers to that account; the tools are already limited to it and you do not pass an account_id. "
            "Never answer about other accounts; if asked, say this chat only covers this account and the general Bubbler can answer it.")


# --------------------------------------------------------------------------- loop


def run(db: Session, provider: Dict[str, Any], transcript: List[Dict[str, Any]], approved: Optional[bool] = None,
        customers: Optional[List[Dict[str, Any]]] = None, *, stop: Optional[Event] = None,
        on_step: Optional[StepUpdate] = None) -> Dict[str, Any]:
    """Advance the conversation, optionally reporting tool progress as each call runs."""
    transcript = deepcopy(transcript)
    steps: List[Dict[str, Any]] = []
    scope = scope_for(provider)
    specs = tool_specs(scope)
    turn = _TURNS[provider["kind"]]
    system = system_prompt(scope)
    cost = 0.0
    streaming = stop is not None
    if stop is None:
        # the plain API (POST /agent/chat): stopped through the request (dock X, ai_activity.cancel) all the same
        outer = ai_activity.current_scope()
        stop = outer.event if outer is not None else Event()
    # the dock's "AI busy" indicator: "Bubbler · Claude"
    activity_feature = "account_bubbler" if ACCOUNT_SCOPE.get() is not None else "bubbler"
    activity_provider = (provider.get("name") or provider.get("id")) if provider.get("external") else "Ollama"

    # the wiki check (WIKI_CHECK_PROMPT): a search whose best passage was cut, a page read, the one reminder sent
    wiki_state: Dict[str, Any] = {"cut": None, "read": False, "reminded": False}

    def execute(call: Dict[str, Any], *, internal: bool = False, declined: bool = False) -> Tuple[str, bool]:
        _check_stopped()
        name, args = call["name"], call["arguments"]
        step = {"tool": name, "arguments": args, "write": _is_write_call(call), "ok": False}
        index = len(steps)
        steps.append(step)
        if on_step and not declined:
            on_step(index, {**step, "running": True})
        if declined:
            text, ok = "The user declined this change. Do not retry it; ask what they want instead.", False
        elif internal:
            text, ok = run_tool(db, name, args, internal=True)
        else:
            text, ok = run_tool(db, name, args, scope=scope)
        step.update(ok=ok, result=text, **({"declined": True} if declined else {}))
        if ok and name == "bublex_search_wiki":
            wiki_state["cut"] = wiki_state["cut"] or _cut_wiki_hit(text)
        elif ok and name == "bublex_get_wiki_page":
            wiki_state["read"] = True
        if not internal:
            transcript.append({"role": "tool", "tool_call_id": call["id"], "name": name, "content": text})
        if on_step:
            on_step(index, step)
        return text, ok

    def request(available: List[Dict[str, Any]], prompt: str = system) -> Dict[str, Any]:
        nonlocal cost
        _check_stopped()
        context = compact_transcript(transcript, CONTEXT_BUDGET[scope], is_write)
        offset = len(steps)

        def bob_step(index: int, step: Dict[str, Any]) -> None:
            index += offset
            if index == len(steps):
                steps.append(step)
            else:
                steps[index] = step
            if on_step:
                on_step(index, step)

        token = _BOB_UPDATE.set(bob_step if on_step else None)
        try:
            with ai_activity.track("generate", feature=activity_feature, provider=activity_provider, model=provider.get("model")):
                reply = turn(provider, prompt, context, available)
        finally:
            _BOB_UPDATE.reset(token)
        if len(steps) == offset:  # Bob's completed steps when no callback was used.
            steps.extend(reply.get("steps") or [])
        cost = round(cost + (reply.get("cost") or 0), 4)
        _check_stopped()
        return reply

    def finish(status: str, answer: str = "", **extra: Any) -> Dict[str, Any]:
        return {"status": status, "transcript": compact_transcript(transcript, CONTEXT_BUDGET[scope], is_write),
                "steps": steps, "answer": answer, **({"cost": cost} if cost else {}), **extra}

    def answer(status: str, content: str, **extra: Any) -> Dict[str, Any]:
        if content:
            transcript.append({"role": "assistant", "content": content})
        return finish(status, content, **extra)

    def advance() -> Dict[str, Any]:
        # A previous response may have already run some reads alongside the pending writes.
        for call in _unanswered_calls(transcript):
            write = _is_write_call(call)
            if approved and write and customers and call["name"] in ("bublex_create_note", "bublex_create_action_item"):
                apply_customers(call, customers, execute)
            execute(call, declined=write and not approved)

        declined_now = any(step.get("declined") for step in steps)
        prompt = system
        for n in range(MAX_STEPS[scope]):
            # A declined write gets an answer with no tools, so it cannot be proposed again immediately.
            reply = request([] if declined_now and n == 0 else specs, prompt)
            prompt = system
            calls = reply["tool_calls"]
            if not calls:
                if (wiki_state["cut"] and not wiki_state["read"] and not wiki_state["reminded"]
                        and any(s["name"] == "bublex_get_wiki_page" for s in specs) and n + 1 < MAX_STEPS[scope]):
                    # answered from a cut passage: ask once to open the page (the draft answer is not kept)
                    wiki_state["reminded"] = True
                    prompt = system + WIKI_CHECK_PROMPT.replace("{slug}", wiki_state["cut"])
                    continue
                return answer("done", reply["content"] or "The model returned no answer.")
            transcript.append({"role": "assistant", "content": reply["content"], "tool_calls": calls,
                               **{key: reply[key] for key in ("anthropic_origin", "anthropic_blocks") if key in reply}})
            writes = [call for call in calls if _is_write_call(call)]
            for call in calls:
                if not _is_write_call(call):
                    execute(call)
            if not writes:
                continue
            _check_stopped()
            candidates: List[Dict[str, Any]] = []
            proposed = {str(c["arguments"].get("email", "")).lower() for c in writes if c["name"] == "bublex_create_customer"}
            for call in writes:
                if call["name"] in ("bublex_create_note", "bublex_create_action_item"):
                    for item in customer_candidates(db, _scan_texts(call, transcript)):
                        if item["email"] not in proposed and not any(c["email"] == item["email"] for c in candidates):
                            candidates.append(item)
            return finish("needs_confirmation", reply["content"],
                          pending=[{"id": c["id"], "tool": c["name"], "arguments": c["arguments"]} for c in writes],
                          customer_candidates=candidates)

        finish_prompt = system + "\n\nThe tool round budget is exhausted. Give a final answer using the results already obtained. State what was completed and what remains unchecked or unchanged."
        reply = request([], finish_prompt)
        notice = "This run reached its tool limit."
        content = reply["content"]
        return answer("max_steps", f"{notice}\n\n{content}" if content else notice)

    token = _STOP.set(stop)
    try:
        outer = ai_activity.current_scope()
        # every model request of this run (also one made by a tool) shares the run's stop flag
        with ai_activity.scope(outer.id if outer is not None else None, event=stop):
            return advance()
    except (AgentStopped, AgentError, ai_activity.AiStopped) as exc:
        if isinstance(exc, AgentError) and not streaming:
            raise  # preserve the non-streaming API's HTTP error response
        # Close off unstarted calls so future messages have a valid tool transcript and cannot replay writes.
        stopped = not isinstance(exc, AgentError)
        for call in _unanswered_calls(transcript):
            transcript.append({"role": "tool", "tool_call_id": call["id"], "name": call["name"],
                               "content": "This tool did not run. The request ended."})
        for index, step in enumerate(steps):
            if step.get("running"):
                steps[index] = {**step, "running": False, "result": "No result was received."}
        if stopped:
            return answer("stopped", "Response stopped.")
        return answer("error", "", error=str(exc))
    finally:
        _STOP.reset(token)


def _unanswered_calls(transcript: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Only unmatched calls from the trailing assistant message are pending."""
    done = set()
    for item in reversed(transcript):
        if item["role"] == "tool":
            done.add(item.get("tool_call_id"))
        else:
            return [call for call in item.get("tool_calls") or [] if call["id"] not in done]
    return []


def _get(client: httpx.Client, url: str, **kwargs: Any) -> Dict[str, Any]:
    try:
        response = client.get(url, **kwargs)
    except httpx.HTTPError as exc:
        raise AgentError(f"Could not reach {url}: {exc}") from exc
    if response.status_code in (401, 403):
        raise AgentError("The server refused the API key (check the key and that it may list models).")
    if response.status_code >= 400:
        raise AgentError(f"The provider answered {ai_http.error_text(response)}")
    return response.json()


def list_models(provider: Dict[str, Any]) -> List[str]:
    """Model names the provider offers (discovery): Anthropic and OpenAI-compatible ``/models``, Ollama ``/api/tags``."""
    from app.services.ai_switch import require_ai

    require_ai()  # AI switched off: no request to the provider
    kind, base = provider["kind"], provider["base_url"]
    with httpx.Client(timeout=30.0) as client:
        if kind == "anthropic":
            data = _get(client, f"{base}/v1/models", params={"limit": 100},
                        headers={"x-api-key": provider.get("api_key", ""), "anthropic-version": "2023-06-01"})
            names = [m.get("id") for m in data.get("data") or []]
        else:
            headers = {"Authorization": f"Bearer {provider['api_key']}"} if provider.get("api_key") else {}
            data = _get(client, f"{base}/models", headers=headers)
            names = [m.get("id") for m in (data.get("data") if isinstance(data, dict) else data) or []]
    return sorted({n for n in names if isinstance(n, str) and n})


def test_connection(provider: Dict[str, Any]) -> Dict[str, Any]:
    """One tiny round trip without tools; tells the user whether URL, key and model work."""
    if provider["kind"] == "bob":
        result = bob_shell.check(provider, is_write)
        return {"ok": result["ok"], "message": "Bob is ready." if result["ok"] else next((i["detail"] for i in result["items"] if i["ok"] is False), "Bob is not ready.")}
    try:
        reply = _TURNS[provider["kind"]](provider, "Answer with the single word: ok", [{"role": "user", "content": "ping"}], [])
        return {"ok": True, "message": (reply["content"] or "connected").strip()[:80]}
    except AgentError as exc:
        return {"ok": False, "message": str(exc)}
