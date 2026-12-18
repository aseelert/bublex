"""
Text generation for the AI features
===================================

One entry point, :func:`complete`, for every AI feature that writes text (summaries, rewrite, titles, manager
report, LinkedIn drafts, playbooks, ...). Each feature has an id (``FEATURES``) and can be routed to a provider:

* the local Ollama (default; optionally with a specific local model), or
* a provider of the assistant chat (Claude or an OpenAI-compatible model through its API, or Bob Shell).

Routes live in ``~/.bublex/agent_providers.json`` (key ``feature_models``, see ``agent_providers``), so there is
no database change and API keys never reach the database or a backup.

Rules
-----
* A feature without a route of its own uses the global default (``agent_providers.get_default_model``, #113): the
  local Ollama unless the user chose a provider for all features, for example on a NAS. A route always wins; a route
  to ``ollama`` keeps one feature local.
* The routes and the default only apply while the feature flag ``ai_external_features`` is on (default off). With the flag off
  every feature uses the local Ollama exactly as before; a route to Ollama with a specific local model still applies.
* A provider call is a single answer without tools. On failure ``TextGenerationError`` is raised with a readable
  message (the API answers 502); there is never a silent fallback to another provider.
* The provider gets the very same prompt the local model would get (``OllamaService.build_prompt``).
* Embeddings and the query classifier stay on the local Ollama.
* Every call is tracked in ``ai_activity`` with its feature, provider and model, so the "AI busy" indicator in the
  dock says what runs where (for example "Goals · Claude"), for providers too.
* Every call can be stopped by the user (``ai_activity.cancel``, the X on the indicator, a Stop button, or the
  browser dropping the request). The model call really ends: the stream to Ollama is closed, the connection to
  Claude or an OpenAI-compatible server is closed, the Bob Shell process is killed. The caller gets
  ``ai_activity.AiStopped`` (the API answers 499 with ``error: ai_stopped``) and never a partial text.
"""
from __future__ import annotations

import logging
from typing import Any, Dict, Iterator, List, NamedTuple, Optional

from app.services import agent_providers, ai_activity
from app.services.ollama_service import OllamaModelMissingError, OllamaService

logger = logging.getLogger(__name__)

FLAG = "ai_external_features"
EXTERNAL_MAX_TOKENS = 16000  # room for long rewrites and reports
DEFAULT_SYSTEM = "Follow the instructions in the user message exactly. Answer with the requested text only."

# feature id -> (label, what it does). The ids are part of the API.
FEATURES: Dict[str, Dict[str, str]] = {
    "chat": {"label": "Notes chat", "description": "Questions about notes and accounts (Ask, AI chat with context)."},
    "title": {"label": "Note title", "description": "Suggests a title for a note."},
    "summary": {"label": "Note summary", "description": "AI summary of a note and its related notes."},
    "rewrite": {"label": "Rewrite", "description": "Rewrites or improves the text of a note."},
    "activity_summary": {"label": "Activity summary", "description": "Summary of an activity with its notes."},
    "activity_draft": {"label": "Activity from note", "description": "Drafts a follow-up activity from a note."},
    "manager_report": {"label": "Manager report", "description": "Manager report chat over the activity data."},
    "linkedin": {"label": "LinkedIn", "description": "LinkedIn outreach drafts and the TL;DR of pasted contact info."},
    "playbooks": {"label": "Playbooks", "description": "Account playbooks."},
    "week_review": {"label": "Week in review", "description": "The short 'my week' paragraph of the week in review (Manager report)."},
    "account_ask": {"label": "Ask about the account", "description": "Questions about an account in the account overview."},
    "account_brief": {"label": "Account brief", "description": "One-page brief before a meeting: situation, questions to ask and watch-outs."},
    "meeting_summary": {"label": "Meeting minutes", "description": "Minutes (summary, decisions, next steps) written from a recorded and transcribed meeting."},
    "prompt_critique": {"label": "Prompt critique", "description": "Reviews a prompt in the prompt editor."},
    "goal_match": {"label": "Goals", "description": "Checks notes and completed activities against your yearly goals and writes the achievement title and summary for the review."},
    "goal_review": {"label": "Goals: year review", "description": "Merges the entries of a goal into a few dense ones, asks the critical questions a manager would ask, rewrites an entry from your answer and suggests each goal's status."},
    "document_summary": {"label": "Attachment summary", "description": "Summarizes attached documents and transcripts for the AI Summary of a note."},
    "chat_understanding": {"label": "Notes chat: understanding the question", "description": "Finds which account, person and period a chat question is about, and whether it asks about people."},
}


