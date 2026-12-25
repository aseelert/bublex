"""Is the local AI (Ollama) reachable right now?

One cheap probe, cached for a few seconds, shared by the header status pill (through
``GET /api/index/activity``), the MCP tool ``bublex_get_ai_activity`` and the AI endpoints.
When Ollama is busy answering one of our own requests it is reachable by definition, so
no probe is made then. Nothing is stored.

``AiUnavailableError`` is what the Ollama client raises when the server cannot be reached.
The API turns it into ``503`` with ``{"error": "ai_unavailable", "detail": "..."}``; the
detail never contains the raw exception text.

``AiDisabledError`` (a kind of ``AiUnavailableError``) is raised instead while AI is switched off
(feature flag ``ai``, see ``ai_switch``): ``503`` with ``{"error": "ai_off", ...}``. Then no probe
is made either; the status says ``reason: "ai_off"``.
"""
from __future__ import annotations

import threading
import time
from typing import Any, Dict, List, Optional

import httpx

from app.services import ai_activity

CACHE_SECONDS = 5.0
PROBE_TIMEOUT_SECONDS = 3.0
ERROR_CODE = "ai_unavailable"
MESSAGE = "Ollama is not reachable"

_lock = threading.Lock()
_cache: Optional[Dict[str, Any]] = None
_cached_at = 0.0
_installed: Optional[List[str]] = None  # the models of the last probe


class AiUnavailableError(Exception):
    """The local AI server cannot be reached (connection refused, host down, connect timeout)."""

    code = ERROR_CODE

    def __init__(self, message: str = MESSAGE):
        super().__init__(message)


OFF_CODE = "ai_off"
OFF_MESSAGE = "AI is switched off (Settings, Admin, Features, AI). Search finds words only."


class AiDisabledError(AiUnavailableError):
    """AI is switched off (feature flag ``ai``): nothing is sent to a model. Raised before any request."""

    code = OFF_CODE

    def __init__(self, message: str = OFF_MESSAGE):
        super().__init__(message)


def missing_model(service: Any, installed: List[str]) -> Optional[str]:
    """The chat model AI features use by default when Ollama does not have it, else ``None``. ``None`` too when the
    default is another provider. Compared like Ollama does: a name without a tag means ``:latest``."""
    from app.services import agent_providers, text_generation

    if agent_providers.get_default_model()["provider_id"] and text_generation.external_enabled():
        return None
    name = service.model
    full = name if ":" in name.rsplit("/", 1)[-1] else f"{name}:latest"
    return None if full.lower() in {model.lower() for model in installed} else name


def _probe() -> tuple[bool, Optional[str]]:
    """Does Ollama answer, and which chat model is missing."""
    global _installed
    from app.services.ai_switch import ai_enabled
    from app.services.ollama_service import OllamaService

    if not ai_enabled():  # switched off: no request to Ollama, not even a probe
        return False, None
    try:
        service = OllamaService()
        with httpx.Client(base_url=service.base_url, timeout=PROBE_TIMEOUT_SECONDS) as client:
            response = client.get("/api/tags")
        if response.status_code != 200:
            return False, None
        _installed = installed = [m["name"] for m in response.json().get("models") or [] if m.get("name")]
        return True, missing_model(service, installed)
    except Exception:
        return False, None


def _missing_from_last_probe() -> Optional[str]:
    """``missing_model`` for the model chosen now, without asking Ollama."""
    from app.services.ollama_service import OllamaService

    try:
        return missing_model(OllamaService(), _installed) if _installed is not None else None
    except Exception:  # noqa: BLE001 - the pill must not fail
        return None


def get_status(force: bool = False) -> Dict[str, Any]:
    """``{"reachable": bool, "reason": "ai_unavailable"|"ai_off"|None, "message": str|None, "checked_at": epoch,
    "missing_model": str|None}``. ``missing_model`` names the default chat model while Ollama does not have it.
    While AI is switched off nothing is probed: ``reachable`` is false, ``reason`` is ``ai_off``, ``enabled`` false."""
    global _cache, _cached_at
    from app.services.ai_switch import ai_enabled

    if not ai_enabled():
        return {"reachable": False, "reason": OFF_CODE, "message": OFF_MESSAGE, "checked_at": time.time(), "enabled": False,
                "missing_model": None}
    now = time.monotonic()
    with _lock:
        if not force and _cache is not None and now - _cached_at < CACHE_SECONDS:
            return dict(_cache)
    if ai_activity.snapshot()["busy"]:
        reachable, missing = True, _missing_from_last_probe()
        if missing:  # do not repeat an old "missing": the model may have been installed since
            answered, now_missing = _probe()
            missing = now_missing if answered else missing
    else:
        reachable, missing = _probe()
    result = {
        "reachable": reachable,
        "reason": None if reachable else ERROR_CODE,
        "message": None if reachable else MESSAGE,
        "checked_at": time.time(),
        "enabled": True,
        "missing_model": missing,
    }
    with _lock:
        _cache, _cached_at = result, time.monotonic()
    return dict(result)


def mark_unreachable() -> None:
    """A real request just failed to connect: show it at once instead of after the next probe."""
    global _cache, _cached_at
    with _lock:
        _cache = {"reachable": False, "reason": ERROR_CODE, "message": MESSAGE, "checked_at": time.time()}
        _cached_at = time.monotonic()


def reset_cache() -> None:
    global _cache, _cached_at, _installed
    with _lock:
        _cache, _cached_at, _installed = None, 0.0, None
