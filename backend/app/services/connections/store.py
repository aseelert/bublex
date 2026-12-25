"""
Settings of a connected tool
============================

One small JSON file per connection next to the database (``connection-<name>.json``), like the webhooks file, so no
database change is needed and it moves with the data folder. Tokens never go into it: they are in ``secret_store``.
``BUBLEX_CONNECTIONS_DIR`` puts the files somewhere else (the tests use it).
"""
from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from app import branding, config
from app.services import secret_store

logger = logging.getLogger(__name__)


class StoreUnreadable(RuntimeError):
    """The file exists but cannot be read. Never treated as empty: that would forget what was already sent."""


def folder() -> Path:
    override = branding.env("CONNECTIONS_DIR")
    if override:
        return Path(override).expanduser()
    url = config.DATABASE_URL
    if url.startswith("sqlite:///") and ":memory:" not in url:
        parent = Path(url[len("sqlite:///"):]).parent
        return parent.parent if parent.name == "structured" else parent
    return Path(".")


class Store:
    def __init__(self, name: str) -> None:
        self.name = name
        self._lock = threading.RLock()

    @property
    def path(self) -> Path:
        return folder() / f"connection-{self.name}.json"

    def load(self) -> Dict[str, Any]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError) as exc:
            raise StoreUnreadable(f"{self.path.name} cannot be read. Restore it from a backup or remove it to start again.") from exc
        return data if isinstance(data, dict) else {}

    def update(self, change: Callable[[Dict[str, Any]], Any]) -> Dict[str, Any]:
        """Read, change and replace the file in one step; a crash leaves the old or the new file, never half of one."""
        with self._lock:
            data = self.load()
            change(data)
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp = tempfile.mkstemp(dir=self.path.parent, prefix=f".{self.path.name}-")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    json.dump(data, handle, indent=1, ensure_ascii=False)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(tmp, self.path)
            except BaseException:
                Path(tmp).unlink(missing_ok=True)
                raise
            return data


def _key(name: str) -> str:
    return f"connection-{name}"


def set_token(name: str, value: str) -> None:
    secret_store.set_secret(folder(), _key(name), value)


def get_token(name: str) -> Optional[str]:
    return secret_store.get_secret(folder(), _key(name))


def delete_token(name: str) -> None:
    secret_store.delete_secret(folder(), _key(name))


def has_token(name: str) -> bool:
    return secret_store.has_secret(folder(), _key(name))
