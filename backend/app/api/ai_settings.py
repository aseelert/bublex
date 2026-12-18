"""
AI Settings API Endpoints
=========================

REST API endpoints for managing Ollama configuration and AI prompts.

Purpose:
    Provides runtime configuration for AI features without requiring
    environment variable changes or server restarts.

Endpoints:
    GET  /api/ai-settings              - Get current AI settings
    PUT  /api/ai-settings              - Update AI settings
    POST /api/ai-settings/reset-prompts - Reset prompts to defaults
    GET  /api/ai-settings/ollama-status - Check Ollama connection ({connected, available_models, error, reason};
                                          reason "ai_off" while AI is switched off: Ollama is not contacted)
    POST /api/ai-settings/test-connection - Test connection to URL
    GET  /api/ai-settings/recommended-models - List recommended models
    POST /api/ai-settings/pull-model   - Download model from Ollama
    DELETE /api/ai-settings/delete-model - Remove model from Ollama
    GET  /api/ai-settings/feature-models - Which provider and model each AI feature uses
    PUT  /api/ai-settings/feature-models - Choose the provider and model per AI feature
    GET  /api/ai-settings/embeddings   - Which model makes the vectors of the search index
    PUT  /api/ai-settings/embeddings   - Local Ollama, or an OpenAI-compatible embeddings server (#98)

Search index model (embeddings, #98):
    By default the local Ollama makes the vectors (embedding model of these settings). PUT
    {"provider": "openai", "base_url", "model", "api_key"?, "dimensions"?, "confirm_outside": true} chooses an
    OpenAI-compatible server instead: it is tested with one short text first (its vector size is stored), and
    ``confirm_outside`` must be true because that server receives the text of the indexed notes (sensitive notes
    never), the search texts and the document and wiki passages. {"provider": "ollama"} goes back to the local
    model. ``clear_key`` deletes the stored key. The stored key is reused only for the same host: a new address without
    a new key is tested without a key, and the old key is deleted. The key goes to the secret store and is never returned
    (``has_key``). Address, model and size are stored in ~/.bublex/agent_providers.json (key embeddings): no
    database change. 400 for a bad address or a missing confirmation, 502 when the test fails, 503 ai_off while AI
    is switched off. GET and PUT answer {provider, outside, base_url, model, dimensions, request_dimensions,
    has_key, key_stored_in, model_id, collection, stale_notes, reindex_needed}: after a switch the notes indexed
    with the old model are counted (search uses words only meanwhile) and POST /api/index/reindex?scope=all
    re-indexes them. No MCP tool (provider configuration with a key); bublex_get_index_health shows the model.

Models per feature (feature-models):
    Every AI feature that writes text has an id: chat, title, summary, rewrite, activity_summary,
    activity_draft, manager_report, linkedin, playbooks, prompt_critique. Each can run on the local Ollama
    (optionally a specific local model) or on a provider of the assistant chat (Claude or an OpenAI-compatible
    model through its API, Bob Shell). Embeddings are chosen separately (see Search index model below).
    GET  returns {"enabled": bool, "features": [{id, label, description, provider_id, model}],
                  "providers": [{id, label, kind: ollama|openai|anthropic|bob, models: [str]}]}.
         "ollama" is always the first provider (models = the local models); the others come from the assistant
         provider registry. API keys are never returned. provider_id null = the local default.
    PUT  takes {"routes": {"<feature id>": {"provider_id": str|null, "model": str|null}}} and REPLACES all routes:
         a feature that is not listed (or has neither provider nor model) goes back to the local default.
         422 for an unknown feature or provider. Answers like GET.
    "default" is the global default {provider_id, model} for every feature without a route of its own (#113;
    provider_id null = the local Ollama). PUT takes it as an optional "default" next to "routes" (omitted = unchanged,
    empty = local again). Each feature also reports effective_provider_id / effective_model: what runs, the route or
    else the default. A route to "ollama" keeps one feature local although the default is a provider.
    "enabled" is the feature flag ``ai_external_features`` (default off). While it is off, routes to external
    providers are stored but ignored (everything runs on the local Ollama, a local model choice still applies).
    The routes are stored in ~/.bublex/agent_providers.json (key feature_models): no database change.
    A failing provider gives a 502 with a readable message on the AI endpoint; there is no fallback.
    No MCP tool: provider routing is provider configuration (see test_mcp_parity NOT_EXPOSED).

Configurable Settings:
    - ollama_base_url: Ollama API URL (default: http://localhost:11434)
    - chat_model: LLM for chat (default: llama3.2)
    - embedding_model: Model for embeddings (default: mxbai-embed-large)
    - rewrite_prompt_de: German prompt for AI rewrite feature
    - rewrite_prompt_en: English prompt for AI rewrite feature
    - summary_prompt: Prompt template for AI summarization

Recommended Models (GET /api/ai-settings/recommended-models, checked against ollama.com/library on 18.12.2026):
    Chat models, every one can call tools (the AI Bubbler needs that):
    - gemma4:26b #1, qwen3.8:27b #2, gemma4:31b #3, muse-glimmer:30b, gpt-oss:20b, mistral-small3.2:24b (32/24 GB Macs)
    - gemma4:12b, qwen3.5:9b, gemma4:e4b (16 GB Macs), qwen3.5:4b (8 GB Macs)
    Embedding models: mxbai-embed-large (required default), bge-m3 (optional, also 1024 numbers, re-indexes all notes)
    Each entry: name (exact Ollama tag), label, kind ("chat" or "embedding"), size (download), context, min_ram_gb,
    tools, aliases (other tags of the same download, for the Installed badge), description, rank, medal and the
    1-5 ratings de/en/summary/long_context/speed with an overall mark. The ratings are an estimate from the model
    makers' statements and the model size, not a measurement. No MCP tool (ai-settings is admin only, see
    test_mcp_parity NOT_EXPOSED).

Related Files:
    - app/models/ai_settings.py: AISettings model with default prompts
    - app/services/ollama_service.py: Loads settings from database
    - frontend/src/components/SettingsPage.tsx: Settings UI
    - frontend/src/services/api.ts: API client functions

Singleton Pattern:
    Only one row exists (id=1). Created automatically on first access.
"""
import json
import logging
from typing import Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.ai_settings import (
    AISettings as AISettingsModel,
    DEFAULT_REWRITE_PROMPT_DE,
    DEFAULT_REWRITE_PROMPT_EN,
    DEFAULT_SUMMARY_PROMPT,
    DEFAULT_MANAGER_REPORT_PROMPT,
    DEFAULT_ACTION_ITEM_SUMMARY_PROMPT,
    DEFAULT_TITLE_PROMPT_DE,
    DEFAULT_TITLE_PROMPT_EN,
    DEFAULT_RAG_CHAT_PROMPT,
    DEFAULT_CLASSIFICATION_PROMPT,
    DEFAULT_DOCUMENT_SUMMARY_PROMPT,
    DEFAULT_MANAGER_REPORT_QUICK_PROMPTS,
    DEFAULT_LINKEDIN_OUTREACH_PROMPTS,
    DEFAULT_LINKEDIN_OUTREACH_TEMPLATES,
    DEFAULT_LINKEDIN_OUTREACH_PRODUCTS,
    load_linkedin_outreach_prompts,
    load_linkedin_outreach_templates,
    load_linkedin_outreach_products,
)
from app.services.ollama_service import OllamaService
from app.services.text_generation import TextGenerationError, complete

