"""
Agent providers
===============

Where the Bublex agent chat sends its prompts. The built-in provider is the local Ollama (always present,
nothing leaves this computer). The user can add more, each with a URL, an API key and a model:

* ``openai``    OpenAI and other OpenAI-compatible servers (default ``https://api.openai.com/v1``,
                ``<base>/chat/completions``, models from ``<base>/models``)
* ``anthropic`` Claude through the Anthropic API (default ``https://api.anthropic.com``, ``<base>/v1/messages``)
* ``bob``       Bob Shell (optional command line agent, see ``bob_shell``): only an API key (and its expiry)

The local Ollama is built in (id ``local-ollama``) and is not a stored provider.

Storage: a JSON file outside the database (``~/.bublex/agent_providers.json``, mode 600, override with
``BUBLEX_AGENT_CONFIG``), so there is no schema change. API keys are not in that file: they are in the secret store
(``secret_store``: macOS Keychain or the system store, a private file where there is none), under the name
``agent_provider_<id>``. ``migrate_keys`` moves keys of an older file once, at start (#144).
API keys are never returned by the API: the UI only sees ``has_key``.

An external provider receives the question and the tool results (note text the agent read). Sensitive notes
never expose their content through the tools, but everything else the agent reads is sent to that provider.
Adding one is therefore an explicit opt-in, and the UI says so.
"""
from __future__ import annotations

import json
import os
import re
import logging
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional
from app import branding

logger = logging.getLogger(__name__)

LOCAL_ID = "local-ollama"
BOB_ID = "bob"
KINDS = ("openai", "anthropic", "bob")

# Default base URLs of the two hosted APIs; any other server (a proxy, a local server) can be typed instead.
DEFAULT_URLS = {"anthropic": "https://api.anthropic.com", "openai": "https://api.openai.com/v1"}
_LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")
_lock = threading.Lock()


def config_path() -> Path:
    return Path(branding.env("AGENT_CONFIG") or branding.data_path("agent_providers.json")).expanduser()


def _read() -> Dict[str, Any]:
    try:
        data = json.loads(config_path().read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _write(data: Dict[str, Any]) -> None:
    path = config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    # created with 0600 from the start: the file holds API keys, so it is never readable by others, not even briefly
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(data, indent=2))
    os.chmod(tmp, 0o600)
    tmp.replace(path)


def normalize_url(kind: str, base_url: str) -> str:
    """The URL a provider uses. Empty means the default of the kind. Only https is accepted, plus http for a
    server on this computer (localhost). Claude takes the host (a trailing ``/v1`` is dropped, it is added per
    request); OpenAI-compatible servers take the base that holds ``/models`` and ``/chat/completions``.
    Raises ValueError otherwise."""
    from urllib.parse import urlparse

    if kind not in DEFAULT_URLS:
        raise ValueError(f"{kind} has no URL")
    url = (base_url or "").strip().rstrip("/") or DEFAULT_URLS[kind]
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in ("http", "https") or not host:
        raise ValueError("The URL must start with https:// (http:// only for localhost)")
    if parsed.scheme == "http" and host not in _LOCAL_HOSTS and not host.endswith(".localhost"):
        raise ValueError("The URL must use https (http:// is only allowed for a server on localhost)")
    if kind == "anthropic" and url.endswith("/v1"):
        url = url[:-3]
    return url


