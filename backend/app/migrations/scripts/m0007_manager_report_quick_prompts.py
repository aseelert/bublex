"""
0007 — manager report quick prompts
===================================

The default Manager Report suggestion buttons were rewritten to use the
``{accounts}`` / ``{period}`` variables. Existing installations store the old
default text in ``ai_settings``, so they would never see the new questions.

This replaces the stored text with the new default **only when it still equals the
previous shipped default**. A customised list is left alone. Idempotent.
"""
from sqlalchemy import text

from app.migrations.base import Migration

# Frozen copy of the previous default (do not import it: it must stay what was shipped).
OLD_DEFAULT = (
    "What are the key highlights and achievements?\n"
    "What are the main challenges and risks I should be aware of?\n"
    "Which accounts need immediate attention or follow-up?\n"
    "Create a concise executive summary for my manager meeting"
)


def up(conn) -> None:
    from app.models.ai_settings import DEFAULT_MANAGER_REPORT_QUICK_PROMPTS

    columns = {row[1] for row in conn.execute(text("PRAGMA table_info(ai_settings)"))}
    if "manager_report_quick_prompts" not in columns:
        return  # no settings table/column yet; a fresh row gets the new default
    conn.execute(
        text("UPDATE ai_settings SET manager_report_quick_prompts = :new WHERE manager_report_quick_prompts = :old"),
        {"new": DEFAULT_MANAGER_REPORT_QUICK_PROMPTS, "old": OLD_DEFAULT},
    )


MIGRATION = Migration(
    id="0007_manager_report_quick_prompts",
    description="Upgrade unedited Manager Report quick questions to the new {accounts}/{period} defaults (customised lists untouched)",
    up=up,
)