router = APIRouter()


class OutreachPrompt(BaseModel):
    """User-defined LinkedIn outreach generation prompt."""
    id: str
    name: str
    prompt: str


class LinkedInOutreachTemplate(BaseModel):
    """Reusable LinkedIn message template (also used for product tags: content = description)."""
    id: str
    name: str
    content: str


class AISettingsResponse(BaseModel):
    """AI settings response schema."""
    ollama_base_url: str
    chat_model: str
    embedding_model: str
    rewrite_prompt_de: str
    rewrite_prompt_en: str
    summary_prompt: str
    manager_report_prompt: str
    action_item_summary_prompt: str
    title_prompt_de: str
    title_prompt_en: str
    rag_chat_prompt: str
    classification_prompt: str
    document_summary_prompt: str
    manager_report_quick_prompts: str
    linkedin_outreach_prompts: List[OutreachPrompt]
    linkedin_outreach_templates: List[LinkedInOutreachTemplate]
    # Same shape as templates: content = short product description.
    linkedin_outreach_products: List[LinkedInOutreachTemplate]

    model_config = ConfigDict(from_attributes=True)


class AISettingsUpdate(BaseModel):
    """AI settings update schema."""
    ollama_base_url: Optional[str] = None
    chat_model: Optional[str] = None
    embedding_model: Optional[str] = None
    rewrite_prompt_de: Optional[str] = None
    rewrite_prompt_en: Optional[str] = None
    summary_prompt: Optional[str] = None
    manager_report_prompt: Optional[str] = None
    action_item_summary_prompt: Optional[str] = None
    title_prompt_de: Optional[str] = None
    title_prompt_en: Optional[str] = None
    rag_chat_prompt: Optional[str] = None
    classification_prompt: Optional[str] = None
    document_summary_prompt: Optional[str] = None
    manager_report_quick_prompts: Optional[str] = None
    linkedin_outreach_prompts: Optional[List[OutreachPrompt]] = None
    linkedin_outreach_templates: Optional[List[LinkedInOutreachTemplate]] = None
    linkedin_outreach_products: Optional[List[LinkedInOutreachTemplate]] = None


