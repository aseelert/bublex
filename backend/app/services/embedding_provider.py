"""
Which model makes the vectors of the search index (issue #98)
=============================================================

By default the local Ollama makes the vectors (embeddings) of notes, search words, document and wiki passages, with
the embedding model of Settings → AI (``mxbai-embed-large``, 1024 numbers per vector). Instead, an OpenAI-compatible
embeddings server can be chosen in Settings → AI → Search index model: its address, an API key and a model.

That is an **opt-in exception to local-first** (CLAUDE.md section 7), asked for by the owner in #98: the server then
receives the text of every note that is indexed (sensitive notes never: they are not indexed at all), every search
text that is searched by meaning, and the passages of the document folders and the wiki. Choosing it needs an
explicit confirmation (``confirm_outside``); the default stays the local Ollama.

Storage (no database change)
----------------------------
* Address, model and vector size: the private provider file of the AI settings (``agent_providers.json``, key
  ``embeddings``, mode 600, outside the database and its backups).
* The API key: the secret store (system credential store, else a private file next to that file); the API can set
  or delete it and ask whether one is set, never read it back.

Never two models in one search
------------------------------
Every vector is labelled with the model that made it (``model_id()``; for Ollama the model name, as before; for an
outside server ``<model> via <host>`` plus the vector size when one is asked for). Notes record it in
``notes.embedding_model``; while notes of another model are in the index, search and chat use words only
(``vector_state.vector_search_paused``) until the re-index is done, so a query vector is never compared with vectors of
another model. Document and wiki passages of an outside model live in a collection of their own
(``DocumentVectors``); their sync state remembers which model embedded a file.

Other vector sizes (step 2)
---------------------------
The notes collection holds one vector size. 1024 (the default) keeps ``notes_embeddings_v2``; any other size gets a
collection of its own (``notes_embeddings_v2_d<size>``), so switching never drops or changes the existing index. The
size is found when the server is tested on saving (one short test text). After a switch the notes are re-indexed
(Settings → AI shows how many are still to do and offers **Re-index all notes**); search uses words only meanwhile.
"""
from __future__ import annotations

import logging
import threading
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from app.config import MILVUS_EMBEDDING_DIMENSION

logger = logging.getLogger(__name__)

OLLAMA = "ollama"
OPENAI = "openai"
PROVIDERS = (OLLAMA, OPENAI)
SECRET_NAME = "embeddings-api-key"
MAX_TEXT_CHARS = 8000  # one input; the chunks of a note are about 1100 characters plus a short header
TIMEOUT = 60.0
CONNECT_TIMEOUT = 5.0  # a server that does not answer at all must not hold a meaning search for a minute
MIN_DIMENSION, MAX_DIMENSION = 64, 8192  # Milvus FLOAT_VECTOR limits are wider; outside these something is wrong

_lock = threading.Lock()


class EmbeddingProviderError(Exception):
    """The outside embeddings server could not make a vector. The message is meant for the user."""


# ── configuration ────────────────────────────────────────────────────────────

def _store():
    from app.services import agent_providers

    return agent_providers


def _secret_folder():
    return _store().config_path().parent


def config() -> Dict[str, Any]:
    """The stored choice: ``{"provider", "base_url", "model", "dimensions"}`` (Ollama when nothing is stored)."""
    data = _store()._read().get("embeddings") or {}
    provider = data.get("provider") if data.get("provider") in PROVIDERS else OLLAMA
    dims = data.get("dimensions")
    return {
        "provider": provider,
        "base_url": str(data.get("base_url") or ""),
        "model": str(data.get("model") or ""),
        "dimensions": int(dims) if isinstance(dims, int) and MIN_DIMENSION <= dims <= MAX_DIMENSION else None,
        "request_dimensions": bool(data.get("request_dimensions")),
    }


def is_outside() -> bool:
    """True when an outside (OpenAI-compatible) server makes the vectors."""
    try:
        cfg = config()
    except Exception:  # noqa: BLE001 - unreadable file: the local default
        return False
    return cfg["provider"] == OPENAI and bool(cfg["model"]) and bool(cfg["base_url"])


def api_key() -> Optional[str]:
    from app.services import secret_store

    return secret_store.get_secret(_secret_folder(), SECRET_NAME)


def has_key() -> bool:
    return api_key() is not None


def key_stored_in() -> str:
    from app.services import secret_store

    return secret_store.where(_secret_folder())


def _host(base_url: str) -> str:
    return (urlparse(base_url).hostname or "").lower()


def model_id(cfg: Optional[Dict[str, Any]] = None) -> str:
    """The label of the vectors the configured model makes (stored per note as ``embedding_model``)."""
    cfg = cfg or config()
    if cfg["provider"] == OPENAI and cfg["model"] and cfg["base_url"]:
        label = f"{cfg['model']} via {_host(cfg['base_url'])}"
        if cfg.get("request_dimensions") and cfg.get("dimensions"):
            label += f", {cfg['dimensions']}"
        return label
    from app.config import OLLAMA_EMBEDDING_MODEL

    try:
        from app.services.ollama_service import OllamaService

        return OllamaService().embedding_model or OLLAMA_EMBEDDING_MODEL
    except Exception:  # noqa: BLE001 - settings unreadable: the config default
        return OLLAMA_EMBEDDING_MODEL


