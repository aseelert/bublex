"""
Agent chat API
==============

A chat that can use Bublex's own tools (look things up, create notes and activities) with a local or an
external model. Tools run in-process (same handlers as ``/mcp``). Writes always wait for confirmation.
Gated by the feature flag ``agent_chat`` (default off).

    GET    /api/agent/status                 flag, local Ollama state, providers, tools, system prompt, model advice
    POST   /api/agent/chat                   {provider_id?, model?, transcript, approved?} -> status/transcript/steps/answer/pending
    POST   /api/agent/chat/stream            same request, streams NDJSON tool progress and a terminal result
    POST   /api/agent/chat/stream/{run_id}/stop   cancel the active stream, preserving completed changes
    GET    /api/agent/providers              configured external providers (API keys are never returned: has_key)
    POST   /api/agent/providers              add or update {id?, name, kind openai|anthropic|bob, base_url, model, api_key, expires_at (bob)}
                                             anthropic / openai take any https URL (or http on localhost), default https://api.anthropic.com / https://api.openai.com/v1; 422 otherwise
    DELETE /api/agent/providers/{id}
    GET    /api/agent/bob/status             Bob Shell: installed, version, key stored + expiry, Bob's MCP servers, workspace (no cost)
    POST   /api/agent/bob/install            write the Bublex MCP entry into Bublex's own Bob workspace (read tools allowed, rest disabled)
    POST   /api/agent/bob/check              full check incl. one short Bob run (key accepted, Bublex MCP answers)
    POST   /api/agent/providers/models       {provider_id? | kind, base_url, api_key} -> {models: [...]}  model discovery
    POST   /api/agent/providers/test         {provider_id} -> {ok, message}
    GET    /api/agent/tools?scope=local|external   every tool the user can pick: name, description, kind read|write|delete, selected, default;
                                             preset (small|core|read|all|custom) and presets [{key, label, description, count, tokens}];
                                             tokens per tool (about, as in Settings → MCP); token_hint (12000 for local, null for
                                             external): above it the settings explain that the local model needs a larger context
                                             window; max is null (no hard limit). Local chats size Ollama's num_ctx to fit the tools.
                                             local (built-in Ollama): default preset "small" (25 day-to-day tools, plus the two wiki tools while
                                             Personal sources is on). external (Claude, ChatGPT, Bob): default preset "all".
    PUT    /api/agent/tools                  {tools: [names] | null, scope} or {preset, scope}: a list is "custom", null restores the
                                             scope's default, a preset follows new tools; 422 for an unknown tool or preset or both at once
    PUT    /api/agent/system-prompt          {prompt|null}  (null/empty restores the built-in prompt)

MCP: not exposed. It is a client of the MCP tools, not a data resource (see test_mcp_parity NOT_EXPOSED).
"""
import asyncio
import json
import logging
from threading import Event
from typing import Any, Dict, List, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app import features
from app.database import SessionLocal, get_db
from app.models.account import Account
from app.services import agent_providers, agent_service, bob_shell
from app.services.ollama_service import OllamaService

router = APIRouter()
logger = logging.getLogger(__name__)
_active_runs: Dict[str, Event] = {}  # accessed on the API event loop only


def _require(db: Session) -> None:
    if not features.is_enabled(db, "agent_chat"):
        raise HTTPException(status_code=403, detail="The agent chat is switched off (Settings, Admin, Features).")


class ChatBody(BaseModel):
    provider_id: Optional[str] = None
    model: Optional[str] = None
    transcript: List[Dict[str, Any]]
    approved: Optional[bool] = None
    customers: Optional[List[Dict[str, Any]]] = None  # ticked customer candidates: {name, email, customer_id?}
    account_id: Optional[int] = None  # Account Bubbler: every tool call is pinned to this one account (404 when unknown)
    include_private: bool = False  # this turn's cross-account tool calls also see personal accounts (default: left out)


class ProviderBody(BaseModel):
    id: Optional[str] = None
    name: str = ""
    kind: str
    base_url: str = ""  # not used for Bob
    model: str = ""     # not used for Bob
    api_key: Optional[str] = None
    expires_at: Optional[str] = None  # Bob key expiry (from the key file), e.g. 2027-02-05T23:00:00Z


class TestBody(BaseModel):
    provider_id: Optional[str] = None


class ModelsBody(BaseModel):
    provider_id: Optional[str] = None  # a stored provider (its saved key is used when none is sent)
    kind: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None


class PromptBody(BaseModel):
    prompt: Optional[str] = None


class ToolsBody(BaseModel):
    tools: Optional[List[str]] = None  # null restores the default set
    scope: str = "local"               # local = built-in Ollama (small set by default), external = Claude / ChatGPT / Bob (all by default)
    preset: Optional[str] = None       # small | core | read | all: use this preset instead of a list (not together with tools)


