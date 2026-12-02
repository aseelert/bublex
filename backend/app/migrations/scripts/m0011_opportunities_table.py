"""
0011 — opportunities table
==========================

Opportunities & links were a JSON list on ``accounts.salesforce_opportunities`` addressed by
position (``account_id:index``): deleting or reordering shifted every later id (a stale client
could edit or delete the wrong deal) and the note references inside the JSON had no foreign key.

This migration creates real tables and copies every entry across:

* ``opportunities`` — one row per entry (title, link, archived, pipeline fields, ``sf_id`` parsed
  from the link, ``position`` = the old list index so the order is preserved);
* ``opportunity_notes`` — the entry's ``note_ids`` that are notes;
* ``opportunity_action_items`` — ids that are no note but an action item (the old array could mix
  both kinds). An id that is both a note and an action item is taken as the note (the UI only ever
  linked notes). Ids that match neither were stale references and are not copied.

The JSON column is left untouched and no longer written, so it stays readable as a rollback copy
for one release. Idempotent: an account that already has rows in ``opportunities`` is skipped, and
the tables are only created when missing.
"""
import json
import logging
import re
from datetime import date

from sqlalchemy import text

from app.migrations.base import Migration

logger = logging.getLogger(__name__)

_STAGES = ("engage", "qualify", "design", "propose", "negotiate", "closing", "closed")
_OUTCOMES = ("won", "lost")
_SF_ID_RE = re.compile(r"/Opportunity/(006[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?)", re.IGNORECASE)


def _entries(raw):
    """The valid entries of one account's JSON list, normalised like the old reader did."""
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return []
    entries = []
    for item in data if isinstance(data, list) else []:
        if not isinstance(item, dict):
            continue
        title, link = item.get("title"), item.get("link")
        if not (isinstance(title, str) and isinstance(link, str)):
            continue
        note_ids = item.get("note_ids")
        if isinstance(note_ids, list):
            note_ids = [n for n in note_ids if isinstance(n, int) and not isinstance(n, bool)]
        elif isinstance(item.get("note_id"), int):
            note_ids = [item["note_id"]]
        else:
            note_ids = []
        stage = item.get("stage")
        stage = stage.strip().lower() if isinstance(stage, str) and stage.strip().lower() in _STAGES else None
        outcome = item.get("outcome")
        outcome = outcome.strip().lower() if stage == "closed" and isinstance(outcome, str) and outcome.strip().lower() in _OUTCOMES else None
        amount = item.get("amount")
        amount = amount if isinstance(amount, (int, float)) and not isinstance(amount, bool) and amount >= 0 else None
        currency = item.get("currency")
        currency = currency.strip().upper()[:3] if isinstance(currency, str) and currency.strip() else None
        last_checked = None
        if isinstance(item.get("last_checked"), str):
            try:
                last_checked = date.fromisoformat(item["last_checked"].strip()[:10]).isoformat()
            except ValueError:
                pass
        match = _SF_ID_RE.search(link)
        entries.append({
            "title": title, "link": link, "archived": bool(item.get("archived", False)), "note_ids": note_ids,
            "stage": stage, "outcome": outcome, "amount": amount, "currency": currency,
            "last_checked": last_checked, "sf_id": match.group(1) if match else None,
        })
    return entries


def up(conn) -> None:
    from app.models.opportunity import Opportunity, OpportunityActionItem, OpportunityNote

    for model in (Opportunity, OpportunityNote, OpportunityActionItem):
        model.__table__.create(bind=conn, checkfirst=True)

    if "salesforce_opportunities" not in {row[1] for row in conn.execute(text("PRAGMA table_info(accounts)"))}:
        return  # nothing to copy (no legacy column)

    note_ids = {row[0] for row in conn.execute(text("SELECT id FROM notes"))}
    action_item_ids = {row[0] for row in conn.execute(text("SELECT id FROM action_items"))}
    done = {row[0] for row in conn.execute(text("SELECT DISTINCT account_id FROM opportunities"))}

    copied = stale = 0
    rows = conn.execute(text(
        "SELECT id, salesforce_opportunities FROM accounts"
        " WHERE salesforce_opportunities IS NOT NULL AND salesforce_opportunities != '' ORDER BY id"
    )).fetchall()
    for account_id, raw in rows:
        if account_id in done:
            continue
        for position, entry in enumerate(_entries(raw)):
            result = conn.execute(
                text(
                    "INSERT INTO opportunities (account_id, title, link, archived, stage, outcome, amount, currency,"
                    " last_checked, sf_id, position) VALUES (:account_id, :title, :link, :archived, :stage, :outcome,"
                    " :amount, :currency, :last_checked, :sf_id, :position)"
                ),
                {**{k: v for k, v in entry.items() if k != "note_ids"}, "account_id": account_id, "position": position},
            )
            opportunity_id = result.lastrowid
            for ref in dict.fromkeys(entry["note_ids"]):
                if ref in note_ids:
                    table, column = "opportunity_notes", "note_id"
                elif ref in action_item_ids:
                    table, column = "opportunity_action_items", "action_item_id"
                else:
                    stale += 1
                    continue
                conn.execute(
                    text(f"INSERT INTO {table} (opportunity_id, {column}) VALUES (:opportunity_id, :ref)"),
                    {"opportunity_id": opportunity_id, "ref": ref},
                )
            copied += 1
    logger.info("Opportunities copied to the table: %s (stale note references skipped: %s)", copied, stale)


MIGRATION = Migration(
    id="0011_opportunities_table",
    description="Move opportunities from the accounts JSON column into opportunities / opportunity_notes / opportunity_action_items (stable ids); the JSON column is kept as a rollback copy",
    up=up,
)
