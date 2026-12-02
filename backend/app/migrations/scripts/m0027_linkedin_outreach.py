"""
0027 - LinkedIn Outreach: prompt / template / product settings
==============================================================

Adds the three ``ai_settings.linkedin_outreach_*`` columns (JSON lists) and fills existing rows with the shipped
defaults. The ``linkedin_contacts`` and ``linkedin_outreaches`` tables are new and are created from the models.
Idempotent: existing columns and values are left alone.
"""
from sqlalchemy import text

from app.migrations.base import Migration

_COLUMNS = ("linkedin_outreach_prompts", "linkedin_outreach_templates", "linkedin_outreach_products")


def up(conn) -> None:
    from app.models import ai_settings as m

    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(ai_settings)"))}
    if not existing:  # table missing: it is created from the model with these columns
        return
    defaults = {
        "linkedin_outreach_prompts": m.DEFAULT_LINKEDIN_OUTREACH_PROMPTS,
        "linkedin_outreach_templates": m.DEFAULT_LINKEDIN_OUTREACH_TEMPLATES,
        "linkedin_outreach_products": m.DEFAULT_LINKEDIN_OUTREACH_PRODUCTS,
    }
    for column in _COLUMNS:
        if column not in existing:
            conn.execute(text(f"ALTER TABLE ai_settings ADD COLUMN {column} TEXT"))
        conn.execute(
            text(f"UPDATE ai_settings SET {column} = :default WHERE {column} IS NULL"),
            {"default": defaults[column]},
        )


MIGRATION = Migration(
    id="0027_linkedin_outreach",
    description="Add ai_settings.linkedin_outreach_prompts/templates/products with the shipped defaults",
    up=up,
)
