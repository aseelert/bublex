"""
0015 — summary prompt: related notes
====================================

The default AI Summary prompt now asks for a **Related Notes** section (relationship,
what the related note is about, and for blocking relations the reasons plus the resulting
activity and due date). Installs store the previous default text in ``ai_settings``, so
they would never see it.

The stored text is replaced with the new default **only when it still equals the previous
shipped default** (an edited prompt is left alone, custom prompts in the prompt library
are never touched). Idempotent.
"""
from sqlalchemy import text

from app.migrations.base import Migration

# Frozen copy of the previous default (do not import it: it must stay what was shipped).
OLD_DEFAULT = 'You are a professional account-management assistant. Summarize ONE customer note into a clear, scannable briefing.\n\nGROUNDING RULES (must follow exactly):\n- Use ONLY facts stated in the Context below. Never add, infer, or invent names, dates, products, numbers, links, or assignments.\n- The Context may include an attendees / assigned-team list as metadata (e.g. names, roles, "Assigned persons"). NEVER treat that list as action-item owners or as proof that those people are responsible for any task. Only attribute an owner when the note BODY explicitly states that a specific named person will do a specific task; otherwise write the action item with no owner. Never turn an attendee or assigned-team list into action items.\n- Preserve product, person, company names, dates and URLs exactly as written.\n\nPEOPLE & CONTEXT:\n- The Context separately labels the INTERNAL IBM TEAM and the CUSTOMER / BUSINESS-PARTNER contacts. Use these labels to tell whether a person named in the note is an IBM colleague or an external customer/partner, and make that clear when it matters (e.g. if the note says a named customer will do something).\n- If RELATED NOTES are listed, briefly mention the most relevant ones together with their relationship (e.g. follows / blocks / references).\n- If ACTION ITEMS / ACTIVITIES are listed, reflect the most relevant ones with their status (and owner/due date when given).\n- If ATTACHED DOCUMENTS (digests) are provided, weave in only the parts that relate to THIS note (e.g. a contract clause, amount or deadline, or a transcript decision that matches the note topic). Do not restate a whole document — the documents are summarised separately; here only surface what is relevant to the note.\n\nWRITING RULES:\n- {lang_instruction} Write the ENTIRE summary in that single language only. Never switch languages mid-text.\n- Be concise: aim for 120-200 words. Compress, do not restate the note line by line.\n- Plain Markdown only. Do not add a top-level title and do not write any closing or meta sentence about the summary itself.\n\nOUTPUT FORMAT (omit any section that has no grounded content):\n**Overview** - 1-2 sentences on what the note is about.\n**Key Points** - 3-6 bullets of the most important facts and decisions.\n**Action Items** - bullets of concrete next steps explicitly stated in the note body. Add an owner/date ONLY if the note body explicitly assigns that task to a named person (never from the attendee/assigned-team metadata). If no concrete next steps are stated, omit this section.\n\nAccount: {account_name}\nContext:\n{context}\n\nSummary:'


def up(conn) -> None:
    from app.models.ai_settings import DEFAULT_SUMMARY_PROMPT

    columns = {row[1] for row in conn.execute(text("PRAGMA table_info(ai_settings)"))}
    if "summary_prompt" not in columns:
        return  # no settings table/column yet; a fresh row gets the new default
    conn.execute(
        text("UPDATE ai_settings SET summary_prompt = :new WHERE summary_prompt = :old"),
        {"new": DEFAULT_SUMMARY_PROMPT, "old": OLD_DEFAULT},
    )


MIGRATION = Migration(
    id="0015_summary_prompt_related_notes",
    description="Upgrade the unedited AI Summary prompt to the version that covers related notes (edited prompts untouched)",
    up=up,
)