@router.get("/agent/status")
def status(db: Session = Depends(get_db)):
    ai_on = features.is_enabled(db, "ai")  # one switch for all AI (#94): off hides the Bubbler and contacts no model
    enabled = features.is_enabled(db, "agent_chat") and ai_on
    ollama = OllamaService()
    try:
        connected = ollama.health_check() if ai_on else False
        models = ollama.list_models() if connected else []
    except Exception:  # noqa: BLE001
        connected, models = False, []
    from app.api.mcp import TOOL_HANDLERS

    return {
        "enabled": enabled,
        "ai_enabled": ai_on,
        "mcp_connected": bool(TOOL_HANDLERS) and bool(agent_service.tool_specs("local")),
        "tool_count": len(agent_service.tool_specs("local")),
        "tool_counts": {"local": len(agent_service.tool_specs("local")), "external": len(agent_service.tool_specs("external"))},
        "mcp_tool_total": len(TOOL_HANDLERS),
        "max_tools": agent_service.MAX_TOOLS,  # size of the small preset (not a limit)
        "tool_preset": agent_service.active_preset("local"),
        "tools": [{"name": t["name"], "write": t["write"]} for t in agent_service.tool_specs("local")],
        "local": {"id": agent_providers.LOCAL_ID, "name": "Local Ollama", "kind": "ollama", "model": ollama.model,
                  "connected": connected, "models": models, "external": False},
        "providers": [agent_providers.public(p) for p in agent_providers.list_providers()],
        "bob_installed": bool(bob_shell.find_bob()),
        "system_prompt": agent_providers.get_system_prompt() or agent_service.DEFAULT_SYSTEM_PROMPT,
        "system_prompt_is_default": agent_providers.get_system_prompt() is None,
        "model_advice": agent_service.MODEL_ADVICE,
    }


def _run_chat(db: Session, provider: Dict[str, Any], body: ChatBody, **options: Any) -> Dict[str, Any]:
    if body.account_id is not None and not db.query(Account.id).filter(Account.id == body.account_id).first():
        raise HTTPException(status_code=404, detail="Account not found")
    token = agent_service.INCLUDE_PRIVATE.set(body.include_private)
    scope_token = agent_service.ACCOUNT_SCOPE.set(body.account_id)
    try:
        result = agent_service.run(db, provider, body.transcript, body.approved, body.customers, **options)
    finally:
        agent_service.ACCOUNT_SCOPE.reset(scope_token)
        agent_service.INCLUDE_PRIVATE.reset(token)
    result["provider"] = {"id": provider["id"], "name": provider["name"], "model": provider["model"], "external": provider["external"]}
    return result


def _chat_provider(db: Session, body: ChatBody) -> Dict[str, Any]:
    _require(db)
    try:
        return agent_service.resolve_provider(body.provider_id, body.model, db)
    except agent_service.AgentError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/agent/chat")
def chat(body: ChatBody, db: Session = Depends(get_db)):
    provider = _chat_provider(db, body)
    try:
        return _run_chat(db, provider, body)
    except agent_service.AgentError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/agent/chat/stream")
