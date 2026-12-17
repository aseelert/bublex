"""How was this Bublex installed? (#136)

``git``      the code folder is a git checkout with an ``origin`` remote: the app can pull itself.
``homebrew`` ``BUBLEX_INSTALL=homebrew`` or the code lives under a Homebrew prefix: update with
             ``brew upgrade bublex`` (the app never pulls or restarts a brew install itself).
``docker``   ``BUBLEX_INSTALL=docker`` (set by the container image): the code is part of the image, so the update
             is a new image. The command shown is ``BUBLEX_UPGRADE_COMMAND`` or ``DOCKER_COMMAND``.
``unknown``  anything else: only the manual steps are shown.
"""
import os
import subprocess
from pathlib import Path
from typing import Dict, Optional

from app import version
from app import branding

BREW_PREFIXES = ("/opt/homebrew", "/usr/local/Cellar", "/home/linuxbrew")
BREW_COMMAND = "brew upgrade bublex"
DOCKER_COMMAND = "docker compose pull && docker compose up -d"
PACKAGED = ("homebrew", "docker")  # no git checkout: updates are releases, installed from outside the app


def docker_command() -> str:
    """How this container is updated. compose.yaml sets it for an image that is built from the checkout."""
    return (branding.env("UPGRADE_COMMAND") or "").strip() or DOCKER_COMMAND


def _code_root() -> Path:
    return Path(version._REPO_ROOT)


def _under_brew_prefix(path: Path) -> bool:
    text = str(path)
    return any(text == p or text.startswith(p + os.sep) for p in BREW_PREFIXES)


def _has_origin(root: Path) -> bool:
    if not (root / ".git").exists():
        return False
    from app.services import safe_git

    done = safe_git.run_git("remote", "get-url", "origin", cwd=root, timeout=5)  # no git binary or a hang: not a usable checkout
    return done.ok and bool(done.stdout.strip())


def detect() -> Dict[str, Optional[str]]:
    """``{"method": "git"|"homebrew"|"docker"|"unknown", "upgrade_command": str|None}``."""
    root = _code_root()
    if branding.env("INSTALL", "").strip().lower() == "docker":
        return {"method": "docker", "upgrade_command": docker_command()}
    if branding.env("INSTALL", "").strip().lower() == "homebrew" or _under_brew_prefix(root):
        return {"method": "homebrew", "upgrade_command": BREW_COMMAND}
    if _has_origin(root):
        return {"method": "git", "upgrade_command": None}
    return {"method": "unknown", "upgrade_command": None}