class TextGenerationError(Exception):
    """The chosen provider could not write the text. The message is meant for the user (the API answers 502)."""


class Route(NamedTuple):
    provider: Optional[Dict[str, Any]]  # resolved external provider, or None for the local Ollama
    model: Optional[str]  # model override (local model for Ollama, model name for Claude / OpenAI-compatible)
    label: str  # "Ollama" or the provider name


def external_enabled() -> bool:
    try:
        from app.database import SessionLocal
        from app.features import is_enabled

        db = SessionLocal()
        try:
            return is_enabled(db, FLAG)
        finally:
            db.close()
    except Exception:
        return False


def _is_local(provider_id: Optional[str]) -> bool:
    return not provider_id or provider_id in (agent_providers.OLLAMA_ID, agent_providers.LOCAL_ID)


def resolve(feature: str) -> Route:
    """Where ``feature`` runs right now. Raises TextGenerationError when the route names a provider that is gone."""
    if feature not in FEATURES:
        raise ValueError(f"Unknown AI feature: {feature}")
    route = agent_providers.get_feature_models().get(feature) or {}
    provider_id, model = route.get("provider_id"), route.get("model")
    if not provider_id and not model:
        # no route of its own: the global default applies (the local Ollama unless the user chose another)
        default = agent_providers.get_default_model()
        provider_id, model = default["provider_id"], default["model"]
    if _is_local(provider_id) or not external_enabled():
        # flag off: external routes are ignored; a local model choice still applies
        return Route(None, model if _is_local(provider_id) else None, "Ollama")
    from app.services import agent_service

    try:
        provider = agent_service.resolve_provider(provider_id, model, None)
    except agent_service.AgentError as exc:
        raise TextGenerationError(f"{FEATURES[feature]['label']}: {exc}") from exc
    return Route(provider, model, provider.get("name") or provider_id)


def model_used(feature: str, default: Optional[str] = None) -> Optional[str]:
    """The model name to show for ``feature`` ("llm_model_used"): the routed model, else ``default`` (the Ollama model)."""
    try:
        route = resolve(feature)
    except Exception:
        return default
    if route.provider is not None:
        return route.provider.get("model") or route.label
    return route.model or default


def complete(prompt: str, *, feature: str, context: Optional[str] = None, system: Optional[str] = None,
             model: Optional[str] = None, query_classification: Optional[str] = None) -> str:
    """Write the text for ``prompt`` with the provider chosen for ``feature``.

    ``context`` and ``query_classification`` build the RAG prompt like ``OllamaService.chat``. ``model`` is a model
    asked for by the caller (the chat's model picker) and applies to the local Ollama only: a routed provider uses
    the model of its route. Raises TextGenerationError for a provider failure; the local Ollama keeps raising what
    it raised before."""
    route = resolve(feature)
    if route.provider is None:
        text = f"{system}\n\n{prompt}" if system else prompt
        extra: Dict[str, Any] = {}
        if model or route.model:
            extra["model"] = model or route.model
        if query_classification:
            extra["query_classification"] = query_classification
        try:
            with ai_activity.for_feature(feature):
                return OllamaService().chat(text, context=context, **extra)
        except OllamaModelMissingError as exc:
            raise TextGenerationError(str(exc)) from exc

    from app.services import agent_service

    full_prompt = OllamaService.build_prompt(prompt, context, query_classification)
    provider = route.provider
    turn = agent_service._TURNS[provider["kind"]]
    transcript: List[Dict[str, Any]] = [{"role": "user", "content": full_prompt}]
    try:
        with ai_activity.track("generate", feature=feature, provider=route.label, model=provider.get("model") or route.model) as activity:
            # the provider call watches this request's stop flag: a stop closes the connection (Claude,
            # OpenAI-compatible) or kills the process (Bob Shell)
            token = agent_service._STOP.set(activity.event)
            try:
                if provider["kind"] == "anthropic":
                    reply = agent_service._anthropic_turn(provider, system or DEFAULT_SYSTEM, transcript, [], max_tokens=EXTERNAL_MAX_TOKENS)
                else:
                    reply = turn(provider, system or DEFAULT_SYSTEM, transcript, [])
            except agent_service.AgentStopped:
                raise ai_activity.AiStopped() from None
            finally:
                agent_service._STOP.reset(token)
            activity.check()  # Bob returns what it had when it was killed: that is not an answer
    except ai_activity.AiStopped:
        raise
    except agent_service.AgentError as exc:
        raise TextGenerationError(f"{FEATURES[feature]['label']} could not use {route.label}: {exc}") from exc
    except Exception as exc:  # network and parsing problems of a provider must not become a 500 with a stack trace
        logger.warning("Provider %s failed for %s: %s", route.label, feature, exc)
        raise TextGenerationError(f"{FEATURES[feature]['label']} could not use {route.label}: {exc}") from exc
    text = (reply.get("content") or "").strip()
    if not text:
        raise TextGenerationError(f"{route.label} returned an empty answer for {FEATURES[feature]['label'].lower()}")
    return text