def _slug(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")
    return slug or "provider"


def _secret_name(provider_id: str) -> str:
    return f"agent_provider_{provider_id}"


def _stored_key(provider_id: str) -> Optional[str]:
    from app.services import secret_store

    return secret_store.get_secret(config_path().parent, _secret_name(provider_id))


def _raw_providers() -> List[Dict[str, Any]]:
    items = _read().get("providers")
    # an entry of a kind that no longer exists (for example a saved Ollama server) is ignored, not an error
    return [p for p in items if isinstance(p, dict) and p.get("id") and p.get("kind") in KINDS] if isinstance(items, list) else []


def list_providers() -> List[Dict[str, Any]]:
    """Stored (external) providers with their keys. Internal use only; use ``public`` for the API.
    The key comes from the secret store; a key still in the file (not migrated yet) is used as a fallback."""
    result = []
    for p in _raw_providers():
        key = _stored_key(p["id"]) or p.get("api_key") or ""
        result.append({**p, "api_key": key})
    return result


def migrate_keys() -> int:
    """Move API keys from the JSON file to the secret store: write, read back, then remove from the file. A key
    that cannot be stored stays in the file (warning without the key). Safe to run again. Returns how many moved."""
    from app.services import secret_store

    moved = 0
    with _lock:
        data = _read()
        items = data.get("providers")
        if not isinstance(items, list):
            return 0
        folder = config_path().parent
        for p in items:
            if not isinstance(p, dict) or not p.get("api_key") or not p.get("id"):
                continue
            key, name = p["api_key"], _secret_name(str(p["id"]))
            try:
                secret_store.set_secret(folder, name, key)
                ok = secret_store.get_secret(folder, name) == key
            except Exception as exc:  # noqa: BLE001
                ok = False
                logger.warning("API key of provider %s could not be moved to the secret store (%s); it stays in the file", p["id"], type(exc).__name__)
            if not ok:
                logger.warning("API key of provider %s was not moved to the secret store; it stays in the file", p["id"])
                continue
            p.pop("api_key", None)
            moved += 1
        if moved:
            _write(data)
    return moved


def get_provider(provider_id: Optional[str]) -> Optional[Dict[str, Any]]:
    for provider in list_providers():
        if provider["id"] == provider_id:
            return provider
    return None


def public(provider: Dict[str, Any]) -> Dict[str, Any]:
    if provider.get("kind") == "bob":
        return {"id": provider["id"], "name": provider.get("name") or "Bob Shell", "kind": "bob", "base_url": "", "model": "Bob Shell",
                "has_key": bool(provider.get("api_key")), "expires_at": provider.get("expires_at") or None, "external": True}
    return {
        "id": provider["id"],
        "name": provider.get("name") or provider["id"],
        "kind": provider.get("kind", "openai"),
        "base_url": provider.get("base_url", ""),
        "model": provider.get("model", ""),
        "has_key": bool(provider.get("api_key")),
        "external": True,
    }


def _valid_expiry(value: Any) -> Optional[str]:
    text = str(value or "").strip()
    if not text:
        return None
    from datetime import datetime

    try:
        datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("expires_at must be a date like 2027-02-05T23:00:00Z") from exc
    return text


def _store_key(provider_id: str, api_key: str, existing: Optional[Dict[str, Any]]) -> None:
    """Write a key to the secret store, unless it is the one already stored."""
    from app.services import secret_store

    if existing is None or existing.get("api_key") != api_key or _stored_key(provider_id) != api_key:
        secret_store.set_secret(config_path().parent, _secret_name(provider_id), api_key)


def save_bob(payload: Dict[str, Any]) -> Dict[str, Any]:
    """The single Bob Shell entry (id ``bob``): API key and its expiry. An empty key keeps the stored one."""
    with _lock:
        data = _read()
        providers = list_providers()
        existing = next((p for p in providers if p["id"] == BOB_ID), None)
        api_key = (payload.get("api_key") or "").strip() or (existing or {}).get("api_key", "")
        if not api_key:
            raise ValueError("An API key is required for Bob (import the key file or paste the key)")
        if len(api_key) < 20 or any(ch.isspace() for ch in api_key):
            raise ValueError("That does not look like a Bob API key")
        record = {"id": BOB_ID, "name": (payload.get("name") or "").strip() or "Bob Shell", "kind": "bob",
                  "expires_at": _valid_expiry(payload["expires_at"]) if "expires_at" in payload else (existing or {}).get("expires_at")}
        _store_key(BOB_ID, api_key, existing)
        data["providers"] = [record] + [p for p in _raw_providers() if p["id"] != BOB_ID]
        _write(data)
    return public({**record, "api_key": api_key})


def save_provider(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Create or update. An empty ``api_key`` on update keeps the stored key."""
    kind = payload.get("kind")
    if kind not in KINDS:
        raise ValueError(f"kind must be one of {', '.join(KINDS)}")
    if kind == "bob":
        return save_bob(payload)
    base_url = normalize_url(kind, payload.get("base_url") or "")
    model = (payload.get("model") or "").strip()
    if not model:
        raise ValueError("A model name is required (use Discover models, or type for example claude-sonnet-5-5)")
    name = (payload.get("name") or "").strip() or kind
    with _lock:
        data = _read()
        providers = list_providers()
        provider_id = payload.get("id")
        existing = next((p for p in providers if p["id"] == provider_id), None)
        if existing is None:
            provider_id = _slug(name)
            taken = {p["id"] for p in providers} | {LOCAL_ID}
            base_id, n = provider_id, 2
            while provider_id in taken:
                provider_id, n = f"{base_id}-{n}", n + 1
        api_key = (payload.get("api_key") or "").strip() or (existing or {}).get("api_key", "")
        if not api_key:
            raise ValueError("An API key is required for this provider")
        record = {"id": provider_id, "name": name, "kind": kind, "base_url": base_url, "model": model}
        _store_key(provider_id, api_key, existing)
        providers = [record if p["id"] == provider_id else p for p in _raw_providers()]
        if existing is None:
            providers.append(record)
        data["providers"] = providers
        _write(data)
    return public({**record, "api_key": api_key})


def delete_provider(provider_id: str) -> bool:
    with _lock:
        data = _read()
        providers = list_providers()
        kept = [p for p in _raw_providers() if p["id"] != provider_id]
        if len(kept) == len(providers):
            return False
        data["providers"] = kept
        routes = data.get("feature_models")
        if isinstance(routes, dict):  # a feature routed to the deleted provider goes back to the local default
            data["feature_models"] = {k: v for k, v in routes.items() if not (isinstance(v, dict) and v.get("provider_id") == provider_id)}
        default = data.get("default_model")
        if isinstance(default, dict) and default.get("provider_id") == provider_id:  # the global default goes back to local too
            data.pop("default_model", None)
        _write(data)
        from app.services import secret_store

        secret_store.delete_secret(config_path().parent, _secret_name(provider_id))  # after the file is saved
    return True


OLLAMA_ID = "ollama"  # id of the local Ollama in the feature routes (the agent chat calls it ``local-ollama``)


def get_feature_models() -> Dict[str, Dict[str, Optional[str]]]:
    """Per AI feature: which provider and model write the text (``{feature: {"provider_id", "model"}}``). A feature
    without an entry uses the local default (see ``text_generation``)."""
    routes = _read().get("feature_models")
    result: Dict[str, Dict[str, Optional[str]]] = {}
    if isinstance(routes, dict):
        for feature, route in routes.items():
            if isinstance(route, dict):
                provider_id = route.get("provider_id") if isinstance(route.get("provider_id"), str) and route.get("provider_id") else None
                model = route.get("model") if isinstance(route.get("model"), str) and route.get("model").strip() else None
                if provider_id or model:
                    result[str(feature)] = {"provider_id": provider_id, "model": model}
    return result


def set_feature_models(routes: Dict[str, Dict[str, Optional[str]]]) -> None:
    """Replace all routes. Entries with neither provider nor model are dropped (= local default)."""
    clean = {f: {"provider_id": r.get("provider_id") or None, "model": (r.get("model") or "").strip() or None}
             for f, r in routes.items() if r.get("provider_id") or (r.get("model") or "").strip()}
    with _lock:
        data = _read()
        if clean:
            data["feature_models"] = clean
        else:
            data.pop("feature_models", None)
        _write(data)


def get_default_model() -> Dict[str, Optional[str]]:
    """The global default for every AI feature without a route of its own (``{"provider_id", "model"}``, both
    ``None`` = the local Ollama). Set it once on a host without a strong CPU or GPU (a NAS) so that each feature does
    not need its own route (#113). A route of a feature always wins."""
    default = _read().get("default_model")
    if isinstance(default, dict):
        provider_id = default.get("provider_id") if isinstance(default.get("provider_id"), str) and default.get("provider_id") else None
        model = default.get("model") if isinstance(default.get("model"), str) and default.get("model").strip() else None
        if provider_id and provider_id not in (OLLAMA_ID, LOCAL_ID):
            return {"provider_id": provider_id, "model": model}
    return {"provider_id": None, "model": None}


def set_default_model(provider_id: Optional[str], model: Optional[str]) -> None:
    """Store the global default; the local Ollama (or nothing) removes it."""
    with _lock:
        data = _read()
        if provider_id and provider_id not in (OLLAMA_ID, LOCAL_ID):
            data["default_model"] = {"provider_id": provider_id, "model": (model or "").strip() or None}
        else:
            data.pop("default_model", None)
        _write(data)


def get_system_prompt() -> Optional[str]:
    prompt = _read().get("system_prompt")
    return prompt.strip() if isinstance(prompt, str) and prompt.strip() else None


def set_system_prompt(prompt: Optional[str]) -> None:
    with _lock:
        data = _read()
        if prompt and prompt.strip():
            data["system_prompt"] = prompt.strip()
        else:
            data.pop("system_prompt", None)
        _write(data)


SCOPES = ("local", "external")


def _tools_key(scope: str) -> str:
    if scope not in SCOPES:
        raise ValueError(f"scope must be one of {', '.join(SCOPES)}")
    return "tools" if scope == "local" else "tools_external"


def get_tools(scope: str = "local") -> Optional[List[str]]:
    """The user's chosen tool names for ``scope`` (local = the built-in Ollama, external = Claude, ChatGPT, Bob), or None for the default."""
    tools = _read().get(_tools_key(scope))
    if not isinstance(tools, list):
        return None
    # Selections stored before the rename (synaptik_*) are mapped to the current names; the file is rewritten on the next save.
    return list(dict.fromkeys(branding.canonical_tool_name(t) for t in tools if isinstance(t, str)))


def set_tools(tools: Optional[List[str]], scope: str = "local") -> None:
    """Store a hand-picked list (or None for the default). A stored preset is cleared: the two never apply together."""
    key = _tools_key(scope)
    with _lock:
        data = _read()
        data.pop(key + "_preset", None)
        if tools is None:
            data.pop(key, None)
        else:
            data[key] = list(tools)
        _write(data)


def get_tools_preset(scope: str = "local") -> Optional[str]:
    """The tool preset chosen for ``scope`` (``small``, ``core``, ``read`` or ``all``), or None (default or a hand-picked list)."""
    value = _read().get(_tools_key(scope) + "_preset")
    return value if isinstance(value, str) and value else None


def set_tools_preset(preset: str, scope: str = "local") -> None:
    """Store a preset by its key; its tool list is worked out on every call, so new tools join it. Clears a hand-picked list."""
    key = _tools_key(scope)
    with _lock:
        data = _read()
        data.pop(key, None)
        data[key + "_preset"] = preset
        _write(data)