def dimension(cfg: Optional[Dict[str, Any]] = None) -> int:
    """Numbers per vector of the configured model (1024 for the local default)."""
    try:
        cfg = cfg or config()
    except Exception:  # noqa: BLE001
        return MILVUS_EMBEDDING_DIMENSION
    if cfg["provider"] == OPENAI and cfg.get("dimensions"):
        return int(cfg["dimensions"])
    return MILVUS_EMBEDDING_DIMENSION


def bare_model(label: str) -> str:
    """``text-embedding-3-small via api.openai.com, 1024`` -> ``text-embedding-3-small`` (for SEARCH_SCORES_BY_MODEL)."""
    return (label or "").split(" via ", 1)[0]


def save(provider: str, *, base_url: str = "", model: str = "", api_key_value: Optional[str] = None,
         clear_key: bool = False, dimensions: Optional[int] = None, request_dimensions: bool = False) -> Dict[str, Any]:
    """Store the choice (the key goes to the secret store). Validates the address (https, or http on this computer)."""
    from app.services import secret_store

    if provider not in PROVIDERS:
        raise ValueError("provider must be ollama or openai")
    entry: Dict[str, Any] = {"provider": provider}
    if provider == OPENAI:
        if not (model or "").strip():
            raise ValueError("Name the embedding model, for example text-embedding-3-small")
        entry["base_url"] = _store().normalize_url("openai", base_url)
        entry["model"] = model.strip()[:200]
        if dimensions is not None:
            if not MIN_DIMENSION <= int(dimensions) <= MAX_DIMENSION:
                raise ValueError(f"The vector size must be between {MIN_DIMENSION} and {MAX_DIMENSION}")
            entry["dimensions"] = int(dimensions)
        entry["request_dimensions"] = bool(request_dimensions)
    else:  # keep the outside settings for an easy way back, but they are not used
        old = config()
        entry.update({k: old[k] for k in ("base_url", "model", "dimensions", "request_dimensions") if old.get(k)})
        entry["provider"] = OLLAMA
    with _lock:
        data = _store()._read()
        data["embeddings"] = entry
        _store()._write(data)
    if clear_key:
        secret_store.delete_secret(_secret_folder(), SECRET_NAME)
    elif api_key_value:
        secret_store.set_secret(_secret_folder(), SECRET_NAME, api_key_value.strip())
    return config()


# ── making a vector ──────────────────────────────────────────────────────────

def embed(text: str, cfg: Optional[Dict[str, Any]] = None, key: Optional[str] = None) -> List[float]:
    """One vector from the outside server (``POST <base>/embeddings``). Refused while AI is switched off.
    ``key=None`` uses the stored key; ``""`` sends no key."""
    import httpx

    from app.services import ai_activity, ai_http

    cfg = cfg or config()
    key = key if key is not None else api_key()
    url = f"{cfg['base_url'].rstrip('/')}/embeddings"
    body: Dict[str, Any] = {"model": cfg["model"], "input": (text or " ")[:MAX_TEXT_CHARS]}
    if cfg.get("request_dimensions") and cfg.get("dimensions"):
        body["dimensions"] = int(cfg["dimensions"])  # models that can shorten their vectors (text-embedding-3-*)
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    try:
        with ai_activity.track("embed", provider=_host(cfg["base_url"]) or "embeddings", model=cfg["model"]) as activity:
            response = ai_http.post(url, json=body, headers=headers, stop=activity.event,
                                     timeout=httpx.Timeout(TIMEOUT, connect=CONNECT_TIMEOUT))
    except httpx.HTTPError as exc:
        raise EmbeddingProviderError(f"The embeddings server {_host(cfg['base_url'])} could not be reached: "
                                     f"{type(exc).__name__}") from None
    if response.status_code in (401, 403):
        raise EmbeddingProviderError("The embeddings server refused the API key.")
    if response.status_code >= 400:
        raise EmbeddingProviderError(f"The embeddings server answered {response.status_code}: {response.text[:200]}")
    try:
        vector = response.json()["data"][0]["embedding"]
    except (ValueError, KeyError, IndexError, TypeError):
        raise EmbeddingProviderError("The embeddings server sent no vector (expected data[0].embedding).") from None
    if not isinstance(vector, list) or not vector:
        raise EmbeddingProviderError("The embeddings server sent an empty vector.")
    return [float(v) for v in vector]


def test(cfg: Dict[str, Any], key: Optional[str]) -> int:
    """Embed one short test text with the given settings; returns the vector size."""
    vector = embed("Bublex test: renewal of the data platform", cfg=cfg, key=key)
    if not MIN_DIMENSION <= len(vector) <= MAX_DIMENSION:
        raise EmbeddingProviderError(f"The server sent a vector of {len(vector)} numbers; that is not usable.")
    return len(vector)
