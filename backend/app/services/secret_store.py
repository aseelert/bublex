"""
Secrets for personal sources (e.g. the monday.com API token)
============================================================

A secret is kept in the operating system's credential store when one is available (macOS Keychain,
Windows Credential Manager, Linux Secret Service, through the ``keyring`` package). Where there is none
(a server without a desktop session, or ``keyring`` not installed), it goes into a file next to the
personal sources settings, readable only by the user. Never in the database, the settings file or a log.

The API can set or delete a secret and ask whether one is set; it can never read one back.
``BUBLEX_SECRET_STORE=file`` always uses the file (the tests set it, so they never touch the real store).
"""
from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Optional
from app import branding

logger = logging.getLogger(__name__)
SERVICE = "synaptik"  # keychain entry name; kept on purpose so stored secrets survive the rename


def _keyring():
    if branding.env("SECRET_STORE") == "file":  # tests, or a user who prefers the file
        return None
    try:
        import keyring
        from keyring.backends import fail

        if isinstance(keyring.get_keyring(), fail.Keyring):
            return None
        return keyring
    except Exception:  # not installed or no usable backend
        return None


def _file(folder: Path, name: str) -> Path:
    return folder / "secrets" / name


def where(folder: Path) -> str:
    return "system credential store" if _keyring() else f"file {_file(folder, '*').parent}"


def set_secret(folder: Path, name: str, value: str) -> str:
    """Store a secret; returns where it went."""
    kr = _keyring()
    if kr:
        try:
            kr.set_password(SERVICE, name, value)
            _file(folder, name).unlink(missing_ok=True)
            return "system credential store"
        except Exception as exc:  # e.g. a locked keychain: fall back to the file
            logger.warning("credential store not usable (%s); using a private file", type(exc).__name__)
    p = _file(folder, name)
    p.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "posix":
        os.chmod(p.parent, 0o700)
    fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(value)
    return "private file"


def get_secret(folder: Path, name: str) -> Optional[str]:
    kr = _keyring()
    if kr:
        try:
            value = kr.get_password(SERVICE, name)
            if value:
                return value
        except Exception:
            pass
    try:
        value = _file(folder, name).read_text(encoding="utf-8").strip()
        return value or None
    except OSError:
        return None


def delete_secret(folder: Path, name: str) -> None:
    kr = _keyring()
    if kr:
        try:
            kr.delete_password(SERVICE, name)
        except Exception:
            pass
    _file(folder, name).unlink(missing_ok=True)


def has_secret(folder: Path, name: str) -> bool:
    return get_secret(folder, name) is not None
