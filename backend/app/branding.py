"""Product naming (Bublex, formerly Synaptik): one place for every name that exists in two spellings.

Bublex was called Synaptik until 2026-11. Existing installs keep working without manual steps:

* **Environment variables**: ``BUBLEX_X`` is read first, ``SYNAPTIK_X`` is the fallback (``env("X")``).
* **Data and config folders**: ``~/.bublex`` and ``~/.config/bublex`` are preferred when they exist, the old
  ``~/.synaptik`` / ``~/.config/synaptik`` are used when only those exist (``data_dir()``, ``config_dir()``).
* **Migration** (``migrate_legacy_dirs()``, called once at startup): if the new folder does not exist and the old one
  is a real folder it is *renamed* (never copied) and a symlink ``old -> new`` is left behind, so tools that still use
  the old path keep working. If the rename fails the old folder stays in use and a warning is logged.
  The migration is switched by ``BUBLEX_MIGRATE_DIRS`` (default: see ``MIGRATE_DIRS_DEFAULT``).
* **MCP tool names**: ``synaptik_*`` is the old spelling of ``bublex_*`` (``canonical_tool_name``).

Not renamed on purpose: the OS keychain service name (``secret_store``), calendar UIDs ``...@synaptik.local`` (a calendar
client would show duplicates if the UID changed) and the Homebrew tap repository name.
"""
from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

PRODUCT_NAME = "Bublex"
PREFIX = "BUBLEX_"
LEGACY_PREFIX = "SYNAPTIK_"
TOOL_PREFIX = "bublex_"
LEGACY_TOOL_PREFIX = "synaptik_"

# "0" keeps the one-time folder rename switched off until the maintainer enables it; set to "1" to migrate by default.
MIGRATE_DIRS_DEFAULT = "1"

DATA_DIR_NAME = ".bublex"
LEGACY_DATA_DIR_NAME = ".synaptik"
CONFIG_DIR_NAME = "bublex"
LEGACY_CONFIG_DIR_NAME = "synaptik"


def env(name: str, default: Optional[str] = None) -> Optional[str]:
    """``BUBLEX_<name>`` if set, else ``SYNAPTIK_<name>``, else ``default``. ``name`` is given without the prefix."""
    for prefix in (PREFIX, LEGACY_PREFIX):
        if name.upper().startswith(prefix):
            name = name[len(prefix):]
            break
    for prefix in (PREFIX, LEGACY_PREFIX):
        value = os.environ.get(prefix + name)
        if value is not None:
            return value
    return default


def _home() -> Path:
    return Path.home()


def _pick(new: Path, old: Path) -> Path:
    if new.exists():
        return new
    if old.exists():
        return old
    return new


def state_dir() -> Optional[Path]:
    """``BUBLEX_STATE_DIR``: one folder for everything that normally lives in ``~/.bublex`` and ``~/.config/bublex``
    (login file, backup key, tokens). The container image sets it to ``/data/config`` so it is on the data volume."""
    custom = (env("STATE_DIR") or "").strip()
    return Path(custom).expanduser() if custom else None


def data_dir() -> Path:
    """``BUBLEX_STATE_DIR`` when set; else ``~/.bublex`` when it exists, else ``~/.synaptik`` when only that exists, else ``~/.bublex``."""
    custom = state_dir()
    if custom:
        return custom
    home = _home()
    return _pick(home / DATA_DIR_NAME, home / LEGACY_DATA_DIR_NAME)


def config_dir() -> Path:
    """``BUBLEX_STATE_DIR`` when set; else ``~/.config/bublex`` when it exists, else ``~/.config/synaptik`` when only that exists, else the new one."""
    custom = state_dir()
    if custom:
        return custom
    base = _home() / ".config"
    return _pick(base / CONFIG_DIR_NAME, base / LEGACY_CONFIG_DIR_NAME)


def data_path(*parts: str) -> Path:
    return data_dir().joinpath(*parts)


def config_path(*parts: str) -> Path:
    return config_dir().joinpath(*parts)


def canonical_tool_name(name):
    """Map an old ``synaptik_*`` MCP tool name to ``bublex_*``; anything else is returned unchanged."""
    if isinstance(name, str) and name.startswith(LEGACY_TOOL_PREFIX):
        return TOOL_PREFIX + name[len(LEGACY_TOOL_PREFIX):]
    return name


def migration_enabled() -> bool:
    return str(env("MIGRATE_DIRS", MIGRATE_DIRS_DEFAULT)).strip().lower() in ("1", "true", "yes", "on")


def _migrate_one(new: Path, old: Path) -> str:
    """Returns what happened: ``fresh``, ``already``, ``both``, ``moved`` or ``failed``."""
    if os.path.lexists(new):
        return "both" if (old.exists() and not old.is_symlink()) else "already"
    if not old.is_dir() or old.is_symlink():
        return "fresh"
    try:
        new.parent.mkdir(parents=True, exist_ok=True)
        os.rename(old, new)
    except OSError as exc:
        logger.warning("Could not move %s to %s (%s); keeping %s in use.", old, new, exc, old)
        return "failed"
    try:
        os.symlink(new, old, target_is_directory=True)
    except OSError as exc:
        logger.warning("Moved %s to %s but could not leave a symlink at the old path: %s", old, new, exc)
    logger.info("Moved %s to %s (symlink left at the old path).", old, new)
    return "moved"


def migrate_legacy_dirs(force: bool = False) -> dict:
    """Rename ``~/.synaptik`` and ``~/.config/synaptik`` to the Bublex names (see the module docstring).

    Idempotent. A no-op unless ``BUBLEX_MIGRATE_DIRS`` is on (or ``force``). Never raises."""
    if not (force or migration_enabled()):
        return {"enabled": False}
    home = _home()
    result = {"enabled": True}
    for key, new, old in (
        ("data", home / DATA_DIR_NAME, home / LEGACY_DATA_DIR_NAME),
        ("config", home / ".config" / CONFIG_DIR_NAME, home / ".config" / LEGACY_CONFIG_DIR_NAME),
    ):
        try:
            result[key] = _migrate_one(new, old)
        except Exception as exc:  # noqa: BLE001 - startup must never fail because of the rename
            logger.warning("Folder migration for %s failed: %s", old, exc)
            result[key] = "failed"
    return result