class CritiquePromptRequest(BaseModel):
    """Request to critique a prompt."""
    prompt: str


class CritiquePromptResponse(BaseModel):
    """Critique result."""
    critique: str


# Default values keyed by settings field name (used for creation and reset)
DEFAULT_PROMPT_FIELDS = {
    "rewrite_prompt_de": DEFAULT_REWRITE_PROMPT_DE,
    "rewrite_prompt_en": DEFAULT_REWRITE_PROMPT_EN,
    "summary_prompt": DEFAULT_SUMMARY_PROMPT,
    "manager_report_prompt": DEFAULT_MANAGER_REPORT_PROMPT,
    "action_item_summary_prompt": DEFAULT_ACTION_ITEM_SUMMARY_PROMPT,
    "title_prompt_de": DEFAULT_TITLE_PROMPT_DE,
    "title_prompt_en": DEFAULT_TITLE_PROMPT_EN,
    "rag_chat_prompt": DEFAULT_RAG_CHAT_PROMPT,
    "classification_prompt": DEFAULT_CLASSIFICATION_PROMPT,
    "document_summary_prompt": DEFAULT_DOCUMENT_SUMMARY_PROMPT,
    "manager_report_quick_prompts": DEFAULT_MANAGER_REPORT_QUICK_PROMPTS,
}


def _build_response(settings: AISettingsModel) -> "AISettingsResponse":
    """Build the API response from a settings row, filling prompt defaults if a
    column is NULL (e.g. an old row migrated before defaults were applied)."""
    return AISettingsResponse(
        ollama_base_url=settings.ollama_base_url,
        chat_model=settings.chat_model,
        embedding_model=settings.embedding_model,
        rewrite_prompt_de=settings.rewrite_prompt_de or DEFAULT_REWRITE_PROMPT_DE,
        rewrite_prompt_en=settings.rewrite_prompt_en or DEFAULT_REWRITE_PROMPT_EN,
        summary_prompt=settings.summary_prompt or DEFAULT_SUMMARY_PROMPT,
        manager_report_prompt=settings.manager_report_prompt or DEFAULT_MANAGER_REPORT_PROMPT,
        action_item_summary_prompt=settings.action_item_summary_prompt or DEFAULT_ACTION_ITEM_SUMMARY_PROMPT,
        title_prompt_de=settings.title_prompt_de or DEFAULT_TITLE_PROMPT_DE,
        title_prompt_en=settings.title_prompt_en or DEFAULT_TITLE_PROMPT_EN,
        rag_chat_prompt=settings.rag_chat_prompt or DEFAULT_RAG_CHAT_PROMPT,
        classification_prompt=settings.classification_prompt or DEFAULT_CLASSIFICATION_PROMPT,
        document_summary_prompt=settings.document_summary_prompt or DEFAULT_DOCUMENT_SUMMARY_PROMPT,
        manager_report_quick_prompts=settings.manager_report_quick_prompts or DEFAULT_MANAGER_REPORT_QUICK_PROMPTS,
        linkedin_outreach_prompts=[
            OutreachPrompt(**p) for p in load_linkedin_outreach_prompts(settings.linkedin_outreach_prompts)
        ],
        linkedin_outreach_templates=[
            LinkedInOutreachTemplate(**t) for t in load_linkedin_outreach_templates(settings.linkedin_outreach_templates)
        ],
        linkedin_outreach_products=[
            LinkedInOutreachTemplate(**t) for t in load_linkedin_outreach_products(settings.linkedin_outreach_products)
        ],
    )