def complete_stream(prompt: str, *, feature: str, context: Optional[str] = None, system: Optional[str] = None,
                    model: Optional[str] = None, query_classification: Optional[str] = None) -> Iterator[str]:
    """Like :func:`complete`, but yields the text in pieces as the model writes it.

    The local Ollama, Claude and OpenAI-compatible servers stream piece by piece (#113); Bob Shell answers in one
    piece, so it yields its whole text once. Closing the generator stops the local model; a stop by the user raises
    ``ai_activity.AiStopped`` after the pieces already yielded (the caller must not keep them)."""
    route = resolve(feature)
    if route.provider is None:
        text = f"{system}\n\n{prompt}" if system else prompt
        extra: Dict[str, Any] = {}
        if model or route.model:
            extra["model"] = model or route.model
        if query_classification:
            extra["query_classification"] = query_classification
        try:
            yield from _attributed(OllamaService().chat_stream(text, context=context, **extra), feature)
        except OllamaModelMissingError as exc:
            raise TextGenerationError(str(exc)) from exc
        return
    if route.provider["kind"] in ("anthropic", "openai"):
        yield from _stream_provider(route, feature, prompt, context, system, query_classification)
        return
    yield complete(prompt, feature=feature, context=context, system=system, model=model,
                   query_classification=query_classification)


def _stream_provider(route: Route, feature: str, prompt: str, context: Optional[str], system: Optional[str],
                     query_classification: Optional[str]) -> Iterator[str]:
    """Stream the answer of Claude or an OpenAI-compatible server. Stop works like for the local model: the flag of
    the tracked call closes the connection and raises ``AiStopped`` (the caller must not keep the pieces)."""
    from app.services import agent_service

    provider = route.provider or {}
    transcript: List[Dict[str, Any]] = [{"role": "user", "content": OllamaService.build_prompt(prompt, context, query_classification)}]
    label = FEATURES[feature]["label"]
    wrote = False
    try:
        with ai_activity.track("generate", feature=feature, provider=route.label, model=provider.get("model") or route.model) as activity:
            for piece in agent_service.stream_text(provider, system or DEFAULT_SYSTEM, transcript, EXTERNAL_MAX_TOKENS, stop=activity.event):
                wrote = True
                yield piece
            activity.check()
    except ai_activity.AiStopped:
        raise
    except agent_service.AgentError as exc:
        raise TextGenerationError(f"{label} could not use {route.label}: {exc}") from exc
    except GeneratorExit:
        raise
    except Exception as exc:  # network and parsing problems of a provider must not become a 500 with a stack trace
        logger.warning("Provider %s failed for %s: %s", route.label, feature, exc)
        raise TextGenerationError(f"{label} could not use {route.label}: {exc}") from exc
    if not wrote:
        raise TextGenerationError(f"{route.label} returned an empty answer for {label.lower()}")


def _attributed(pieces: Iterator[str], feature: str) -> Iterator[str]:
    """Run each step of a streaming generator with ``feature`` set for ``ai_activity`` (the generator body runs in
    the caller's context, step by step, so the feature cannot simply be set around it)."""
    try:
        while True:
            with ai_activity.for_feature(feature):
                try:
                    piece = next(pieces)
                except StopIteration:
                    return
            yield piece
    finally:
        close = getattr(pieces, "close", None)
        if close:
            close()


def routed_elsewhere(feature: str) -> bool:
    """True when ``feature`` runs on a chosen external provider (Claude, OpenAI-compatible, Bob) right now."""
    try:
        return resolve(feature).provider is not None
    except Exception:  # a route to a provider that is gone: callers keep their local behaviour
        return False
