"""
0024 — account export / import audit table
==========================================

Adds ``account_imports`` (issue #113): one row per imported account bundle (bundle id, target
account, mode, time, a small summary and the id of the audit note). Used to warn when the same
bundle is imported again and as the audit trail of handovers.

Purely additive: no existing table or row is touched and nothing needs backfilling. Idempotent: a
table that already exists is left alone (fresh installs get it from the model).
"""
from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.account_import import AccountImport

    AccountImport.__table__.create(bind=conn, checkfirst=True)


MIGRATION = Migration(
    id="0024_account_export_import",
    description="Add the account_imports table (audit trail of imported account bundles)",
    up=up,
)