def _create_default_settings() -> AISettingsModel:
    """Construct a new singleton settings row populated with defaults."""
    from app import config  # OLLAMA_BASE_URL: a container reaches Ollama on the host under another name

    return AISettingsModel(
        id=1,
        ollama_base_url=config.OLLAMA_BASE_URL,
        chat_model="llama3.2",
        embedding_model="mxbai-embed-large",
        linkedin_outreach_prompts=DEFAULT_LINKEDIN_OUTREACH_PROMPTS,
        linkedin_outreach_templates=DEFAULT_LINKEDIN_OUTREACH_TEMPLATES,
        linkedin_outreach_products=DEFAULT_LINKEDIN_OUTREACH_PRODUCTS,
        **DEFAULT_PROMPT_FIELDS,
    )


class OllamaModelInfo(BaseModel):
    """Ollama model info."""
    name: str
    size: Optional[str] = None
    modified_at: Optional[str] = None


class OllamaStatusResponse(BaseModel):
    """Ollama connection status response. ``reason`` is "ai_off" while AI is switched off: Ollama was not asked."""
    connected: bool
    available_models: List[str]
    error: Optional[str] = None
    reason: Optional[str] = None


@router.get("/ai-settings", response_model=AISettingsResponse)
def get_ai_settings(db: Session = Depends(get_db)):
    """Get AI settings. Creates default if not exists."""
    try:
        settings = db.query(AISettingsModel).filter(AISettingsModel.id == 1).first()

        if not settings:
            # Create default settings
            settings = _create_default_settings()
            db.add(settings)
            db.commit()
            db.refresh(settings)

        return _build_response(settings)
    except Exception as e:
        import logging
        logger = logging.getLogger(__name__)
        logger.error(f"Error getting AI settings: {e}", exc_info=True)
        raise


@router.put("/ai-settings", response_model=AISettingsResponse)
def update_ai_settings(
    update: AISettingsUpdate,
    db: Session = Depends(get_db),
):
    """Update AI settings."""
    settings = db.query(AISettingsModel).filter(AISettingsModel.id == 1).first()

    if not settings:
        settings = _create_default_settings()
        if update.ollama_base_url is not None:
            settings.ollama_base_url = update.ollama_base_url
        if update.chat_model is not None:
            settings.chat_model = update.chat_model
        if update.embedding_model is not None:
            settings.embedding_model = update.embedding_model
        db.add(settings)

    if update.ollama_base_url is not None:
        settings.ollama_base_url = update.ollama_base_url
    if update.chat_model is not None:
        settings.chat_model = update.chat_model
    if update.embedding_model is not None:
        settings.embedding_model = update.embedding_model
    for field in DEFAULT_PROMPT_FIELDS:
        value = getattr(update, field)
        if value is not None:
            setattr(settings, field, value)
    for field in ("linkedin_outreach_prompts", "linkedin_outreach_templates", "linkedin_outreach_products"):
        value = getattr(update, field)
        if value is not None:
            setattr(settings, field, json.dumps([v.model_dump() for v in value]))

    db.commit()
    db.refresh(settings)

    return _build_response(settings)


@router.post("/ai-settings/reset-prompts", response_model=AISettingsResponse)
def reset_prompts(db: Session = Depends(get_db)):
    """Reset prompts to default values."""
    settings = db.query(AISettingsModel).filter(AISettingsModel.id == 1).first()

    if not settings:
        settings = _create_default_settings()
        db.add(settings)
    else:
        for field, default_value in DEFAULT_PROMPT_FIELDS.items():
            setattr(settings, field, default_value)

    db.commit()
    db.refresh(settings)

    return _build_response(settings)


class FeatureRoute(BaseModel):
    provider_id: Optional[str] = None
    model: Optional[str] = None


class FeatureModelsUpdate(BaseModel):
    routes: Dict[str, FeatureRoute]
    default: Optional[FeatureRoute] = None  # global default; left unchanged when omitted, local when empty


def _feature_models_response(db: Session) -> dict:
    from app.features import is_enabled
    from app.services import agent_providers, text_generation

    routes = agent_providers.get_feature_models()
    local_models: List[str] = []
    try:
        local_models = OllamaService().list_models()
    except Exception:  # Ollama down: the list stays empty, the routes still show
        pass
    providers = [{"id": agent_providers.OLLAMA_ID, "label": "Local Ollama", "kind": "ollama", "models": local_models}]
    for provider in agent_providers.list_providers():
        models = [] if provider["kind"] == "bob" else [provider.get("model")] if provider.get("model") else []
        providers.append({"id": provider["id"], "label": provider.get("name") or provider["id"], "kind": provider["kind"], "models": models})
    default = agent_providers.get_default_model()
    features = []
    for fid, meta in text_generation.FEATURES.items():
        route = routes.get(fid) or {}
        own = bool(route.get("provider_id") or route.get("model"))
        features.append({
            "id": fid, "label": meta["label"], "description": meta["description"],
            "provider_id": route.get("provider_id"), "model": route.get("model"),
            # what really runs while external models are on: the route, else the global default
            "effective_provider_id": route.get("provider_id") if own else default["provider_id"],
            "effective_model": route.get("model") if own else default["model"],
        })
    return {"enabled": is_enabled(db, text_generation.FLAG), "default": default, "features": features, "providers": providers}