async def chat_stream(body: ChatBody):
    def resolve():
        with SessionLocal() as db:
            return _chat_provider(db, body)

    provider = await run_in_threadpool(resolve)

    async def events():
        run_id = uuid4().hex
        stop = Event()
        queue: asyncio.Queue = asyncio.Queue()
        loop = asyncio.get_running_loop()

        def emit(event: Dict[str, Any]) -> None:
            if not loop.is_closed():
                loop.call_soon_threadsafe(queue.put_nowait, event)

        def worker() -> None:
            try:
                # The worker owns this session even if the client disconnects during a tool.
                with SessionLocal() as db:
                    result = _run_chat(db, provider, body, stop=stop,
                                       on_step=lambda index, step: emit({"type": "step", "index": index, "step": step}))
                emit({"type": "result", "result": result})
            except Exception:
                logger.exception("Bubbler chat stream failed")
                emit({"type": "error", "message": "The Bubbler request failed."})

        _active_runs[run_id] = stop
        task = asyncio.create_task(run_in_threadpool(worker))
        try:
            yield json.dumps({"type": "ready", "run_id": run_id}) + "\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=10)
                except asyncio.TimeoutError:
                    yield "\n"
                    continue
                yield json.dumps(event, ensure_ascii=False) + "\n"
                if event["type"] in ("result", "error"):
                    await task
                    return
        finally:
            stop.set()
            _active_runs.pop(run_id, None)

    return StreamingResponse(events(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@router.post("/agent/chat/stream/{run_id}/stop")
async def stop_chat_stream(run_id: str):
    stop = _active_runs.get(run_id)
    if stop is not None:
        stop.set()
    return {"stopping": stop is not None}


@router.get("/agent/providers")
def list_providers(db: Session = Depends(get_db)):
    return [agent_providers.public(p) for p in agent_providers.list_providers()]


@router.post("/agent/providers")
def save_provider(body: ProviderBody, db: Session = Depends(get_db)):
    try:
        payload = body.model_dump()
        if body.kind == "bob" and body.expires_at is None:
            payload.pop("expires_at")  # keep the stored expiry when only the name or key changes
        return agent_providers.save_provider(payload)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.delete("/agent/providers/{provider_id}")
def delete_provider(provider_id: str, db: Session = Depends(get_db)):
    if not agent_providers.delete_provider(provider_id):
        raise HTTPException(status_code=404, detail="Provider not found")
    return {"deleted": True}


@router.post("/agent/providers/test")
def test_provider(body: TestBody, db: Session = Depends(get_db)):
    try:
        provider = agent_service.resolve_provider(body.provider_id, None, db)
    except agent_service.AgentError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return agent_service.test_connection(provider)


def _bob() -> Dict[str, Any]:
    return agent_providers.get_provider(agent_providers.BOB_ID) or {}


@router.get("/agent/bob/status")
def bob_status(db: Session = Depends(get_db)):
    """Cheap checks, no model request: Bob installed, version, key stored and its expiry, Bob's MCP servers, the managed workspace."""
    return bob_shell.status(_bob() or None)


@router.post("/agent/bob/install")
def bob_install(db: Session = Depends(get_db)):
    """Install (or refresh) the Bublex MCP entry in Bublex's own Bob workspace: the selected read tools are allowed, all else disabled.
    Bob's global config is not touched."""
    _require(db)
    try:
        agent_service.bob_workspace()
    except bob_shell.BobError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return bob_shell.status(_bob() or None)


@router.post("/agent/bob/check")
def bob_check(db: Session = Depends(get_db)):
    """The full check: one short Bob run that proves the key works and that Bob can call the Bublex MCP (costs a little)."""
    _require(db)
    try:
        agent_service.bob_workspace()
    except bob_shell.BobError:
        pass  # reported by the check itself
    return bob_shell.check(_bob() or None, agent_service.is_write)


@router.post("/agent/providers/models")
def discover_models(body: ModelsBody, db: Session = Depends(get_db)):
    """Model discovery: ask the provider (or the unsaved form values) which models it offers."""
    _require(db)
    stored = agent_providers.get_provider(body.provider_id) if body.provider_id and body.provider_id != agent_providers.LOCAL_ID else None
    kind = body.kind or (stored or {}).get("kind")
    if kind == "bob":
        raise HTTPException(status_code=422, detail="Bob has no model list: it chooses its own model.")
    if kind not in agent_providers.KINDS:
        raise HTTPException(status_code=422, detail="kind must be one of " + ", ".join(agent_providers.KINDS))
    try:
        base_url = agent_providers.normalize_url(kind, body.base_url or (stored or {}).get("base_url") or "")
        provider = {"kind": kind, "base_url": base_url, "api_key": (body.api_key or "").strip() or (stored or {}).get("api_key", "")}
        return {"models": agent_service.list_models(provider)}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except agent_service.AgentError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


def _tools_payload(scope: str) -> Dict[str, Any]:
    preset = agent_service.active_preset(scope)
    return {"scope": scope, "max": agent_service.tool_limit(scope), "token_hint": agent_service.token_hint(scope),
            "is_default": preset == agent_service.DEFAULT_PRESET[scope], "preset": preset,
            "presets": [{**p, "count": agent_service.preset_count(p["key"]), "tokens": agent_service.preset_tokens(p["key"])}
                        for p in agent_service.presets()],
            "tools": agent_service.catalog(scope)}


def _scope(value: str) -> str:
    if value not in agent_providers.SCOPES:
        raise HTTPException(status_code=422, detail="scope must be local or external")
    return value


@router.get("/agent/tools")
def get_tools(scope: str = "local", db: Session = Depends(get_db)):
    return _tools_payload(_scope(scope))


@router.put("/agent/tools")
def set_tools(body: ToolsBody, db: Session = Depends(get_db)):
    scope = _scope(body.scope)
    try:
        if body.preset is not None:
            if body.tools is not None:
                raise ValueError("Send either a preset or a list of tools, not both.")
            agent_providers.set_tools_preset(agent_service.validate_preset(body.preset), scope)
        else:
            agent_providers.set_tools(None if body.tools is None else agent_service.validate_tools(body.tools, scope), scope)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return _tools_payload(scope)


@router.put("/agent/system-prompt")
def set_prompt(body: PromptBody, db: Session = Depends(get_db)):
    agent_providers.set_system_prompt(body.prompt)
    return {"system_prompt_is_default": agent_providers.get_system_prompt() is None}
