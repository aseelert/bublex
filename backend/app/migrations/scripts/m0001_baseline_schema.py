"""
0001 — baseline schema
======================

Wraps the idempotent ``_ensure_*`` / ``_migrate_*`` upgrades that used to run
ad hoc on every start (add columns, create association tables, convert legacy
formats). Existing installations already contain this schema, so applying the
baseline only re-verifies it and records the starting point in the history.
Every future schema change gets its own numbered script instead of being added
here.
"""
from app.migrations.base import Migration


def up(_conn) -> None:
    from app.database import run_legacy_schema_upgrades

    run_legacy_schema_upgrades()


MIGRATION = Migration(
    id="0001_baseline_schema",
    description="Baseline: existing idempotent schema upgrades (columns, association tables, legacy conversions)",
    up=up,
    transactional=False,
)