@router.get("/ai-settings/feature-models")
def get_feature_models(db: Session = Depends(get_db)):
    """Provider and model per AI feature, the providers to choose from and whether external models are enabled."""
    return _feature_models_response(db)


@router.put("/ai-settings/feature-models")
def put_feature_models(request: FeatureModelsUpdate, db: Session = Depends(get_db)):
    """Replace the routes. Unknown feature or provider ids answer 422."""
    from app.services import agent_providers, text_generation

    known = {p["id"] for p in agent_providers.list_providers()} | {agent_providers.OLLAMA_ID, agent_providers.LOCAL_ID}
    clean = {}
    for fid, route in request.routes.items():
        if fid not in text_generation.FEATURES:
            raise HTTPException(status_code=422, detail=f"Unknown AI feature: {fid}")
        if route.provider_id and route.provider_id not in known:
            raise HTTPException(status_code=422, detail=f"Unknown provider: {route.provider_id}")
        provider_id = route.provider_id
        if provider_id == agent_providers.LOCAL_ID:
            provider_id = agent_providers.OLLAMA_ID
        clean[fid] = {"provider_id": provider_id, "model": route.model}
    agent_providers.set_feature_models(clean)
    if request.default is not None:
        default_id = request.default.provider_id
        if default_id and default_id not in known:
            raise HTTPException(status_code=422, detail=f"Unknown provider: {default_id}")
        agent_providers.set_default_model(default_id, request.default.model)
    return _feature_models_response(db)


class EmbeddingProviderUpdate(BaseModel):
    provider: str = Field("ollama", description="ollama (local, default) or openai (an OpenAI-compatible server)")
    base_url: str = ""
    model: str = ""
    api_key: Optional[str] = Field(None, description="Stored in the secret store; never returned")
    clear_key: bool = False
    dimensions: Optional[int] = Field(None, description="Ask the server for vectors of this size (text-embedding-3-*)")
    confirm_outside: bool = Field(False, description="Must be true to choose an outside server: it receives note text")


def embedding_status(db: Session) -> dict:
    """The search index model and how many notes still carry vectors of another model."""
    from app.services import embedding_provider
    from app.services.milvus_service import collection_for
    from app.services.vector_state import stale_model_notes

    cfg = embedding_provider.config()
    outside = embedding_provider.is_outside()
    dimension = embedding_provider.dimension(cfg)
    label = embedding_provider.model_id(cfg)
    try:
        stale = stale_model_notes(db, label)
    except Exception:  # noqa: BLE001 - counts are a hint only
        stale = 0
    return {
        "provider": "openai" if outside else "ollama",
        "outside": outside,
        "base_url": cfg["base_url"],
        "model": cfg["model"],
        "dimensions": dimension,
        "request_dimensions": cfg["request_dimensions"],
        "has_key": embedding_provider.has_key(),
        "key_stored_in": embedding_provider.key_stored_in(),
        "model_id": label,
        "collection": collection_for(dimension),
        "stale_notes": stale,
        "reindex_needed": stale > 0,
    }


@router.get("/ai-settings/embeddings")
def get_embedding_provider(db: Session = Depends(get_db)):
    """Which model makes the vectors of the search index (local Ollama by default)."""
    return embedding_status(db)


