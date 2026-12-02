"""Migration definition."""
from dataclasses import dataclass
from typing import Callable, Optional

from sqlalchemy.engine import Connection


@dataclass(frozen=True)
class Migration:
    """One explicit, auditable schema/data migration.

    id            Sortable id, e.g. ``0002_feature_flags``. Never rename or reuse.
    description   Human-readable summary shown in the Admin UI.
    up            ``up(conn)`` applies the change. It MUST be idempotent and keep
                  existing user data intact (add, never drop or rewrite casually).
    transactional Run inside one transaction (default). The legacy baseline opens
                  its own connections, so it runs without an outer transaction.
    """

    id: str
    description: str
    up: Callable[[Optional[Connection]], None]
    transactional: bool = True
