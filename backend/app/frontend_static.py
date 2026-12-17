"""
Single-port mode: the backend serves the built web UI
=====================================================

Normally the web UI is served by its own process (the Vite dev server, or ``vite preview`` in a Homebrew
install) on port 5173, which forwards ``/api`` to the backend on port 8000. With
``BUBLEX_SERVE_FRONTEND=1`` the backend serves the built UI (``frontend/dist``) itself, so one process and
one port are enough. This is what a container image needs; ``BUBLEX_FRONTEND_MODE=backend`` in
``scripts/bublex.sh`` switches it on for a normal install.

Rules:

* Off by default: without the variable nothing here is registered and ``GET /`` answers as before.
* ``BUBLEX_FRONTEND_DIST`` names another folder with the built UI (default ``<repo>/frontend/dist``). When
  the folder has no ``index.html`` the mode stays off and the reason is logged; the API still starts.
* The API keeps its paths. ``/api``, ``/mcp``, ``/docs``, ``/redoc``, ``/openapi.json`` and ``/health`` are
  never answered from here, so an unknown API path is still a JSON 404 and trailing-slash redirects work.
* A file that exists in the folder is served as it is. Files under ``/assets`` carry a content hash in
  their name and may be cached for a year; everything else is revalidated.
* Any other path without a file extension is a page of the single-page app and gets ``index.html``
  (``/accounts/12`` must survive a reload). A missing file with an extension is a 404, never the HTML page.
* ``index.html`` is never cached, so the browser picks up a new build at the next load.
* Only ``GET`` and ``HEAD``. No directory listing, no path outside the folder (checked after resolving
  symbolic links).
"""
from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Optional

from fastapi import FastAPI
from starlette.exceptions import HTTPException
from starlette.requests import Request
from starlette.responses import FileResponse, Response
from starlette.routing import Match, Route

from app import branding

logger = logging.getLogger(__name__)

# First path segments that belong to the API and its tools; the web UI never answers them.
RESERVED = frozenset({"api", "mcp", "docs", "redoc", "openapi.json", "health"})
ASSETS_PREFIX = "assets/"
CACHE_HASHED = "public, max-age=31536000, immutable"
CACHE_REVALIDATE = "no-cache"

_dist: Optional[Path] = None  # set by install() when the mode is active


def enabled() -> bool:
    """Was single-port mode asked for (``BUBLEX_SERVE_FRONTEND``)?"""
    return str(branding.env("SERVE_FRONTEND", "")).strip().lower() in ("1", "true", "yes", "on")


def dist_dir() -> Path:
    """The folder with the built web UI: ``BUBLEX_FRONTEND_DIST`` or ``<repo>/frontend/dist``."""
    custom = branding.env("FRONTEND_DIST")
    if custom:
        return Path(os.path.expanduser(custom))
    return Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"


def active() -> bool:
    """Is the backend serving the web UI right now?"""
    return _dist is not None


def is_reserved(path: str) -> bool:
    """Does this URL path belong to the API (never served from the web UI folder)?"""
    first = path.lstrip("/").split("/", 1)[0]
    return first in RESERVED


def serves(path: str) -> bool:
    """Would this URL path be answered from the web UI folder (used by middlewares that only guard the API)?"""
    return active() and not is_reserved(path)


def _file_for(relative: str) -> Optional[Path]:
    """The file inside the folder for a URL path, or None (missing, a directory, or outside the folder)."""
    if _dist is None or not relative or "\x00" in relative:
        return None
    try:
        candidate = (_dist / relative).resolve()
        candidate.relative_to(_dist)
    except (OSError, ValueError):
        return None
    return candidate if candidate.is_file() else None


def _index() -> Response:
    return FileResponse(_dist / "index.html", media_type="text/html", headers={"Cache-Control": CACHE_REVALIDATE})


def index_response() -> Optional[Response]:
    """``index.html`` when the mode is active, else None (``GET /`` in main.py asks this first)."""
    return _index() if active() else None


async def _serve(request: Request) -> Response:
    relative = request.path_params.get("path", "")
    found = _file_for(relative)
    if found is not None:
        if found.name == "index.html":
            return _index()
        cache = CACHE_HASHED if relative.startswith(ASSETS_PREFIX) else CACHE_REVALIDATE
        return FileResponse(found, headers={"Cache-Control": cache})
    last = relative.rsplit("/", 1)[-1]
    if relative.startswith(ASSETS_PREFIX) or "." in last:
        raise HTTPException(status_code=404)  # a missing file must not come back as the HTML page
    return _index()


class _WebUiRoute(Route):
    """Catch-all for the web UI that does not match API paths at all.

    Because it reports "no match" for them, the router treats an unknown ``/api/...`` path exactly as
    without this route: its own trailing-slash redirect first, then the JSON 404."""

    def matches(self, scope):
        if scope["type"] == "http" and is_reserved(scope.get("path", "")):
            return Match.NONE, {}
        return super().matches(scope)


def install(app: FastAPI) -> bool:
    """Register the web UI routes. Call it after every API router is registered. Returns whether it is active."""
    global _dist
    _dist = None
    if not enabled():
        return False
    folder = dist_dir()
    try:
        folder = folder.resolve()
    except OSError:
        pass
    if not (folder / "index.html").is_file():
        logger.error(
            "BUBLEX_SERVE_FRONTEND is on, but %s has no index.html. The API runs; the web UI is not served. "
            "Build it (cd frontend && npm run build) or point BUBLEX_FRONTEND_DIST at a built copy.",
            folder,
        )
        return False
    _dist = folder
    app.router.routes.append(_WebUiRoute("/{path:path}", _serve, methods=["GET", "HEAD"], include_in_schema=False))
    logger.info("Single-port mode: serving the web UI from %s", folder)
    return True