@router.put("/ai-settings/embeddings")
def put_embedding_provider(request: EmbeddingProviderUpdate, db: Session = Depends(get_db)):
    """Choose the local Ollama or an OpenAI-compatible embeddings server (tested first; needs confirm_outside)."""
    from app.services import embedding_provider
    from app.services.ai_switch import require_ai

    if request.provider not in embedding_provider.PROVIDERS:
        raise HTTPException(status_code=422, detail="provider must be ollama or openai")
    if request.provider == embedding_provider.OPENAI:
        if not request.confirm_outside:
            raise HTTPException(status_code=400, detail="Confirm that this server may receive the text of your notes (confirm_outside).")
        require_ai()  # the test call is a model request: refused while AI is switched off (503 ai_off)
        try:
            base_url = embedding_provider._store().normalize_url("openai", request.base_url)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not request.model.strip():
            raise HTTPException(status_code=400, detail="Name the embedding model, for example text-embedding-3-small")
        # The stored key belongs to the stored server: it is reused only for the same host, never sent to a new one.
        # A new host without a new key is tested without a key, and the old key is deleted when it is saved.
        same_host = embedding_provider._host(embedding_provider.config()["base_url"]) == embedding_provider._host(base_url)
        stored_key = embedding_provider.api_key() if same_host else None
        # "" (not None) means "no key": embed() reads the stored key only when it gets None
        key = "" if request.clear_key else (request.api_key or stored_key or "")
        clear_key = request.clear_key or (not same_host and not request.api_key)
        trial = {"provider": "openai", "base_url": base_url, "model": request.model.strip(),
                 "dimensions": request.dimensions, "request_dimensions": request.dimensions is not None}
        try:
            size = embedding_provider.test(trial, key)
        except embedding_provider.EmbeddingProviderError as exc:
            raise HTTPException(status_code=502, detail=str(exc))
        try:
            embedding_provider.save("openai", base_url=base_url, model=request.model, api_key_value=request.api_key,
                                    clear_key=clear_key, dimensions=size,
                                    request_dimensions=request.dimensions is not None)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    else:
        embedding_provider.save("ollama", clear_key=request.clear_key)
    _after_embedding_switch()
    return embedding_status(db)


def _after_embedding_switch() -> None:
    """Another model makes the vectors now: forget cached settings and clean up the active collection in the background
    (vectors of deleted or sensitive notes). The notes of the old model are re-indexed on request (reindex scope all)."""
    try:
        from app.services.embedding_queue import embedding_queue

        embedding_queue.startup_sweep()
    except Exception:  # noqa: BLE001 - the next start sweeps again
        logging.getLogger(__name__).exception("Could not sweep the search index after switching the embedding model")


@router.post("/ai-settings/critique-prompt", response_model=CritiquePromptResponse)
def critique_prompt(request: CritiquePromptRequest, db: Session = Depends(get_db)):
    """Ask the configured model to critique a prompt and suggest improvements."""
    ollama_service = OllamaService()

    critique_instruction = (
        "You are an expert prompt engineer. Review the following LLM prompt and "
        "provide a concise, actionable critique. Identify weaknesses (ambiguity, "
        "missing constraints, unclear formatting, fragile placeholders) and suggest "
        "concrete improvements. Preserve any template placeholders such as "
        "{content}, {account_name}, {context}, {query}, {max_length}, "
        "{lang_instruction}. Respond in Markdown with a short bullet list of "
        "issues followed by an improved version of the prompt.\n\n"
        "PROMPT TO REVIEW:\n"
        f"{request.prompt}"
    )

    try:
        critique = complete(critique_instruction, feature="prompt_critique")
        return CritiquePromptResponse(critique=critique)
    except TextGenerationError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to critique prompt: {str(e)}")


@router.get("/ai-settings/ollama-status", response_model=OllamaStatusResponse)
def check_ollama_status(db: Session = Depends(get_db)):
    """Check Ollama connection status and get available models. While AI is switched off (flag ``ai``) Ollama is not
    contacted at all: the answer is ``connected: false, reason: "ai_off"`` with the switched-off message."""
    from app.services import ai_status
    from app.services.ai_switch import ai_enabled

    if not ai_enabled():
        return OllamaStatusResponse(connected=False, available_models=[], error=ai_status.OFF_MESSAGE,
                                    reason=ai_status.OFF_CODE)
    settings = db.query(AISettingsModel).filter(AISettingsModel.id == 1).first()
    base_url = settings.ollama_base_url if settings else "http://localhost:11434"
    
    try:
        # Create a temporary service with the configured URL
        ollama_service = OllamaService()
        # Override the base URL temporarily
        original_url = ollama_service.base_url
        ollama_service.base_url = base_url
        
        models = ollama_service.list_models()
        
        # Restore original URL
        ollama_service.base_url = original_url
        
        return OllamaStatusResponse(
            connected=True,
            available_models=models
        )
    except Exception as e:
        return OllamaStatusResponse(
            connected=False,
            available_models=[],
            error=str(e)
        )


