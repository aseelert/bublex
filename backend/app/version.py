"""
Version metadata
================

Backend version + git metadata, recorded with every applied database migration
and shown in Settings → Admin so applied scripts can be compared against the
running backend/frontend build.

Git info comes from ``APP_GIT_COMMIT`` / ``APP_GIT_BRANCH`` (for packaged
installs without a .git folder) or from the repository the code runs in.
"""
import os
import subprocess
from functools import lru_cache
from pathlib import Path
from typing import Dict, Optional

BACKEND_VERSION = "2.0.1"
_REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def _git(*args: str) -> Optional[str]:
    from app.services import safe_git  # local import: services import this module

    done = safe_git.run_git(*args, cwd=_REPO_ROOT, timeout=5)
    return done.stdout.strip() or None if done.ok else None


@lru_cache(maxsize=1)
def git_info() -> Dict[str, Optional[str]]:
    """Commit / branch the backend is running from (None when unknown)."""
    commit = os.getenv("APP_GIT_COMMIT") or _git("rev-parse", "--short", "HEAD")
    branch = os.getenv("APP_GIT_BRANCH") or _git("rev-parse", "--abbrev-ref", "HEAD")
    return {"commit": commit, "branch": branch}


def version_info() -> Dict[str, Optional[str]]:
    info = git_info()
    return {"version": BACKEND_VERSION, "git_commit": info["commit"], "git_branch": info["branch"]}