@router.post("/ai-settings/test-connection")
def test_ollama_connection(url: str = "http://localhost:11434"):
    """Test connection to a specific Ollama URL."""
    import httpx
    from app.services.ai_switch import require_ai

    require_ai()  # AI switched off: no request to Ollama (503 ai_off)
    
    try:
        with httpx.Client(timeout=10.0) as client:
            response = client.get(f"{url}/api/tags")
            if response.status_code == 200:
                data = response.json()
                models = [m.get("name", "") for m in data.get("models", [])]
                return {
                    "connected": True,
                    "available_models": models,
                    "error": None
                }
            else:
                return {
                    "connected": False,
                    "available_models": [],
                    "error": f"HTTP {response.status_code}"
                }
    except Exception as e:
        return {
            "connected": False,
            "available_models": [],
            "error": str(e)
        }


class ModelPullRequest(BaseModel):
    """Request to pull a model."""
    model_name: str
    
    model_config = {"protected_namespaces": ()}


class ModelPullStatus(BaseModel):
    """Status of a model pull operation."""
    status: str
    model_name: str
    progress: Optional[float] = None
    error: Optional[str] = None
    
    model_config = {"protected_namespaces": ()}


# Recommended models for Settings -> AI -> Models -> Download models.
# Checked against https://ollama.com/library on 18.12.2026: every name is an existing tag, the size is the download
# size shown there (a range when Ollama ships more than one build), context and "tools" come from the same pages.
# Ranked for Bublex: German and English text, summaries of long notes and tool calling for the AI Bubbler, on an
# Apple silicon Mac. Ratings (1-5) are an estimate from the makers' statements and the model size, not a benchmark.
# min_ram_gb is the Mac memory the model fits in with room for the app and a long note in context.
class RecommendedModel(BaseModel):
    """One row of the Download models card."""
    name: str                       # exact Ollama tag, pulled as is
    label: str
    kind: str = "chat"              # "chat" or "embedding"
    size: str                       # download size from ollama.com
    context: Optional[str] = None   # context window from ollama.com, e.g. "256K"
    min_ram_gb: Optional[int] = None
    tools: bool = False             # Ollama lists the "tools" capability: the AI Bubbler can use it
    aliases: List[str] = Field(default_factory=list)  # other tags of the same download (Installed badge)
    description: str
    rank: Optional[int] = None
    medal: str = ""
    de: Optional[int] = None
    en: Optional[int] = None
    summary: Optional[int] = None
    long_context: Optional[int] = None
    speed: Optional[int] = None
    overall: Optional[str] = None

    model_config = {"protected_namespaces": ()}


class RecommendedModelsResponse(BaseModel):
    models: List[RecommendedModel]


def _chat(name, label, size, context, min_ram_gb, rank, description, de, en, summary, long_context, speed, overall,
          medal="", aliases=()):
    return {"name": name, "label": label, "kind": "chat", "size": size, "context": context, "min_ram_gb": min_ram_gb,
            "tools": True, "aliases": list(aliases), "description": description, "rank": rank, "medal": medal,
            "de": de, "en": en, "summary": summary, "long_context": long_context, "speed": speed, "overall": overall}


def _embedding(name, label, size, context, description):
    return {"name": name, "label": label, "kind": "embedding", "size": size, "context": context, "min_ram_gb": None,
            "tools": False, "aliases": [], "description": description, "rank": None, "medal": "",
            "de": None, "en": None, "summary": None, "long_context": None, "speed": None, "overall": None}


RECOMMENDED_MODELS = [
    # Macs with 32 GB or more
    _chat("gemma4:26b", "Gemma 4 26B", "16–19 GB", "256K", 32, 1,
          "Best fit: natural German and English, long notes, tool calling. Mixture of experts (4B active), so it answers fast.",
          5, 5, 5, 5, 5, "9.5/10", medal="🥇"),
    _chat("qwen3.8:27b", "Qwen 3.8 27B", "18–19 GB", "256K", 32, 2,
          "Newest (Dec 2026), strongest at multi-step work with tools. Dense and thinks first, so slower.",
          4, 5, 5, 5, 3, "9.3/10", medal="🥈"),
    _chat("gemma4:31b", "Gemma 4 31B", "19–20 GB", "256K", 32, 3,
          "Gemma 4 at full size: top German and English, slower than the 26B.",
          5, 5, 5, 5, 3, "9.2/10", medal="🥉"),
    _chat("muse-glimmer:30b", "Muse Glimmer 30B", "18 GB", "128K", 32, 4,
          "Meta's model for local agents, 100+ languages, reliable tool use.",
          4, 5, 4, 4, 4, "8.8/10"),
    _chat("gpt-oss:20b", "GPT-OSS 20B", "14 GB", "128K", 24, 5,
          "Very fast, strongest in English; German is correct but plainer.",
          3, 5, 4, 4, 5, "8.6/10"),
    _chat("mistral-small3.2:24b", "Mistral Small 3.2 24B", "15 GB", "128K", 24, 6,
          "European model with natural German; from 2025, still a solid all-rounder.",
          5, 4, 4, 4, 3, "8.4/10"),
    # Macs with 16 GB
    _chat("gemma4:12b", "Gemma 4 12B", "7.7–8.0 GB", "256K", 16, 7,
          "Best choice for a 16 GB Mac: good German, long context, tools.",
          4, 4, 4, 5, 4, "8.2/10"),
    _chat("qwen3.5:9b", "Qwen 3.5 9B", "6.6–7.6 GB", "256K", 16, 8,
          "Small and quick, 201 languages, long context.",
          4, 4, 4, 5, 5, "8.0/10"),
    _chat("gemma4:e4b", "Gemma 4 E4B", "6.6–9.5 GB", "128K", 16, 9,
          "The tag gemma4 (gemma4:latest) is this model. Light, fine for titles and short summaries.",
          4, 4, 3, 4, 5, "7.6/10", aliases=("gemma4", "gemma4:latest")),
    # Macs with 8 GB
    _chat("qwen3.5:4b", "Qwen 3.5 4B", "3.3–4.0 GB", "256K", 8, 10,
          "For an 8 GB Mac: short texts and simple lookups.",
          3, 4, 3, 4, 5, "7.0/10"),
    # Embedding models: the index stores 1024 numbers per note, both models below give 1024.
    _embedding("mxbai-embed-large", "mxbai-embed-large", "670 MB", "512",
               "Embeddings model (required): the default for search by meaning."),
    _embedding("bge-m3", "BGE-M3", "1.2 GB", "8K",
               "Optional: better for German notes, also 1024 numbers per note. Switching re-indexes all notes."),
]


@router.get("/ai-settings/recommended-models", response_model=RecommendedModelsResponse)
def get_recommended_models():
    """Recommended models for the Download models card (chat models first, then embedding models)."""
    return {"models": RECOMMENDED_MODELS}


@router.post("/ai-settings/pull-model")
def pull_model(request: ModelPullRequest, db: Session = Depends(get_db)):
    """Start pulling/downloading a model from Ollama registry."""
    import httpx
    from app.services.ai_switch import require_ai

    require_ai()  # AI switched off: no request to Ollama (503 ai_off)
    
    settings = db.query(AISettingsModel).filter(AISettingsModel.id == 1).first()
    base_url = settings.ollama_base_url if settings else "http://localhost:11434"
    
    try:
        # Start the pull (non-streaming for simplicity)
        with httpx.Client(timeout=600.0) as client:  # 10 min timeout for large models
            response = client.post(
                f"{base_url}/api/pull",
                json={"name": request.model_name, "stream": False}
            )
            
            if response.status_code == 200:
                return ModelPullStatus(
                    status="success",
                    model_name=request.model_name,
                    progress=100.0
                )
            else:
                return ModelPullStatus(
                    status="error",
                    model_name=request.model_name,
                    error=f"HTTP {response.status_code}: {response.text}"
                )
    except httpx.TimeoutException:
        return ModelPullStatus(
            status="error",
            model_name=request.model_name,
            error="Download timed out. The model may be too large or the connection is slow."
        )
    except Exception as e:
        return ModelPullStatus(
            status="error",
            model_name=request.model_name,
            error=str(e)
        )


@router.delete("/ai-settings/delete-model")
def delete_model(model_name: str, db: Session = Depends(get_db)):
    """Delete a model from Ollama."""
    import httpx
    import json
    from app.services.ai_switch import require_ai

    require_ai()  # AI switched off: no request to Ollama (503 ai_off)
    
    settings = db.query(AISettingsModel).filter(AISettingsModel.id == 1).first()
    base_url = settings.ollama_base_url if settings else "http://localhost:11434"
    
    try:
        with httpx.Client(timeout=30.0) as client:
            response = client.request(
                "DELETE",
                f"{base_url}/api/delete",
                content=json.dumps({"name": model_name}),
                headers={"Content-Type": "application/json"},
            )
            
            if response.status_code == 200:
                return {"status": "success", "message": f"Model {model_name} deleted"}
            else:
                return {"status": "error", "message": f"HTTP {response.status_code}: {response.text}"}
    except Exception as e:
        return {"status": "error", "message": str(e)}
