"""MCP-style JSON-RPC tools for Bublex.

This endpoint intentionally keeps the transport small and dependency-free while
covering the MCP methods local clients need first: initialize, tools/list, and
tools/call. Tools expose local Bublex data, create/update operations, and the
explicit delete operations allowed for MCP clients.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, time, timedelta
from typing import Any, Callable, Dict, List, Optional, Set

from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload, object_session, selectinload

from app.services.ai_activity import AiStopped
from app.services.ai_status import AiDisabledError
from app.sponsor import NoteLimitReached
from app import branding
from app.services.account_look import normalize_hex, normalize_icon_name
from app.services import entity_history
from app.services import mcp_usage
from app.database import SessionLocal
from app.models.account import Account as AccountModel
from app.schemas.action_item import check_due_times
from app.models.action_item import (
    ActionItem as ActionItemModel,
    ActionItemNote,
    ActionItemPerson,
    ActionItemStatus,
)
from app.models.customer import Customer as CustomerModel
from app.models.note_image import NoteImage as NoteImageModel
from app.api.note_versions import add_note_version, cleanup_old_versions
from app.models.note_version import NoteVersion
from app.models.note_link import NoteLink as NoteLinkModel
from app.models.note import Note as NoteModel, NoteAssignment, NoteTag
from app.models.person import Person as PersonModel
from app.services.action_item_archive import set_archived
from app.services.action_item_status import linked_note_ids, set_status
from app.services.archive_filter import apply_archive_flags, exclude_archived_accounts, exclude_personal_accounts
from app.services.person_filter import parse_person_ids
from app.services import content_guidelines
from app.services.note_redaction import redact_note_fields
from app.services.optimistic_lock import EditConflict, check_expected
from app.api import mcp_common
from app.api.mcp_common import InvalidParams
from app.api.mcp_manage import MANAGE_HANDLERS, MANAGE_TOOLS, _duplicates
from app.services import webhooks
from app.api.mcp_personal_sources import PERSONAL_SOURCES_HANDLERS, PERSONAL_SOURCES_TOOLS
from app.api.mcp_linkedin import LINKEDIN_HANDLERS, LINKEDIN_TOOLS
from app.api.mcp_share import SHARE_HANDLERS, SHARE_TOOLS
from app.api.mcp_webhooks import WEBHOOK_HANDLERS, WEBHOOK_TOOLS
from app.api.mcp_goals import GOAL_HANDLERS, GOAL_TOOLS
from app.api.opportunities import purge_account_refs, purge_action_item_refs, purge_note_refs
from app.api.mcp_overview import (
    OVERVIEW_HANDLERS,
    OVERVIEW_TOOLS,
    activity_row,
    name_score,
    note_row,
    person_ref,
    ref,
)

router = APIRouter()
# Mounted under the regular API prefix so the Settings page can show live status.
status_router = APIRouter()
logger = logging.getLogger(__name__)

JSONRPC_VERSION = "2.0"
SERVER_NAME = "bublex"
SERVER_VERSION = "0.1.0"
SUPPORTED_PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
MAX_LIMIT = 100


_PERSON_IDS = {
    "type": "array",
    "items": {"type": "integer", "minimum": 1},
    "description": "Several people at once: matches any of them (union with the single person argument).",
}


def _schema(properties: Dict[str, Any], required: Optional[List[str]] = None) -> Dict[str, Any]:
    return {
        "type": "object",
        "properties": properties,
        "required": required or [],
        "additionalProperties": False,
    }


TOOLS: List[Dict[str, Any]] = [
    {
        "name": "bublex_list_accounts",
        "description": (
            "List Bublex accounts with optional name, region or team filtering. person_id / person_ids keep only accounts "
            "that any of those people are assigned to. Every account carries health {score 0-100 or null, level good|watch|risk|no_data|snoozed, auto_level, manual{cadence_days, snooze_until, override_level, override_until, note}, "
            "reasons[]}: newest note vs stale_account_days, overdue activities, stale open opportunities, next steps, customer contacts."
        ),
        "inputSchema": _schema(
            {
                "query": {"type": "string"},
                "regional_zuordnung": {"type": "string"},
                "person_id": {"type": "integer", "minimum": 1},
                "person_ids": _PERSON_IDS,
                "include_archived": {"type": "boolean", "default": False, "description": "Archived accounts are hidden unless true."},
                "archived_only": {"type": "boolean", "default": False, "description": "Only archived accounts."},
                "include_private": {"type": "boolean", "default": False, "description": "Also personal (private) accounts; they are left out by default."},
                "skip": {"type": "integer", "minimum": 0, "default": 0},
                "limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIMIT, "default": 50},
            }
        ),
    },
    {
        "name": "bublex_get_account",
        "description": "Get one account with assigned people, customer contacts, note counts, and activity counts.",
        "inputSchema": _schema({"account_id": {"type": "integer", "minimum": 1}}, ["account_id"]),
    },
    {
        "name": "bublex_get_meeting_brief",
        "description": (
            "Meeting brief for one account (read-only; the same page as the Brief button on the account page): facts (last 3 "
            "non-sensitive notes with a short excerpt, open activities split into we_owe / they_owe, open and stale opportunities "
            "with the stale_opportunity_days threshold, account team with roles, customer contacts with titles, plays) plus a "
            "model-written text {situation, questions[3], risks[3]} in the language of most notes. Sensitive and archived notes "
            "are never used. If the model fails, facts are still returned with text null and an error. The brief is cached for 30 "
            "minutes per account; pass refresh true to write it again. Slow with the local model: it calls the model."
        ),
        "inputSchema": _schema({"account_id": {"type": "integer", "minimum": 1}, "refresh": {"type": "boolean", "default": False}}, ["account_id"]),
    },
    {
        "name": "bublex_list_notes",
        "description": (
            "List notes, newest first, filtered by account, assigned person (person_id, or person_ids for several: any of them), linked customer contact, tag, "
            "text or update date. Rows are compact (no full content); use bublex_get_note for the full text. "
            "The result carries total (all matching notes) and has_more: when true, use next_skip if present, or skip plus the number of returned notes."
        ),
        "inputSchema": _schema(
            {
                "account_id": {"type": "integer", "minimum": 1},
                "person_id": {"type": "integer", "minimum": 1},
                "person_ids": _PERSON_IDS,
                "customer_id": {"type": "integer", "minimum": 1},
                "updated_since": {"type": "string", "format": "date"},
                "compact": {"type": "boolean", "default": True},
                "query": {"type": "string"},
                "tags": {"type": "array", "items": {"type": "string"}},
                "include_archived": {"type": "boolean", "default": False, "description": "Also archived notes, and (without account_id) notes of archived accounts."},
                "pinned": {"type": "boolean"},
                "include_private": {"type": "boolean", "default": False, "description": "Without account_id: also notes of personal (private) accounts; left out by default."},
                "skip": {"type": "integer", "minimum": 0, "default": 0},
                "limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIMIT, "default": 50},
            }
        ),
    },
    {
        "name": "bublex_get_note",
        "description": "Get one note with content, tags, account, people, and customer contacts. For long notes, pass next_content_offset back as content_offset to read the next section.",
        "inputSchema": _schema({
            "note_id": {"type": "integer", "minimum": 1},
            "content_offset": {"type": "integer", "minimum": 0, "description": "Starting character in the note content."},
            "content_limit": {"type": "integer", "minimum": 1, "maximum": 6000, "description": "Maximum content characters in one section."},
        }, ["note_id"]),
    },
    {
        "name": "bublex_search_notes",
        "description": (
            "Search notes like the Search page: hybrid (keywords + meaning, default), fulltext (words in title, "
            "content or tags) or semantic (meaning only). Each row says why it matched (match: keyword, meaning, "
            "both), the similarity score, the matched words and a snippet around the hit; sensitive notes match "
            "but never show content. When no note contains the words and nothing is clearly similar by meaning, the result "
            "is empty with closest_available: true; repeat with relaxed: true to list the closest notes anyway. "
            "While search by meaning is off the search finds words only and the result says why in words_only: 'ai_off' "
            "(AI is switched off), 'vector_store_off' (search by meaning switched off) or 'vector_store_unavailable' "
            "(the vector store could not be opened at start). "
            "Filters: account, tags (all must match), note types, recently updated."
        ),
        "inputSchema": _schema(
            {
                "query": {"type": "string", "maxLength": 200},
                "relaxed": {"type": "boolean", "default": False, "description": "Show the closest notes by meaning even when nothing clearly matches."},
                "account_id": {"type": "integer", "minimum": 1},
                "tags": {"type": "array", "items": {"type": "string"}},
                "meeting_types": {"type": "array", "items": {"type": "string", "enum": ["internal", "customer", "onsite", "email", "partner", "generic"]}},
                "updated_within_days": {"type": "integer", "minimum": 1, "maximum": 3650},
                "search_type": {"type": "string", "enum": ["hybrid", "fulltext", "semantic"], "default": "hybrid"},
                "sort": {"type": "string", "enum": ["relevance", "newest"], "default": "relevance"},
                "include_archived": {"type": "boolean", "default": False},
                "include_private": {"type": "boolean", "default": False, "description": "Without account_id: also notes of personal (private) accounts; left out by default."},
                "limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIMIT, "default": 20},
            },
            ["query"],
        ),
    },
    {
        "name": "bublex_list_action_items",
        "description": (
            "List activities (action items) filtered by account, note, assignee (assigned_person_id, or person_ids for several people: any of them), customer contact, status, text, "
            "overdue or due date. Archived activities are hidden unless include_archived/archived is set. "
            "Sort by position (default), due_date (soonest first) or updated (newest first)."
        ),
        "inputSchema": _schema(
            {
                "account_id": {"type": "integer", "minimum": 1},
                "note_id": {"type": "integer", "minimum": 1},
                "assigned_person_id": {"type": "integer", "minimum": 1},
                "person_ids": _PERSON_IDS,
                "customer_id": {"type": "integer", "minimum": 1},
                "status": {"type": "string", "enum": [status.value for status in ActionItemStatus]},
                "query": {"type": "string"},
                "overdue": {"type": "boolean"},
                "due_before": {"type": "string", "format": "date"},
                "include_archived": {"type": "boolean", "default": False, "description": "Archived activities are hidden unless true; also shows activities of archived accounts when no account_id is given."},
                "archived": {"type": "boolean", "description": "true = only archived activities, false = only active (overrides include_archived)."},
                "include_private": {"type": "boolean", "default": False, "description": "Without account_id or note_id: also activities of personal (private) accounts; left out by default."},
                "sort": {"type": "string", "enum": ["position", "due_date", "updated"], "default": "position"},
                "compact": {"type": "boolean", "default": True},
                "limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIMIT, "default": 50},
            }
        ),
    },
    {
        "name": "bublex_list_people",
        "description": (
            "List internal team people (id, name, role, account_count), optionally filtered by name, role or account. "
            "To learn what a person works on, use bublex_get_person_overview instead."
        ),
        "inputSchema": _schema(
            {
                "query": {"type": "string"},
                "role_type": {"type": "string"},
                "account_id": {"type": "integer", "minimum": 1},
                "include_accounts": {"type": "boolean", "default": False},
                "include_archived": {"type": "boolean", "default": False, "description": "Archived people are hidden unless true."},
                "archived_only": {"type": "boolean", "default": False, "description": "Only archived people."},
                "limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIMIT, "default": 100},
            }
        ),
    },
    {
        "name": "bublex_list_customers",
        "description": "List external customer contacts, optionally filtered by name or account. Archived contacts are hidden unless include_archived is true.",
        "inputSchema": _schema(
            {
                "query": {"type": "string"},
                "account_id": {"type": "integer", "minimum": 1},
                "include_archived": {"type": "boolean", "default": False},
                "archived_only": {"type": "boolean", "default": False},
                "limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIMIT, "default": 100},
            }
        ),
    },
    {
        "name": "bublex_get_manager_report_data",
        "description": "Get raw manager-report data for a date range without invoking AI generation.",
        "inputSchema": _schema(
            {
                "start_date": {"type": "string", "format": "date"},
                "end_date": {"type": "string", "format": "date"},
                "account_ids": {"type": "array", "items": {"type": "integer"}},
                "include_opportunities": {"type": "boolean", "default": True},
                "include_action_items": {"type": "boolean", "default": True},
                "action_item_statuses": {
                    "type": "array",
                    "items": {"type": "string", "enum": [status.value for status in ActionItemStatus]},
                },
                "include_archived": {"type": "boolean", "default": False},
                "include_private": {"type": "boolean", "default": False, "description": "Without account_ids: also personal accounts. A personal account named in account_ids is always reported."},
            },
            ["start_date", "end_date"],
        ),
    },
    {
        "name": "bublex_create_account",
        "description": (
            "Create a non-destructive account. If an account with the same name exists, returns it with created: false "
            "(pass allow_duplicate to override). Edit accounts later with bublex_update_account."
        ),
        "inputSchema": _schema(
            {
                "name": {"type": "string", "minLength": 1},
                "allow_duplicate": {"type": "boolean", "default": False},
                "regional_zuordnung": {"type": "string"},
                "location_city": {"type": "string"},
                "location_address": {"type": "string"},
                "assigned_person_ids": {"type": "array", "items": {"type": "integer"}},
                "assigned_customer_ids": {"type": "array", "items": {"type": "integer"}},
                "is_personal": {"type": "boolean", "default": False, "description": "A personal (private) account is left out of cross-account views unless include_private is set."},
                "icon_name": {"type": "string", "description": "Lucide icon, e.g. Factory, ShoppingCart"},
                "color": {"type": "string", "description": "Hex, e.g. #00634B"},
                "icon_color": {"type": "string", "description": "Hex"},
            },
            ["name"],
        ),
    },
    {
        "name": "bublex_create_note",
        "description": "Create a note for an existing account. Embedding refresh is best-effort. " + content_guidelines.HINT_NOTE,
        "inputSchema": _schema(
            {
                "account_id": {"type": "integer", "minimum": 1},
                "title": {"type": "string", "minLength": 1},
                "content": {"type": "string"},
                "due_date": {"type": "string", "format": "date"},
                "meeting_type": {"type": "string", "enum": ["internal", "customer", "onsite", "partner", "generic"]},
                "is_sensitive": {"type": "boolean"},
                "location_city": {"type": "string"},
                "location_address": {"type": "string"},
                "parent_note_id": {"type": "integer", "minimum": 1},
                "assigned_person_ids": {"type": "array", "items": {"type": "integer"}},
                "customer_ids": {"type": "array", "items": {"type": "integer"}},
                "tags": {"type": "array", "items": {"type": "string"}},
            },
            ["account_id", "title"],
        ),
    },
    {
        "name": "bublex_update_note",
        "description": (
            "Update an existing note: text, metadata, assignments, tags, or move it to another account (account_id). "
            "For news on a note (a call, an answer, a status) use add_update: it is put on TOP as '## Update DD.MM.YYYY', newest first. "
            "A title/content change keeps the previous text as a version. Shortening a note saves its immediate prior text even within the usual 10-minute limit. "
            "Embedding refresh is best-effort. " + content_guidelines.HINT_NOTE
        ),
        "inputSchema": _schema(
            {
                "note_id": {"type": "integer", "minimum": 1},
                "account_id": {"type": "integer", "minimum": 1, "description": "Move the note to this account."},
                "location_city": {"type": ["string", "null"]},
                "location_address": {"type": ["string", "null"]},
                "parent_note_id": {"type": ["integer", "null"], "description": "Parent note id; null clears it."},
                "position": {"type": "integer", "minimum": 0},
                "title": {"type": "string", "minLength": 1},
                "content": {"type": "string"},
                "add_update": {
                    "type": "string",
                    "description": "A new event for this note (call, customer answer, status): just the new text. Bublex puts it on TOP of the note as '## Update DD.MM.YYYY' (newest first), keeping everything else. Prefer this over resending content.",
                },
                "update_source": {"type": "string", "description": "Where the update comes from, e.g. 'Call with Sam Rivera' (shown under the heading)."},
                "update_date": {"type": "string", "format": "date", "description": "Date of the update (default today)."},
                "due_date": {"type": "string", "format": "date"},
                "meeting_type": {"type": "string", "enum": ["internal", "customer", "onsite", "partner", "generic"]},
                "is_archived": {"type": "boolean"},
                "is_pinned": {"type": "boolean"},
                "is_sensitive": {"type": "boolean"},
                "assigned_person_ids": {"type": "array", "items": {"type": "integer"}},
                "customer_ids": {"type": "array", "items": {"type": "integer"}},
                "tags": {"type": "array", "items": {"type": "string"}},
                "expected_updated_at": {"type": "string", "description": "Optimistic locking (optional): the updated_at you read. If the record changed since, nothing is written and the result is an error (isError) with the current updated_at; read it again and retry. Leave out to overwrite."},
            },
            ["note_id"],
        ),
    },
    {
        "name": "bublex_create_action_item",
        "description": "Create a non-destructive action item for an existing account. " + content_guidelines.HINT_ACTIVITY,
        "inputSchema": _schema(
            {
                "account_id": {"type": "integer", "minimum": 1},
                "title": {"type": "string", "minLength": 1},
                "description": {"type": "string"},
                "status": {"type": "string", "enum": [status.value for status in ActionItemStatus]},
                "due_date": {"type": "string", "format": "date"},
                "due_time": {"type": ["string", "null"], "description": "Start time on due_date, HH:MM (local). null = whole day."},
                "due_end_time": {"type": ["string", "null"], "description": "End time, HH:MM, after due_time. Without it a timed activity lasts 30 minutes in the calendar export."},
                "include_in_calendar": {"type": "boolean", "description": "Show in my calendar (default true). false keeps the activity out of the calendar feed and its .ics; the due date still works."},
                "note_ids": {"type": "array", "items": {"type": "integer"}},
                "assigned_person_ids": {"type": "array", "items": {"type": "integer"}},
                "customer_ids": {"type": "array", "items": {"type": "integer"}},
            },
            ["account_id", "title"],
        ),
    },
    {
        "name": "bublex_update_action_item",
        "description": "Update an existing action item, including moving it to another account (account_id) or archiving/unarchiving it (is_archived). Unarchiving an auto-archived activity keeps it from being auto-archived again. " + content_guidelines.HINT_ACTIVITY,
        "inputSchema": _schema(
            {
                "action_item_id": {"type": "integer", "minimum": 1},
                "account_id": {"type": "integer", "minimum": 1, "description": "Move the activity to this account."},
                "position": {"type": "integer", "minimum": 0},
                "title": {"type": "string", "minLength": 1},
                "description": {"type": "string"},
                "status": {"type": "string", "enum": [status.value for status in ActionItemStatus]},
                "due_date": {"type": "string", "format": "date"},
                "due_time": {"type": ["string", "null"], "description": "Start time on due_date, HH:MM (local). null = whole day."},
                "due_end_time": {"type": ["string", "null"], "description": "End time, HH:MM, after due_time. Without it a timed activity lasts 30 minutes in the calendar export."},
                "include_in_calendar": {"type": "boolean", "description": "Show in my calendar (default true). false keeps the activity out of the calendar feed and its .ics; the due date still works."},
                "is_archived": {"type": "boolean", "description": "Archive/unarchive, independent of status."},
                "note_ids": {"type": "array", "items": {"type": "integer"}},
                "assigned_person_ids": {"type": "array", "items": {"type": "integer"}},
                "customer_ids": {"type": "array", "items": {"type": "integer"}},
                "expected_updated_at": {"type": "string", "description": "Optimistic locking (optional): the updated_at you read. If the record changed since, nothing is written and the result is an error (isError) with the current updated_at; read it again and retry. Leave out to overwrite."},
            },
            ["action_item_id"],
        ),
    },
    {
        "name": "bublex_get_formatting_guide",
        "description": (
            "Read-only: the formatting guide for notes and activities (headings, lists, tables, dates, times, names, title rules). "
            "Read it once before writing note content or activity descriptions; create/update tools apply the safe parts automatically "
            "and list what they changed or only advise on in formatting_notes."
        ),
        "inputSchema": _schema({"kind": {"type": "string", "enum": ["note", "activity", "writing", "all"], "description": "Which guide (default all): note, activity, or writing (tables, summaries, updates, action items)."}}),
    },
    {
        "name": "bublex_delete_note",
        "description": "Delete a note and clean up its images, note links, opportunity references, and embeddings.",
        "inputSchema": _schema({"note_id": {"type": "integer", "minimum": 1}}, ["note_id"]),
    },
    {
        "name": "bublex_delete_action_item",
        "description": "Delete an action item and remove its opportunity references.",
        "inputSchema": _schema({"action_item_id": {"type": "integer", "minimum": 1}}, ["action_item_id"]),
    },
    {
        "name": "bublex_delete_account",
        "description": "Delete an account. Related account notes and action items are removed by the database cascade.",
        "inputSchema": _schema({"account_id": {"type": "integer", "minimum": 1}}, ["account_id"]),
    },
    {
        "name": "bublex_delete_person",
        "description": "Delete an internal person and their assignment links.",
        "inputSchema": _schema({"person_id": {"type": "integer", "minimum": 1}}, ["person_id"]),
    },
    {
        "name": "bublex_delete_customer",
        "description": "Delete an external customer contact and their assignment links.",
        "inputSchema": _schema({"customer_id": {"type": "integer", "minimum": 1}}, ["customer_id"]),
    },
    {
        "name": "bublex_list_tags",
        "description": "List the tags used on notes, most used first, with how many notes use each. These are the tags the note editor offers (the top ones first, the rest under More tags). Personal accounts are left out unless include_private or their account_id is given.",
        "inputSchema": _schema({
            "account_id": {"type": "integer", "minimum": 1, "description": "Only tags of this account's notes."},
            "include_private": {"type": "boolean", "default": False, "description": "Without account_id: also tags of notes in personal accounts."},
            "limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIMIT, "default": 50},
        }),
    },
    {
        "name": "bublex_delete_tag",
        "description": "Delete a tag name globally from all notes.",
        "inputSchema": _schema({"tag_name": {"type": "string", "minLength": 1}}, ["tag_name"]),
    },
]


def _limit(value: Any, default: int = 50) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = default
    return max(1, min(parsed, MAX_LIMIT))


def _skip(value: Any) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = 0
    return max(0, parsed)


def _parse_time(value) -> Optional[time]:
    if value in (None, ""):
        return None
    if isinstance(value, time):
        return value
    try:
        return time.fromisoformat(str(value))
    except ValueError as exc:
        raise ValueError(f"Expected time in HH:MM format, got {value!r}") from exc


def _parse_date(value: Optional[str]) -> Optional[date]:
    if value in (None, ""):
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise ValueError(f"Expected date in YYYY-MM-DD format, got {value!r}") from exc


def _iso(value: Any) -> Any:
    if isinstance(value, (datetime, date, time)):
        return value.isoformat(timespec="minutes") if isinstance(value, time) else value.isoformat()
    if isinstance(value, ActionItemStatus):
        return value.value
    return value


def _content(data: Any) -> Dict[str, Any]:
    safe_data = _json_safe(data)
    return {"content": [{"type": "text", "text": _to_json_text(safe_data)}], "structuredContent": safe_data}


def _to_json_text(data: Any) -> str:
    import json

    # Compact: the text block is what most clients feed to the model, so skip pretty-printing.
    return json.dumps(data, ensure_ascii=False, default=str, separators=(",", ":"))


def _json_safe(value: Any) -> Any:
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if isinstance(value, (datetime, date, ActionItemStatus)):
        return _iso(value)
    if isinstance(value, NoteTag):
        return value.tag_name
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(item) for item in value]
    return str(value)


def _person(person: PersonModel) -> Dict[str, Any]:
    return {
        "id": person.id,
        "name": person.name,
        "role_type": person.role_type,
        "role_id": person.role_id,
        "role": {"id": person.role.id, "name": person.role.name} if person.role else None,
        "show_in_main_filter": person.show_in_main_filter,
        "title": person.title,
        "email": person.email,
        "phone": person.phone,
        "address": person.address,
        "archived_at": _iso(person.archived_at),
    }


def _customer(customer: CustomerModel) -> Dict[str, Any]:
    return {
        "id": customer.id,
        "name": customer.name,
        "title": customer.title,
        "email": customer.email,
        "phone": customer.phone,
        "address": customer.address,
        "archived_at": _iso(customer.archived_at),
    }


def _account_counts(db: Session, account_ids: List[int]) -> Dict[int, Dict[str, int]]:
    """Note and open-activity counts per account, computed with COUNT queries (no rows loaded)."""
    counts = {account_id: {"notes": 0, "action_items": 0, "open_action_items": 0} for account_id in account_ids}
    if not account_ids:
        return counts
    for account_id, total in (
        db.query(NoteModel.account_id, func.count(NoteModel.id))
        .filter(NoteModel.account_id.in_(account_ids))
        .group_by(NoteModel.account_id)
    ):
        counts[account_id]["notes"] = total
    for account_id, total in (
        db.query(ActionItemModel.account_id, func.count(ActionItemModel.id))
        .filter(ActionItemModel.account_id.in_(account_ids), ActionItemModel.is_archived.is_(False))
        .group_by(ActionItemModel.account_id)
    ):
        counts[account_id]["action_items"] = total
    from app.services.counts import open_per_account  # the one definition of "open" (services/counts.py)

    for account_id, total in open_per_account(db, account_ids).items():
        counts[account_id]["open_action_items"] = total
    return counts


def _account(account: AccountModel, counts: Optional[Dict[str, int]] = None, health: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if counts is None:
        counts = _account_counts(object_session(account), [account.id])[account.id]
    if health is None:
        from app.services.account_health import health_for_accounts

        health = health_for_accounts(object_session(account), [account.id])[account.id]
    return {
        "health": health,
        "id": account.id,
        "name": account.name,
        "regional_zuordnung": account.regional_zuordnung,
        "location_city": account.location_city,
        "location_address": account.location_address,
        "icon_name": account.icon_name,
        "color": account.color,
        "icon_color": account.icon_color,
        "salesforce_opportunities": account.salesforce_opportunities or [],
        "assigned_persons": [_person(person) for person in account.assigned_persons],
        "assigned_customers": [_customer(customer) for customer in account.assigned_customers],
        "notes_count": counts["notes"],
        "action_items_count": counts["action_items"],
        "open_action_items_count": counts["open_action_items"],
        "created_at": _iso(account.created_at),
        "updated_at": _iso(account.updated_at),
        "archived_at": _iso(account.archived_at),
        "is_personal": bool(account.is_personal),
    }


def _note(note: NoteModel, include_content: bool = True) -> Dict[str, Any]:
    result = {
        "id": note.id,
        "account_id": note.account_id,
        "account_name": note.account.name if note.account else None,
        "title": note.title,
        "due_date": _iso(note.due_date),
        "meeting_type": note.meeting_type,
        "is_archived": note.is_archived,
        "is_sensitive": note.is_sensitive,
        "is_pinned": note.is_pinned,
        "location_city": note.location_city,
        "location_address": note.location_address,
        "parent_note_id": note.parent_note_id,
        "assigned_persons": [_person(assignment.person) for assignment in note.assignments if assignment.person],
        "assigned_customers": [_customer(customer) for customer in note.assigned_customers],
        "tags": [tag.tag_name for tag in note.tags],
        "created_at": _iso(note.created_at),
        "updated_at": _iso(note.updated_at),
    }
    if include_content:
        result["content"] = note.content
    else:
        result["content_preview"] = (note.content or "")[:500]
    return redact_note_fields(result, note)


def _action_item(item: ActionItemModel) -> Dict[str, Any]:
    return {
        "id": item.id,
        "account_id": item.account_id,
        "account_name": item.account.name if item.account else None,
        "title": item.title,
        "description": item.description,
        "status": _iso(item.status),
        "due_date": _iso(item.due_date),
        "due_time": _iso(item.due_time),
        "due_end_time": _iso(item.due_end_time),
        "include_in_calendar": item.include_in_calendar is not False,
        "position": item.position,
        "is_archived": bool(item.is_archived),
        "archived_at": _iso(item.archived_at),
        "archived_by": item.archived_by,
        "completed_at": _iso(item.completed_at),
        "auto_archive_exempt": bool(item.auto_archive_exempt),
        "note_ids": [assignment.note_id for assignment in item.note_assignments],
        "assigned_persons": [_person(assignment.person) for assignment in item.person_assignments if assignment.person],
        "assigned_customers": [_customer(customer) for customer in item.assigned_customers],
        "created_at": _iso(item.created_at),
        "updated_at": _iso(item.updated_at),
    }


def _people(db: Session, ids: Optional[List[int]]) -> List[PersonModel]:
    unique_ids = list(dict.fromkeys(ids or []))
    if not unique_ids:
        return []
    people = db.query(PersonModel).filter(PersonModel.id.in_(unique_ids)).all()
    missing = [person_id for person_id in unique_ids if person_id not in {person.id for person in people}]
    if missing:
        raise ValueError(f"Unknown person ids: {missing}")
    return people


def _customers(db: Session, ids: Optional[List[int]]) -> List[CustomerModel]:
    unique_ids = list(dict.fromkeys(ids or []))
    if not unique_ids:
        return []
    customers = db.query(CustomerModel).filter(CustomerModel.id.in_(unique_ids)).all()
    missing = [customer_id for customer_id in unique_ids if customer_id not in {customer.id for customer in customers}]
    if missing:
        raise ValueError(f"Unknown customer ids: {missing}")
    return customers


def _notes_for_account(db: Session, account_id: int, ids: Optional[List[int]], linked: Set[int]) -> List[NoteModel]:
    """The notes of these ids. One of another account is refused, unless it is in ``linked`` (moved away later)."""
    unique_ids = list(dict.fromkeys(ids or []))
    if not unique_ids:
        return []
    notes = db.query(NoteModel).filter(NoteModel.id.in_(unique_ids)).all()
    missing = [note_id for note_id in unique_ids if note_id not in {note.id for note in notes}]
    wrong_account = [note.id for note in notes if note.account_id != account_id and note.id not in linked]
    if missing:
        raise ValueError(f"Unknown note ids: {missing}")
    if wrong_account:
        raise ValueError(f"Notes do not belong to account {account_id}: {wrong_account}")
    return notes


def _refresh_embedding(note: NoteModel, account: AccountModel) -> bool:
    """Queue the note for background indexing; True = queued (not yet indexed)."""
    from app.services.embedding_queue import schedule_note_embedding

    return schedule_note_embedding(note.id)


def _note_load_options() -> tuple:
    return (
        joinedload(NoteModel.account),
        selectinload(NoteModel.assignments).joinedload(NoteAssignment.person).joinedload(PersonModel.role),
        selectinload(NoteModel.assigned_customers),
        selectinload(NoteModel.tags),
    )


def _note_query(db: Session) -> Any:
    return db.query(NoteModel).options(*_note_load_options())


def _action_query(db: Session) -> Any:
    return db.query(ActionItemModel).options(
        joinedload(ActionItemModel.account),
        selectinload(ActionItemModel.note_assignments),
        selectinload(ActionItemModel.person_assignments).joinedload(ActionItemPerson.person).joinedload(PersonModel.role),
        selectinload(ActionItemModel.assigned_customers),
    )


def _accounts_query(db: Session) -> Any:
    return db.query(AccountModel).options(
        selectinload(AccountModel.assigned_persons).joinedload(PersonModel.role),
        selectinload(AccountModel.assigned_customers),
    )


def _account_compact(row: Dict[str, Any]) -> Dict[str, Any]:
    """Account row without e-mail / phone of the people: team and contacts as [{id, name}]."""
    short = lambda r: {"id": r["id"], "name": r["name"]}  # noqa: E731
    return {**row, "assigned_persons": [short(p) for p in row["assigned_persons"]], "assigned_customers": [short(c) for c in row["assigned_customers"]]}


def _account_compact(row: Dict[str, Any]) -> Dict[str, Any]:
    """Account row without e-mail / phone of the people: team and contacts as [{id, name}]."""
    short = lambda r: {"id": r["id"], "name": r["name"]}  # noqa: E731
    return {**row, "assigned_persons": [short(p) for p in row["assigned_persons"]], "assigned_customers": [short(c) for c in row["assigned_customers"]]}


def _list_accounts(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = apply_archive_flags(_accounts_query(db), AccountModel, bool(args.get("include_archived")), bool(args.get("archived_only")))
    if args.get("query"):
        query = query.filter(AccountModel.name.ilike(f"%{args['query']}%"))
    if args.get("regional_zuordnung"):
        query = query.filter(AccountModel.regional_zuordnung == args["regional_zuordnung"])
    if not args.get("include_private"):  # personal accounts are listed only on request
        query = query.filter(AccountModel.is_personal.is_(False))
    people = parse_person_ids(args.get("person_id"), args.get("person_ids"))
    if people:
        query = query.filter(AccountModel.assigned_persons.any(PersonModel.id.in_(people)))
    total = query.with_entities(func.count(func.distinct(AccountModel.id))).scalar() or 0
    skip = _skip(args.get("skip"))
    rows = query.order_by(AccountModel.name).offset(skip).limit(_limit(args.get("limit"))).all()
    counts = _account_counts(db, [row.id for row in rows])
    from app.services.account_health import health_for_accounts

    health = health_for_accounts(db, [row.id for row in rows])
    full = bool(args.get("detail"))
    items = [_account(row, counts[row.id], health[row.id]) for row in rows]
    return {"accounts": items if full else [_account_compact(item) for item in items], "total": total, "skip": skip}


def _get_account(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    account = _accounts_query(db).filter(AccountModel.id == args["account_id"]).first()
    if not account:
        raise ValueError("Account not found")
    return {"account": _account(account)}


def _get_meeting_brief(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.account_brief import build_brief

    account = db.query(AccountModel).filter(AccountModel.id == args["account_id"]).first()
    if not account:
        raise ValueError("Account not found")
    return build_brief(db, account, refresh=bool(args.get("refresh")))


def _list_notes(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = db.query(NoteModel)
    if args.get("account_id"):
        query = query.filter(NoteModel.account_id == args["account_id"])
    else:  # cross-account: notes of archived accounts are hidden unless include_archived
        query = exclude_archived_accounts(query, NoteModel.account_id, bool(args.get("include_archived")))
        query = exclude_personal_accounts(query, NoteModel.account_id, bool(args.get("include_private")))
    people = parse_person_ids(args.get("person_id"), args.get("person_ids"))
    if people:
        query = query.filter(NoteModel.assignments.any(NoteAssignment.person_id.in_(people)))
    if args.get("customer_id"):
        query = query.filter(NoteModel.assigned_customers.any(CustomerModel.id == args["customer_id"]))
    if args.get("updated_since"):
        since = _parse_date(args["updated_since"])
        query = query.filter(NoteModel.updated_at >= datetime.combine(since, datetime.min.time()))
    if not args.get("include_archived"):
        query = query.filter(NoteModel.is_archived.is_(False))
    if args.get("pinned") is not None:
        query = query.filter(NoteModel.is_pinned.is_(bool(args["pinned"])))
    if args.get("query"):
        term = f"%{args['query']}%"
        query = query.filter(or_(NoteModel.title.ilike(term), NoteModel.content.ilike(term)))
    tag_list = [tag.strip() for tag in args.get("tags", []) if isinstance(tag, str) and tag.strip()]
    if tag_list:
        tagged_ids = (
            db.query(NoteTag.note_id)
            .filter(NoteTag.tag_name.in_(tag_list))
            .group_by(NoteTag.note_id)
            .having(func.count(NoteTag.tag_name) == len(tag_list))
            .subquery()
        )
        query = query.filter(NoteModel.id.in_(tagged_ids))
    total = query.with_entities(func.count(func.distinct(NoteModel.id))).scalar() or 0
    skip = _skip(args.get("skip"))
    rows = (
        query.options(*_note_load_options())
        .order_by(NoteModel.updated_at.desc(), NoteModel.id.desc())
        .offset(skip)
        .limit(_limit(args.get("limit")))
        .all()
    )
    # total = all notes matching the filters; has_more tells the caller to ask again with a larger skip.
    paging = {"total": total, "skip": skip, "has_more": skip + len(rows) < total}
    if args.get("compact", True) and not args.get("detail"):
        return {"notes": [note_row(row) for row in rows], **paging}
    return {"notes": [_note(row, include_content=False) for row in rows], **paging}


def _get_note(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    note = _note_query(db).filter(NoteModel.id == args["note_id"]).first()
    if not note:
        raise ValueError("Note not found")
    row = _note(note)
    if row["content"] is not None and ("content_limit" in args or "content_offset" in args):
        content = row["content"]
        offset = _skip(args.get("content_offset"))
        limit = min(6000, max(1, int(args.get("content_limit") or 6000)))
        end = offset + limit
        row["content"] = content[offset:end]
        row["content_offset"] = offset
        row["next_content_offset"] = end if end < len(content) else None
    return {"note": row}


def _search_notes(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Same search as GET /api/search (app/api/search.py run_search), as compact note rows."""
    from app.api.search import MAX_QUERY_LENGTH, run_search_meta

    if not str(args.get("query", "")).strip():
        raise ValueError("query is required")
    if len(str(args["query"])) > MAX_QUERY_LENGTH:
        raise ValueError(f"query must be at most {MAX_QUERY_LENGTH} characters")
    search_type = args.get("search_type") or "hybrid"
    if search_type not in ("hybrid", "fulltext", "semantic"):
        raise ValueError("search_type must be hybrid, fulltext or semantic")
    hits, meta = run_search_meta(
        db,
        query=str(args["query"]),
        account_ids=[int(args["account_id"])] if args.get("account_id") else [],
        tags=[t for t in args.get("tags", []) if isinstance(t, str)],
        meeting_types=[t for t in args.get("meeting_types", []) if isinstance(t, str)],
        updated_within_days=args.get("updated_within_days"),
        search_type=search_type,
        sort="newest" if args.get("sort") == "newest" else "relevance",
        limit=_limit(args.get("limit"), 20),
        include_archived=bool(args.get("include_archived")),
        include_private=bool(args.get("include_private")),
        relaxed=bool(args.get("relaxed")),
    )
    by_id = {
        note.id: note
        for note in db.query(NoteModel).options(*_note_load_options()).filter(NoteModel.id.in_([h["note_id"] for h in hits])).all()
    }
    notes = []
    for hit in hits:
        note = by_id.get(hit["note_id"])
        if note is None:
            continue
        row = note_row(note)
        row.pop("preview", None)  # the snippet around the hit replaces the start of the note
        row.update({
            "match": hit["match"], "score": hit["score"], "matched_terms": hit["matched_terms"],
            "snippet": hit["snippet"],
        })
        notes.append(redact_note_fields(row, note))
    # Ranked top hits (no offset): the envelope reports what was returned; raise limit for more.
    out = {"notes": notes, "query": args["query"], "search_type": search_type, "total": len(notes), "skip": 0,
           "relaxed": meta["relaxed"], "closest_available": meta["closest_available"]}
    if meta["closest_available"]:
        out["hint"] = "No note contains these words and nothing is clearly similar. Repeat with relaxed: true to list the closest notes by meaning."
    if meta.get("words_only"):  # AI or search by meaning off (#94, #114): words only, and the answer says so
        from app.services import vector_store

        out["words_only"] = meta["words_only"]
        out["hint"] = ("AI is switched off in Bublex: the search found words only, nothing by meaning."
                       if meta["words_only"] == vector_store.AI_OFF else
                       vector_store.MESSAGES.get(meta["words_only"], vector_store.MESSAGES[vector_store.SWITCHED_OFF]))
    return out


def _list_action_items(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = _action_query(db)
    if args.get("account_id"):
        query = query.filter(ActionItemModel.account_id == args["account_id"])
    else:  # cross-account: activities of archived accounts are hidden unless include_archived
        query = exclude_archived_accounts(query, ActionItemModel.account_id, bool(args.get("include_archived")))
        if not args.get("note_id"):  # an explicit note selection also works for a personal account
            query = exclude_personal_accounts(query, ActionItemModel.account_id, bool(args.get("include_private")))
    if args.get("note_id"):
        query = query.join(ActionItemNote).filter(ActionItemNote.note_id == args["note_id"])
    people = parse_person_ids(args.get("assigned_person_id"), args.get("person_ids"))
    if people:
        query = query.filter(ActionItemModel.person_assignments.any(ActionItemPerson.person_id.in_(people)))
    if args.get("customer_id"):
        query = query.filter(ActionItemModel.assigned_customers.any(CustomerModel.id == args["customer_id"]))
    if args.get("status"):
        query = query.filter(ActionItemModel.status == ActionItemStatus(args["status"]))
    if args.get("query"):
        term = f"%{args['query']}%"
        query = query.filter(or_(ActionItemModel.title.ilike(term), ActionItemModel.description.ilike(term)))
    if args.get("overdue"):
        query = query.filter(
            ActionItemModel.due_date < date.today(),
            ActionItemModel.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]),
        )
    if args.get("due_before"):
        query = query.filter(ActionItemModel.due_date.isnot(None), ActionItemModel.due_date < _parse_date(args["due_before"]))
    if args.get("archived") is True:
        query = query.filter(ActionItemModel.is_archived.is_(True))
    elif args.get("archived") is False or not args.get("include_archived"):
        query = query.filter(ActionItemModel.is_archived.is_(False))
    sort = args.get("sort", "position")
    if sort == "due_date":
        order = (ActionItemModel.due_date.is_(None), ActionItemModel.due_date.asc(), ActionItemModel.id.asc())
    elif sort == "updated":
        order = (ActionItemModel.updated_at.desc(), ActionItemModel.id.desc())
    else:
        order = (ActionItemModel.position.asc(), ActionItemModel.id.asc())
    total = query.with_entities(func.count(func.distinct(ActionItemModel.id))).scalar() or 0
    skip = _skip(args.get("skip"))
    rows = query.order_by(*order).offset(skip).limit(_limit(args.get("limit"))).all()
    # the same numbers as the badges and the statistics (services/counts.py), for the whole scope, not just the rows returned
    from app.services.counts import activity_counts

    counts = activity_counts(
        db, account_id=args.get("account_id"), include_private=bool(args.get("include_private")),
        include_archived_accounts=bool(args.get("include_archived")),
    )
    paging = {"total": total, "skip": skip, "counts": counts}
    if args.get("compact", True) and not args.get("detail"):
        return {"action_items": [activity_row(row) for row in rows], **paging}
    return {"action_items": [_action_item(row) for row in rows], **paging}


def _matching_ids(query: Any, model: Any, text: str, skip: int, limit: int) -> tuple:
    """Name search (case and accent insensitive) on (id, name) only: ids of one page and the total."""
    ids = [row_id for row_id, name in query.with_entities(model.id, model.name).order_by(model.name, model.id).all() if name_score(text, name) is not None]
    return ids[skip:skip + limit], len(ids)


def _list_people(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = apply_archive_flags(db.query(PersonModel), PersonModel, bool(args.get("include_archived")), bool(args.get("archived_only")))
    if args.get("role_type"):
        query = query.filter(PersonModel.role_type == args["role_type"])
    if args.get("account_id"):
        query = query.filter(PersonModel.accounts.any(AccountModel.id == args["account_id"]))
    skip, limit = _skip(args.get("skip")), _limit(args.get("limit"), 100)
    load = (joinedload(PersonModel.role), selectinload(PersonModel.accounts))
    if args.get("query"):
        ids, total = _matching_ids(query, PersonModel, str(args["query"]), skip, limit)
        rows = db.query(PersonModel).options(*load).filter(PersonModel.id.in_(ids)).order_by(PersonModel.name, PersonModel.id).all() if ids else []
    else:
        total = query.with_entities(func.count(PersonModel.id)).scalar() or 0
        rows = query.options(*load).order_by(PersonModel.name, PersonModel.id).offset(skip).limit(limit).all()
    people = []
    for row in rows:
        entry = {**person_ref(row), "account_count": len([a for a in row.accounts if a.archived_at is None]), "archived_at": _iso(row.archived_at)}
        if args.get("detail"):
            entry.update({"role_id": row.role_id, "title": row.title, "email": row.email, "phone": row.phone, "address": row.address,
                          "show_in_main_filter": row.show_in_main_filter})
        if args.get("include_accounts"):
            entry["accounts"] = [{"id": account.id, "name": account.name} for account in row.accounts if account.archived_at is None]
        people.append(entry)
    return {"people": people, "total": total, "skip": skip}


def _list_customers(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = apply_archive_flags(db.query(CustomerModel), CustomerModel, bool(args.get("include_archived")), bool(args.get("archived_only")))
    if args.get("account_id"):
        query = query.filter(CustomerModel.accounts.any(AccountModel.id == args["account_id"]))
    skip, limit = _skip(args.get("skip")), _limit(args.get("limit"), 100)
    load = (selectinload(CustomerModel.accounts),)
    if args.get("query"):
        ids, total = _matching_ids(query, CustomerModel, str(args["query"]), skip, limit)
        rows = db.query(CustomerModel).options(*load).filter(CustomerModel.id.in_(ids)).order_by(CustomerModel.name, CustomerModel.id).all() if ids else []
    else:
        total = query.with_entities(func.count(CustomerModel.id)).scalar() or 0
        rows = query.options(*load).order_by(CustomerModel.name, CustomerModel.id).offset(skip).limit(limit).all()
    items = []
    for row in rows:
        base = _customer(row) if args.get("detail") else {"id": row.id, "name": row.name, "title": row.title, "archived_at": _iso(row.archived_at)}
        items.append({**base, "accounts": [{"id": account.id, "name": account.name} for account in row.accounts if account.archived_at is None],
                      "created_at": _iso(row.created_at)})
    return {"customers": items, "total": total, "skip": skip}


def _get_manager_report_data(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.manager_report_service import ManagerReportService

    start_date = _parse_date(args.get("start_date"))
    end_date = _parse_date(args.get("end_date"))
    if not start_date or not end_date:
        raise ValueError("start_date and end_date are required")
    account_ids = args.get("account_ids") or None
    if account_ids:
        account_ids = [int(account_id) for account_id in account_ids]
    statuses = args.get("action_item_statuses") or ["open", "in_progress", "completed"]
    report = ManagerReportService(db).generate_report(
        start_date=start_date.isoformat(),
        end_date=end_date.isoformat(),
        account_ids=account_ids,
        include_opportunities=args.get("include_opportunities", True),
        include_action_items=args.get("include_action_items", True),
        action_item_statuses=statuses,
        use_milvus=False,
        include_archived=args.get("include_archived", False),
        include_private=bool(args.get("include_private", False)),
    )
    return {"report": report}


def _create_account(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    name = str(args.get("name", "")).strip()
    if not name:
        raise ValueError("name is required")
    if not args.get("allow_duplicate"):
        existing = _duplicates(db.query(AccountModel).all(), name)
        if existing:
            return {
                "created": False,
                "reason": "An account with this name already exists; use bublex_update_account or pass allow_duplicate",
                "account": _account(_accounts_query(db).filter(AccountModel.id == existing[0].id).one()),
            }
    account = AccountModel(
        name=name,
        regional_zuordnung=args.get("regional_zuordnung"),
        location_city=args.get("location_city"),
        location_address=args.get("location_address"),
        is_personal=bool(args.get("is_personal", False)),
        icon_name=normalize_icon_name(args.get("icon_name")),
        color=normalize_hex(args.get("color")),
        icon_color=normalize_hex(args.get("icon_color"), "icon_color"),
    )
    if "assigned_person_ids" in args:
        account.assigned_persons = _people(db, args.get("assigned_person_ids"))
    if "assigned_customer_ids" in args:
        account.assigned_customers = _customers(db, args.get("assigned_customer_ids"))
    db.add(account)
    db.commit()
    account = _accounts_query(db).filter(AccountModel.id == account.id).one()
    return {"created": True, "account": _account(account)}


def _set_note_tags(db: Session, note_id: int, tags: List[str]) -> None:
    db.query(NoteTag).filter(NoteTag.note_id == note_id).delete()
    for tag_name in dict.fromkeys(tag.strip() for tag in tags if isinstance(tag, str) and tag.strip()):
        db.add(NoteTag(note_id=note_id, tag_name=tag_name))


def _get_formatting_guide(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    kind = args.get("kind")
    if kind not in (None, "all", "note", "activity", "writing"):
        raise ValueError("kind must be note, activity, writing or all")
    return {"guide": content_guidelines.guide_text(None if kind in (None, "all") else kind)}


def _apply_formatting(args: Dict[str, Any], kind: str, text_key: str) -> List[str]:
    """Normalise the title and the text field of a create/update call in place; return compact formatting notes."""
    notes: List[str] = []
    title_result = None
    if isinstance(args.get("title"), str):
        title_result = content_guidelines.check_title(args["title"], kind)
        args["title"] = title_result.text
        notes += title_result.notes
    if isinstance(args.get(text_key), str):
        result = content_guidelines.normalize_markdown(args[text_key], kind, args.get("title"))
        args[text_key] = result.text
        notes += result.notes
    return notes[:8]


def _create_note(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    args = dict(args)
    formatting_notes = _apply_formatting(args, content_guidelines.NOTE, "content")
    result = _create_note_row(db, args)
    if formatting_notes:
        result["formatting_notes"] = formatting_notes
    return result


def _create_note_row(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    account = db.query(AccountModel).filter(AccountModel.id == args["account_id"]).first()
    if not account:
        raise ValueError("Account not found")
    title = str(args.get("title", "")).strip()
    if not title:
        raise ValueError("title is required")
    db.execute(NoteModel.__table__.update().where(NoteModel.account_id == account.id).values(position=NoteModel.position + 1))
    note = NoteModel(
        account_id=account.id,
        title=title,
        content=args.get("content"),
        due_date=_parse_date(args.get("due_date")),
        meeting_type=args.get("meeting_type", "internal"),
        is_sensitive=bool(args.get("is_sensitive", False)),
        location_city=args.get("location_city"),
        location_address=args.get("location_address"),
        parent_note_id=_parent_note_id(db, None, args.get("parent_note_id")),
        position=0,
    )
    db.add(note)
    db.flush()
    for person in _people(db, args.get("assigned_person_ids")):
        db.add(NoteAssignment(note_id=note.id, person_id=person.id))
    if "customer_ids" in args:
        note.assigned_customers = _customers(db, args.get("customer_ids"))
    _set_note_tags(db, note.id, args.get("tags") or [])
    db.commit()
    note = _note_query(db).filter(NoteModel.id == note.id).one()
    webhooks.emit(db, "note.created", webhooks.note_payload(note))
    # Indexing runs in the background, so the vectors are never ready at this point.
    return {"note": _note(note), "embedding_ready": False, "embedding_queued": _refresh_embedding(note, account)}


VERSION_THROTTLE = timedelta(minutes=10)


def _parent_note_id(db: Session, note_id: Optional[int], parent_id: Optional[int]) -> Optional[int]:
    if parent_id is None:
        return None
    if parent_id == note_id:
        raise ValueError("A note cannot be its own parent")
    if not db.query(NoteModel.id).filter(NoteModel.id == parent_id).first():
        raise ValueError(f"Parent note {parent_id} not found")
    return parent_id


def _snapshot_version(db: Session, note: NoteModel, args: Dict[str, Any]) -> None:
    """Keep pre-edit content, bypassing the version throttle when a replacement removes text."""
    new_title = str(args["title"]).strip() if "title" in args else note.title
    new_content = args["content"] if "content" in args else note.content
    if new_title == note.title and (new_content or "") == (note.content or ""):
        return
    last = db.query(NoteVersion).filter(NoteVersion.note_id == note.id).order_by(NoteVersion.version_number.desc()).first()
    if last:
        if (last.title, last.content or "") == (note.title, note.content or ""):
            return
        created = last.created_at.replace(tzinfo=None) if last.created_at else None
        shortened = len(new_content or "") < len(note.content or "")
        if not shortened and created and datetime.utcnow() - created < VERSION_THROTTLE:
            return
    version = add_note_version(db, note.id, note.title, note.content, "mcp", "Before MCP update")
    cleanup_old_versions(note.id, db, protect_ids={version.id})


def _update_note(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    args = dict(args)
    _check_expected_note(db, args)
    # A new event goes on top of the note, newest first (content_guidelines.insert_update)
    update = args.pop("add_update", None)
    source = args.pop("update_source", None)
    update_day = _parse_date(args.pop("update_date", None)) if args.get("update_date") else None
    args.pop("update_date", None)
    if isinstance(update, str) and update.strip():
        base = args.get("content")
        if not isinstance(base, str):
            row = _note_query(db).filter(NoteModel.id == args.get("note_id")).first()
            if not row:
                raise ValueError("Note not found")
            base = row.content or ""
        args["content"] = content_guidelines.insert_update(base, update, update_day, source)
    if "title" not in args and isinstance(args.get("content"), str):
        title = db.query(NoteModel.title).filter(NoteModel.id == args.get("note_id")).scalar()
        result = content_guidelines.normalize_markdown(args["content"], content_guidelines.NOTE, title)
        args["content"] = result.text
        formatting_notes = result.notes[:8]
    else:
        formatting_notes = _apply_formatting(args, content_guidelines.NOTE, "content")
    result = _update_note_row(db, args)
    if formatting_notes:
        result["formatting_notes"] = formatting_notes
    return result


def _check_expected_note(db: Session, args: Dict[str, Any]) -> None:
    expected = args.get("expected_updated_at")
    if expected:
        current = db.query(NoteModel.updated_at).filter(NoteModel.id == args.get("note_id")).scalar()
        check_expected(expected, current)


def _update_note_row(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    note = _note_query(db).filter(NoteModel.id == args["note_id"]).first()
    if not note:
        raise ValueError("Note not found")
    check_expected(args.get("expected_updated_at"), note.updated_at)
    if "title" in args and not str(args["title"]).strip():
        raise ValueError("title cannot be empty")
    _snapshot_version(db, note, args)
    if "account_id" in args:
        if not db.query(AccountModel.id).filter(AccountModel.id == args["account_id"]).first():
            raise ValueError(f"Account {args['account_id']} not found")
        note.account_id = args["account_id"]
    if "parent_note_id" in args:
        note.parent_note_id = _parent_note_id(db, note.id, args["parent_note_id"])
    for field in ("title", "content", "meeting_type", "is_archived", "is_sensitive", "location_city", "location_address", "position"):
        if field in args:
            value = args[field]
            if field == "title":
                value = str(value).strip()
                if not value:
                    raise ValueError("title cannot be empty")
            setattr(note, field, value)
    if "due_date" in args:
        note.due_date = _parse_date(args.get("due_date"))
    if "assigned_person_ids" in args:
        _people(db, args.get("assigned_person_ids"))
        db.query(NoteAssignment).filter(NoteAssignment.note_id == note.id).delete()
        for person_id in dict.fromkeys(args.get("assigned_person_ids") or []):
            db.add(NoteAssignment(note_id=note.id, person_id=person_id))
    if "customer_ids" in args:
        note.assigned_customers = _customers(db, args.get("customer_ids"))
    if "tags" in args:
        _set_note_tags(db, note.id, args.get("tags") or [])
    if "is_pinned" in args:
        from app.services.note_pins import set_pinned

        set_pinned(db, note, bool(args["is_pinned"]))
    if set(args) - {"note_id", "is_pinned", "expected_updated_at"}:  # a pin alone is not an edit
        note.updated_at = datetime.utcnow()
    db.commit()
    note = _note_query(db).filter(NoteModel.id == note.id).one()
    account = db.query(AccountModel).filter(AccountModel.id == note.account_id).first()
    return {"note": _note(note), "embedding_ready": False, "embedding_queued": _refresh_embedding(note, account) if account else False}


def _set_action_notes(db: Session, item: ActionItemModel, note_ids: List[int]) -> None:
    _notes_for_account(db, item.account_id, note_ids, linked_note_ids(db, item.id))
    db.query(ActionItemNote).filter(ActionItemNote.action_item_id == item.id).delete()
    for note_id in dict.fromkeys(note_ids):
        db.add(ActionItemNote(action_item_id=item.id, note_id=note_id))


def _set_action_people(db: Session, item: ActionItemModel, person_ids: List[int]) -> None:
    _people(db, person_ids)
    db.query(ActionItemPerson).filter(ActionItemPerson.action_item_id == item.id).delete()
    for person_id in dict.fromkeys(person_ids):
        db.add(ActionItemPerson(action_item_id=item.id, person_id=person_id))


def _create_action_item(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    args = dict(args)
    formatting_notes = _apply_formatting(args, content_guidelines.ACTIVITY, "description")
    result = _create_action_item_row(db, args)
    if formatting_notes:
        result["formatting_notes"] = formatting_notes
    return result


def _create_action_item_row(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    account = db.query(AccountModel).filter(AccountModel.id == args["account_id"]).first()
    if not account:
        raise ValueError("Account not found")
    title = str(args.get("title", "")).strip()
    if not title:
        raise ValueError("title is required")
    max_position = db.query(ActionItemModel.position).filter(ActionItemModel.account_id == account.id).order_by(ActionItemModel.position.desc()).first()
    item = ActionItemModel(
        account_id=account.id,
        title=title,
        description=args.get("description"),
        due_date=_parse_date(args.get("due_date")),
        due_time=_parse_time(args.get("due_time")),
        due_end_time=_parse_time(args.get("due_end_time")),
        include_in_calendar=bool(args.get("include_in_calendar", True)),
        position=(max_position[0] + 1) if max_position else 0,
    )
    check_due_times(item.due_date, item.due_time, item.due_end_time)
    set_status(item, ActionItemStatus(args.get("status", ActionItemStatus.OPEN.value)))
    db.add(item)
    db.flush()
    _set_action_notes(db, item, args.get("note_ids") or [])
    _set_action_people(db, item, args.get("assigned_person_ids") or [])
    if "customer_ids" in args:
        item.assigned_customers = _customers(db, args.get("customer_ids"))
    db.commit()
    item = _action_query(db).filter(ActionItemModel.id == item.id).one()
    return {"action_item": _action_item(item)}


def _update_action_item(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    args = dict(args)
    expected = args.get("expected_updated_at")
    if expected:
        check_expected(expected, db.query(ActionItemModel.updated_at).filter(ActionItemModel.id == args.get("action_item_id")).scalar())
    formatting_notes = _apply_formatting(args, content_guidelines.ACTIVITY, "description")
    result = _update_action_item_row(db, args)
    if formatting_notes:
        result["formatting_notes"] = formatting_notes
    return result


def _update_action_item_row(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    item = _action_query(db).filter(ActionItemModel.id == args["action_item_id"]).first()
    if not item:
        raise ValueError("Action item not found")
    check_expected(args.get("expected_updated_at"), item.updated_at)
    if "title" in args:
        title = str(args["title"]).strip()
        if not title:
            raise ValueError("title cannot be empty")
        item.title = title
    if "account_id" in args:
        if not db.query(AccountModel.id).filter(AccountModel.id == args["account_id"]).first():
            raise ValueError(f"Account {args['account_id']} not found")
        item.account_id = args["account_id"]
    if "position" in args:
        item.position = args["position"]
    if "description" in args:
        item.description = args["description"]
    was_completed = item.status == ActionItemStatus.COMPLETED
    if "status" in args:
        set_status(item, ActionItemStatus(args["status"]))
    if "due_date" in args:
        item.due_date = _parse_date(args.get("due_date"))
        if item.due_date is None:
            item.due_time = item.due_end_time = None
    if "due_time" in args:
        item.due_time = _parse_time(args.get("due_time"))
        if item.due_time is None and "due_end_time" not in args:
            item.due_end_time = None
    if "due_end_time" in args:
        item.due_end_time = _parse_time(args.get("due_end_time"))
    if args.get("include_in_calendar") is not None:
        item.include_in_calendar = bool(args["include_in_calendar"])
    check_due_times(item.due_date, item.due_time, item.due_end_time)
    if "note_ids" in args:
        _set_action_notes(db, item, args.get("note_ids") or [])
    if "assigned_person_ids" in args:
        _set_action_people(db, item, args.get("assigned_person_ids") or [])
    if "customer_ids" in args:
        item.assigned_customers = _customers(db, args.get("customer_ids"))
    if set(args) - {"action_item_id", "is_archived", "expected_updated_at"}:
        item.updated_at = datetime.utcnow()  # finer than the column default, see optimistic_lock
    db.commit()
    if "is_archived" in args and bool(args["is_archived"]) != bool(item.is_archived):
        set_archived(db, item.id, bool(args["is_archived"]))
        db.commit()
    item = _action_query(db).filter(ActionItemModel.id == item.id).one()
    if item.status == ActionItemStatus.COMPLETED and not was_completed:
        webhooks.emit(db, "activity.completed", webhooks.activity_payload(item))
    return {"action_item": _action_item(item)}


def _delete_note(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    note_id = int(args["note_id"])
    note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if not note:
        raise ValueError("Note not found")
    from app.services.audit_note import ensure_note_deletable

    ensure_note_deletable(db, note_id)  # the audit note of an account import cannot be deleted

    from app.services import attachment_store
    images_deleted = attachment_store.delete_for_notes(db, [note_id])
    note_links_deleted = (
        db.query(NoteLinkModel)
        .filter((NoteLinkModel.source_note_id == note_id) | (NoteLinkModel.target_note_id == note_id))
        .delete(synchronize_session=False)
    )
    opportunity_refs_removed = purge_note_refs(db, note_id)

    db.delete(note)
    db.commit()
    # After the commit (see embedding_queue.forget_notes); never raises if Milvus is offline.
    from app.services.embedding_queue import forget_notes

    embedding_deleted = forget_notes([note_id])
    return {
        "deleted": True,
        "resource": "note",
        "note_id": note_id,
        "images_deleted": images_deleted,
        "note_links_deleted": note_links_deleted,
        "opportunity_refs_removed": opportunity_refs_removed,
        "embedding_deleted": embedding_deleted,
    }


def _delete_action_item(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    action_item_id = int(args["action_item_id"])
    item = db.query(ActionItemModel).filter(ActionItemModel.id == action_item_id).first()
    if not item:
        raise ValueError("Action item not found")

    opportunity_refs_removed = purge_action_item_refs(db, action_item_id)

    db.delete(item)
    db.commit()
    return {
        "deleted": True,
        "resource": "action_item",
        "action_item_id": action_item_id,
        "opportunity_refs_removed": opportunity_refs_removed,
    }


def _delete_account(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    account_id = int(args["account_id"])
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise ValueError("Account not found")
    purge_account_refs(db, account_id)

    from app.services.embedding_queue import forget_notes
    from app.services.image_refs import rehome_shared_images

    # The account's notes are deleted with it (ORM cascade): remove their vectors afterwards.
    note_ids = [row[0] for row in db.query(NoteModel.id).filter(NoteModel.account_id == account_id).all()]
    rehome_shared_images(db, note_ids)  # pictures that notes of other accounts use stay with those notes
    db.delete(account)
    db.commit()
    forget_notes(note_ids)
    return {"deleted": True, "resource": "account", "account_id": account_id}


def _delete_person(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    person_id = int(args["person_id"])
    person = db.query(PersonModel).filter(PersonModel.id == person_id).first()
    if not person:
        raise ValueError("Person not found")
    db.delete(person)
    db.commit()
    return {"deleted": True, "resource": "person", "person_id": person_id}


def _delete_customer(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    customer_id = int(args["customer_id"])
    customer = db.query(CustomerModel).filter(CustomerModel.id == customer_id).first()
    if not customer:
        raise ValueError("Customer not found")
    db.delete(customer)
    db.commit()
    return {"deleted": True, "resource": "customer", "customer_id": customer_id}


def _list_tags(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.search import get_all_tags

    account_id = args.get("account_id")
    result = get_all_tags(account_id=int(account_id) if account_id else None, account_ids=None,
                          include_private=bool(args.get("include_private", False)), db=db)
    return {"tags": [{"tag": tag, "notes": result["counts"][tag]} for tag in result["tags"]]}


def _delete_tag(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    tag_name = str(args.get("tag_name", "")).strip()
    if not tag_name:
        raise ValueError("tag_name is required")
    affected = [row[0] for row in db.query(NoteTag.note_id).filter(NoteTag.tag_name == tag_name).all()]
    deleted_count = db.query(NoteTag).filter(NoteTag.tag_name == tag_name).delete()
    db.commit()
    from app.services.embedding_queue import requeue_notes

    requeue_notes(db, affected)  # the tag is part of the indexed text
    return {"deleted": True, "resource": "tag", "tag_name": tag_name, "note_tags_deleted": deleted_count}


TOOL_HANDLERS: Dict[str, Callable[[Session, Dict[str, Any]], Dict[str, Any]]] = {
    "bublex_list_accounts": _list_accounts,
    "bublex_get_account": _get_account,
    "bublex_get_meeting_brief": _get_meeting_brief,
    "bublex_list_notes": _list_notes,
    "bublex_get_note": _get_note,
    "bublex_search_notes": _search_notes,
    "bublex_list_action_items": _list_action_items,
    "bublex_list_people": _list_people,
    "bublex_list_customers": _list_customers,
    "bublex_get_manager_report_data": _get_manager_report_data,
    "bublex_create_account": _create_account,
    "bublex_create_note": _create_note,
    "bublex_update_note": _update_note,
    "bublex_create_action_item": _create_action_item,
    "bublex_update_action_item": _update_action_item,
    "bublex_get_formatting_guide": _get_formatting_guide,
    "bublex_delete_note": _delete_note,
    "bublex_delete_action_item": _delete_action_item,
    "bublex_delete_account": _delete_account,
    "bublex_delete_person": _delete_person,
    "bublex_delete_customer": _delete_customer,
    "bublex_list_tags": _list_tags,
    "bublex_delete_tag": _delete_tag,
}


def _get_product_heatmap(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Accounts x products: how many notes of each account name each product (Settings -> Product highlights)."""
    from app.api.product_heatmap import build_product_heatmap, build_product_notes

    days = args.get("days")
    days = int(days) if days else None
    if args.get("product") and args.get("account_id"):
        # The notes behind one cell; sensitive notes show their title only (it is all this returns anyway).
        return build_product_notes(db, str(args["product"]), int(args["account_id"]), days, 50)
    ids = [int(i) for i in (args.get("account_ids") or [])] or None
    return build_product_heatmap(db, days, ids, bool(args.get("include_private")))


TOOLS.append(
    {
        "name": "bublex_get_product_heatmap",
        "description": (
            "Which account talks about which product (read-only): products from Settings -> Product highlights, matched "
            "case-insensitively as whole words in note title, content and tags; archived notes are left out. Returns products "
            "(total_notes, accounts), accounts (total, clusters) and non-empty cells (account_id, product, notes, last_mention, "
            "recent = notes in the last 90 days). Use `days` for a period and `account_ids` to narrow. Pass product + account_id "
            "to list the notes behind one cell (id, title, date, is_sensitive; never any content)."
        ),
        "inputSchema": _schema(
            {
                "days": {"type": "integer", "minimum": 1, "description": "Only notes of the last N days (default: all)"},
                "account_ids": {"type": "array", "items": {"type": "integer"}, "description": "Only these accounts"},
                "product": {"type": "string", "description": "With account_id: list the notes of this cell"},
                "account_id": {"type": "integer", "minimum": 1},
                "include_private": {"type": "boolean", "default": False, "description": "Without account_ids: also personal (private) accounts; left out by default."},
            }
        ),
    }
)
TOOL_HANDLERS["bublex_get_product_heatmap"] = _get_product_heatmap


def _get_statistics_insights(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Trending tags/products/accounts, sensitive-note counts, activity runtime and weekly flow (counts only)."""
    from app.services.statistics_insights import SECTIONS, build_insights

    ids = [int(i) for i in (args.get("account_ids") or [])] or None
    sections = [s for s in (args.get("sections") or []) if s in SECTIONS] or None
    return build_insights(
        db,
        account_ids=ids,
        include_private=bool(args.get("include_private")),
        window_days=int(args.get("window_days") or 30),
        weeks=int(args.get("weeks") or 26),
        sections=sections,
    )


TOOLS.append(
    {
        "name": "bublex_get_statistics_insights",
        "description": (
            "Statistics insights (read-only, counts only): trending tags, products, accounts (recent window vs the one before, state, sparkline), "
            "sensitive notes as counts (never title or text), activity runtime open to done (median, p90, on-time, gantt), weekly flow, "
            "calendar, weekday x hour rhythm. `sections` picks some."
        ),
        "inputSchema": _schema(
            {
                "account_ids": {"type": "array", "items": {"type": "integer"}, "description": "Only these accounts"},
                "window_days": {"type": "integer", "minimum": 7, "maximum": 90, "default": 30, "description": "Recent window, days"},
                "weeks": {"type": "integer", "minimum": 8, "maximum": 52, "default": 26, "description": "Weeks shown"},
                "sections": {"type": "array", "items": {"type": "string", "enum": ["weekly", "calendar", "rhythm", "trending", "sensitive", "runtime"]}},
                "include_private": {"type": "boolean", "default": False, "description": "Also personal accounts"},
            }
        ),
    }
)
TOOL_HANDLERS["bublex_get_statistics_insights"] = _get_statistics_insights

def _get_history(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Change history (read-only): who/what changed which record and when, newest first."""
    compact = args.get("compact", True)
    result = entity_history.list_events(
        db,
        entity_type=args.get("entity_type"),
        entity_id=int(args["entity_id"]) if args.get("entity_id") else None,
        account_id=int(args["account_id"]) if args.get("account_id") else None,
        since=args.get("since"),
        limit=_limit(args.get("limit"), 50),
        action=args.get("action"),
        source=args.get("source"),
        include_private=bool(args.get("include_private")),
        truncate=60 if compact else None,
    )
    if compact:  # one short line per event; ask with compact=false for the full (still cut) old/new values
        for event in result["events"]:
            changed = event.pop("changed_fields")
            event["fields"] = sorted(changed) if changed else None
            event["change"] = "; ".join(f"{k}: {v[0]} -> {v[1]}" for k, v in changed.items())[:300] if changed else None
    return result


TOOLS.append(
    {
        "name": "bublex_get_history",
        "description": (
            "Change history (read-only, newest first): what was created, changed, archived, restored or deleted on accounts, "
            "activities, opportunities, people, customer contacts and (create/archive/delete only) notes, with old -> new values "
            "of the changed fields, the source (ui, mcp, assistant, import, system) and the time. Use it for 'what changed on "
            "<account> since Monday?' or 'who moved this opportunity to another stage?'. Filters: entity_type + entity_id (one "
            "record), account_id (the account and its records), since (ISO date or timestamp), action, source. Note text is "
            "never part of it (notes have versions) and sensitive notes appear as '(sensitive note)'. Entries are kept 365 days. "
            "Rows are compact (field list and a short change text); pass compact=false for the old/new values per field."
        ),
        "inputSchema": _schema(
            {
                "entity_type": {"type": "string", "enum": ["account", "activity", "opportunity", "person", "customer", "note"]},
                "entity_id": {"type": "integer", "minimum": 1, "description": "One record; use with entity_type"},
                "account_id": {"type": "integer", "minimum": 1},
                "since": {"type": "string", "description": "ISO date or timestamp, only newer events"},
                "action": {"type": "string", "enum": ["create", "update", "archive", "restore", "delete"]},
                "source": {"type": "string", "enum": ["ui", "mcp", "assistant", "import", "system"]},
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 50},
                "compact": {"type": "boolean", "default": True},
                "include_private": {"type": "boolean", "default": False, "description": "Without account_id: also personal (private) accounts; left out by default."},
            }
        ),
    }
)
TOOL_HANDLERS["bublex_get_history"] = _get_history

# Overview tools first: they answer most questions in a single call.
TOOLS[:0] = OVERVIEW_TOOLS
TOOL_HANDLERS.update(OVERVIEW_HANDLERS)
# Management tools (people, customers, account edits, roles, clusters, ...) follow the core tools.
TOOLS.extend(MANAGE_TOOLS)
TOOL_HANDLERS.update(MANAGE_HANDLERS)
# Personal sources (local wiki, PreSales Loop, Bob Shell; flag personal_sources).
TOOLS.extend(PERSONAL_SOURCES_TOOLS)
TOOL_HANDLERS.update(PERSONAL_SOURCES_HANDLERS)
TOOLS.extend(LINKEDIN_TOOLS)
TOOL_HANDLERS.update(LINKEDIN_HANDLERS)
TOOLS.extend(WEBHOOK_TOOLS)
TOOL_HANDLERS.update(WEBHOOK_HANDLERS)
TOOLS.extend(SHARE_TOOLS)
TOOL_HANDLERS.update(SHARE_HANDLERS)
# Yearly goals and their achievements (flag goals).
TOOLS.extend(GOAL_TOOLS)
TOOL_HANDLERS.update(GOAL_HANDLERS)

MAX_BATCH = 50


def _create_action_items(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Create several activities in one call. Each row is handled on its own: a bad row is reported, the others are kept."""
    rows = args.get("items")
    if not isinstance(rows, list) or not rows:
        raise ValueError("items must be a non-empty list of activities (a title each, and an account or account_id).")
    if len(rows) > MAX_BATCH:
        raise ValueError(f"At most {MAX_BATCH} activities per call; send the rest in another call.")
    defaults = {k: args[k] for k in ("account", "account_id", "assignees", "assigned_person_ids", "customer_ids", "status", "due_date", "include_in_calendar") if k in args}
    single = TOOL_HANDLERS["bublex_create_action_item"]
    results: List[Dict[str, Any]] = []
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            results.append({"index": index, "ok": False, "error": "Each item must be an object with at least a title."})
            continue
        merged = {**defaults, **row}
        if "account" in row or "account_id" in row:  # the row's own account replaces the default one
            for key in ("account", "account_id"):
                if key not in row:
                    merged.pop(key, None)
        try:
            out = single(db, merged)
            results.append({"index": index, "ok": True, **out})
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            if not isinstance(exc, (ValueError, KeyError, TypeError, HTTPException)):
                logger.exception("MCP batch item failed")
            results.append({"index": index, "ok": False, "title": row.get("title"), "error": mcp_common.error_text(exc)})
    created = sum(1 for r in results if r["ok"])
    return {"results": results, "created": created, "failed": len(results) - created}


TOOLS.append(
    {
        "name": "bublex_create_action_items",
        "description": (
            "Create up to 50 activities in one call (same fields as bublex_create_action_item per item; top-level account, "
            "assignees, due_date and status act as defaults). Rows are independent: failed rows are reported with a reason, "
            "the others are created."
        ),
        "inputSchema": _schema(
            {
                "items": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": MAX_BATCH,
                    "items": {
                        "type": "object",
                        "properties": {
                            "account": {"type": "string", "description": "Account name or id; replaces the default account."},
                            "account_id": {"type": "integer", "minimum": 1},
                            "title": {"type": "string", "minLength": 1},
                            "description": {"type": "string"},
                            "status": {"type": "string", "enum": [status.value for status in ActionItemStatus]},
                            "due_date": {"type": "string", "format": "date"},
                            "due_time": {"type": ["string", "null"]},
                            "due_end_time": {"type": ["string", "null"]},
                            "include_in_calendar": {"type": "boolean"},
                            "note_ids": {"type": "array", "items": {"type": "integer"}},
                            "assigned_person_ids": {"type": "array", "items": {"type": "integer"}},
                            "assignees": {"type": "array", "items": {"type": ["string", "integer"]}},
                            "customer_ids": {"type": "array", "items": {"type": "integer"}},
                        },
                        "required": ["title"],
                    },
                },
                "account": {"type": "string", "description": "Default account (name or id) for items without their own."},
                "account_id": {"type": "integer", "minimum": 1},
                "assignees": {"type": "array", "items": {"type": ["string", "integer"]}, "description": "Default people (names or ids)."},
                "assigned_person_ids": {"type": "array", "items": {"type": "integer"}},
                "customer_ids": {"type": "array", "items": {"type": "integer"}},
                "status": {"type": "string", "enum": [status.value for status in ActionItemStatus]},
                "due_date": {"type": "string", "format": "date"},
                "include_in_calendar": {"type": "boolean"},
            },
            ["items"],
        ),
    }
)
TOOL_HANDLERS["bublex_create_action_items"] = _create_action_items

# Names instead of ids, the one list envelope, short descriptions (see mcp_common). Order matters.
mcp_common.augment_schemas(TOOLS)
mcp_common.shorten_descriptions(TOOLS)
mcp_common.wrap_handlers(TOOLS, TOOL_HANDLERS)


def _initialize(params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    # Echo the client's protocol version when we support it, else offer our newest.
    requested = (params or {}).get("protocolVersion")
    return {
        "protocolVersion": requested if requested in SUPPORTED_PROTOCOL_VERSIONS else SUPPORTED_PROTOCOL_VERSIONS[0],
        "capabilities": {"tools": {"listChanged": False}},
        "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
        "instructions": (
            "Local Bublex tools to read, search, create, edit, assign and delete accounts, notes, activities, people, customers, "
            "roles, clusters, opportunities, note links, recurring activities, product highlights, note templates and saved views (filter presets). "
            "Resolve names with bublex_find first, then read one account, person or contact with the bublex_get_*_overview tools; "
            "create tools return the existing record (created: false) instead of duplicating. "
            "Notes and activities follow a formatting guide (bublex_get_formatting_guide): safe fixes are applied and reported in formatting_notes."
        ),
    }


def _result(request_id: Any, result: Any) -> Dict[str, Any]:
    return {"jsonrpc": JSONRPC_VERSION, "id": request_id, "result": result}


def _error(request_id: Any, code: int, message: str, data: Optional[Any] = None) -> Dict[str, Any]:
    error = {"code": code, "message": message}
    if data is not None:
        error["data"] = data
    return {"jsonrpc": JSONRPC_VERSION, "id": request_id, "error": error}


def _listed_tools(toolset: Optional[str] = None) -> List[Dict[str, Any]]:
    """The tools/list payload: every tool with annotations; ``toolset`` narrows it (default all). Tools of switched-off
    features and tools turned off by hand in Settings → MCP → Tools are left out (``mcp_features``): a toolset is a
    further filter on top of that choice, never a way around it."""
    from app.api import mcp_features

    names = set(mcp_features.offered_tool_names(list(mcp_common.toolset_names(toolset, TOOLS, _tool_kind))))
    return [mcp_common.listed_spec(tool, _tool_kind(tool["name"])) for tool in TOOLS if tool["name"] in names]


def _call_tool(params: Dict[str, Any]) -> Dict[str, Any]:
    """Run one tool and count the call (``mcp_usage``: the tool name only, never arguments or results)."""
    result = _run_tool(params)
    try:
        mcp_usage.record(branding.canonical_tool_name(params["name"]), bool(result.get("isError")))
    except Exception:  # noqa: BLE001  counting must never break a tool call
        logger.debug("MCP usage count failed", exc_info=True)
    return result


def _run_tool(params: Dict[str, Any]) -> Dict[str, Any]:
    """Run one tool. A failing tool is a normal result with isError true; only a malformed request raises InvalidParams."""
    name = params.get("name")
    if not isinstance(name, str) or not name:
        raise InvalidParams("tools/call needs params.name (the tool name).")
    arguments = params.get("arguments")
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise InvalidParams("params.arguments must be an object.")
    # Hidden aliases: calls to the old synaptik_* names run the bublex_* tool (they are not listed).
    canonical = branding.canonical_tool_name(name)
    handler = TOOL_HANDLERS.get(canonical)
    if not handler:
        raise InvalidParams(f"Unknown tool: {name}. Call tools/list for the tool names.")
    spec = next((t for t in TOOLS if t["name"] == canonical), None)
    problem = mcp_common.validate_arguments(spec["inputSchema"], arguments) if spec else None
    if problem:
        return mcp_common.tool_error_result(f"{problem} (tool {canonical})")
    db = SessionLocal()
    try:
        from app.api import mcp_features

        flag = mcp_features.blocked_by(canonical, mcp_features.disabled_flags(db))
        if flag:  # a switched-off feature offers no tools
            return mcp_common.tool_error_result(mcp_features.off_message(flag))
        if canonical in mcp_features.deselected_tools(db):  # turned off by hand in Settings → MCP → Tools
            return mcp_common.tool_error_result(mcp_features.deselected_message(canonical))
        with entity_history.event_source("mcp"):  # the change history records where a change came from
            return _content(handler(db, arguments))
    except EditConflict as conflict:
        # Tool-level error (isError), not a protocol error: the model can read it and retry.
        db.rollback()
        text = str(conflict)
        return {
            "content": [{"type": "text", "text": text}],
            "structuredContent": {"error": "edit_conflict", "message": text, "current_updated_at": conflict.current_updated_at},
            "isError": True,
        }
    except AiStopped as stopped:  # the user stopped the AI call this tool was waiting for
        db.rollback()
        return mcp_common.tool_error_result(str(stopped))
    except AiDisabledError as off:  # AI is switched off in Bublex (#94): nothing was sent to a model
        db.rollback()
        text = str(off)
        return {
            "content": [{"type": "text", "text": text}],
            "structuredContent": {"error": off.code, "message": text},
            "isError": True,
        }
    except NoteLimitReached as full:  # the free note limit (app/sponsor.py): nothing was written, retrying does not help
        db.rollback()
        text = str(full)
        return {
            "content": [{"type": "text", "text": text}],
            "structuredContent": {"error": full.code, "message": text, "count": full.count, "limit": full.limit},
            "isError": True,
        }
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        if not isinstance(exc, (ValueError, KeyError, TypeError, HTTPException)):
            logger.exception("MCP tool %s failed", canonical)  # the text stays on the server
        return mcp_common.tool_error_result(mcp_common.error_text(exc))
    finally:
        db.close()


def _handle(payload: Dict[str, Any], toolset: Optional[str] = None) -> Optional[Dict[str, Any]]:
    request_id = payload.get("id")
    method = payload.get("method")
    params = payload.get("params") or {}
    is_notification = "id" not in payload
    try:
        if not isinstance(params, dict):
            raise InvalidParams("params must be an object.")
        if method == "initialize":
            return None if is_notification else _result(request_id, _initialize(params))
        if method == "notifications/initialized":
            return None
        if method == "tools/list":
            return None if is_notification else _result(request_id, {"tools": _listed_tools(params.get("toolset") or toolset)})
        if method == "tools/call":
            result = _call_tool(params)
            return None if is_notification else _result(request_id, result)
        return None if is_notification else _error(request_id, -32601, f"Method not found: {method}")
    except InvalidParams as exc:
        return None if is_notification else _error(request_id, -32602, str(exc))
    except Exception:  # noqa: BLE001
        logger.exception("MCP request failed")
        return None if is_notification else _error(request_id, -32603, "Bublex MCP request failed (details are in the Bublex log).")


@router.get("/mcp")
@router.get("/mcp/")
def mcp_metadata(request: Request) -> Any:
    # Streamable HTTP clients probe GET with Accept: text/event-stream to open a
    # server->client stream. We don't offer one, so answer 405 as the spec asks.
    if "text/event-stream" in request.headers.get("accept", ""):
        return Response(status_code=405, headers={"Allow": "GET, POST"})
    return {
        "name": SERVER_NAME,
        "version": SERVER_VERSION,
        "transport": "http-json-rpc",
        "endpoint": "/mcp",
        "methods": ["initialize", "tools/list", "tools/call"],
        "tools": _offered_names(),  # without the tools of switched-off features or turned off by hand, like tools/list
    }


@router.post("/mcp")
@router.post("/mcp/")
async def mcp_rpc(request: Request) -> Any:
    try:
        payload = await request.json()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Invalid JSON body: {exc}") from exc
    toolset = request.query_params.get("toolset") or request.headers.get("x-bublex-toolset")
    if isinstance(payload, list):
        responses = [response for response in (_handle(item, toolset) for item in payload if isinstance(item, dict)) if response]
        # A batch made only of notifications gets 202 and no body.
        return responses if responses else Response(status_code=202)
    if not isinstance(payload, dict):
        return _error(None, -32600, "Invalid Request")
    # Notifications produce no JSON-RPC response: reply 202 Accepted with an empty body.
    return _handle(payload, toolset) or Response(status_code=202)


def _offered_names() -> List[str]:
    from app.api import mcp_features

    return mcp_features.offered_tool_names([tool["name"] for tool in TOOLS])


# A name that starts like this only reads, whatever else it contains (bublex_get_update_status is not an update).
_READ_PREFIXES = ("bublex_get_", "bublex_list_", "bublex_find", "bublex_search_", "bublex_check_", "bublex_preview_")


def _tool_kind(name: str) -> str:
    name = branding.canonical_tool_name(name)
    if name.startswith(_READ_PREFIXES):
        return "read"
    if name in (
        "bublex_archive", "bublex_restore", "bublex_stack_note", "bublex_unstack_note",
        "bublex_merge_notes", "bublex_merge_records", "bublex_set_account_health", "bublex_reindex_notes",
        "bublex_run_auto_archive", "bublex_restore_auto_archived", "bublex_dismiss_notification",
        "bublex_restore_notification", "bublex_snooze_notification",
        "bublex_stop_ai_task", "bublex_copy_goals", "bublex_start_goal_review", "bublex_goal_review_proposal", "bublex_goal_review_answer", "bublex_goal_review_status",
    ):
        return "write"
    if name in ("bublex_export_account", "bublex_export_share"):
        return "write"  # writes a file into the backup folder
    if "_delete_" in name:
        return "delete"
    if "_create_" in name or "_update_" in name or "_import_" in name or "_transcribe_" in name or name == "bublex_run_email_watcher":
        return "write"
    return "read"


@status_router.get("/mcp/status")
def mcp_status(request: Request) -> Dict[str, Any]:
    """Live status for the Settings page. The MCP server is part of this FastAPI app,
    so if this answers, the MCP endpoint is up too. Every tool carries ``topic`` (the group Settings → MCP → Tools lists
    it in, ``mcp_features.tool_topic``) and ``topic_feature`` (the feature switch that group stands for, or null).

    ``tools`` are the tools offered now; ``deselected_tools`` (same fields) are switched on but turned off by hand in
    Settings → MCP → Tools; ``hidden_tools`` belong to a switched-off feature. ``required`` marks the tools that cannot
    be turned off (``mcp_features.REQUIRED_TOOLS``), ``order`` is the place in the server's list (one order across the
    three lists)."""
    from app.api import mcp_features
    from app.features import FEATURES

    base = str(request.base_url).rstrip("/").replace("127.0.0.1", "localhost")
    labels = {f.key: f.label for f in FEATURES}
    db = SessionLocal()
    try:
        off = mcp_features.disabled_flags(db)
        picked_off = mcp_features.deselected_tools(db)
    finally:
        db.close()
    costs = mcp_features.tool_costs()
    used = mcp_usage.snapshot()
    sets = {key: mcp_common.toolset_names(key, TOOLS, _tool_kind) for key in ("read", "core")}
    tools, deselected, hidden = [], [], []
    for tool in TOOLS:
        name = tool["name"]
        flag = mcp_features.blocked_by(name, off)
        # the group Settings → MCP lists the tool in, and the switch that group stands for (None for the core)
        topic, topic_feature = mcp_features.tool_topic(name, labels)
        common = {"name": name, "description": tool["description"], "kind": _tool_kind(name), "tokens": costs[name],
                  "topic": topic, "topic_feature": topic_feature, "order": len(tools) + len(deselected) + len(hidden)}
        if flag:  # ``deselected``: also turned off by hand, so it stays off when the switch is turned on again
            hidden.append({**common, "feature": labels.get(flag, ""), "feature_key": flag, "deselected": name in picked_off})
            continue
        row = used["tools"].get(name) or {}
        (deselected if name in picked_off else tools).append({
            **common, "required": name in mcp_features.REQUIRED_TOOLS,
            "toolsets": [key for key, names in sets.items() if name in names],
            "calls": int(row.get("calls") or 0), "errors": int(row.get("errors") or 0), "last_used": row.get("last_used"),
        })
    return {
        "running": True,
        "name": SERVER_NAME,
        "version": SERVER_VERSION,
        "endpoint": f"{base}/mcp",
        "transport": "streamable-http",
        "protocol_versions": list(SUPPORTED_PROTOCOL_VERSIONS),
        "tools": tools,
        # tools of switched-off features: not offered to MCP clients or the AI Bubbler
        "hidden_tools": hidden,
        # switched on, but turned off by hand in Settings → MCP → Tools: not offered either
        "deselected_tools": deselected,
        # about how many tokens the tool list costs a model (characters / 4): what is offered now, what the switches hide
        # and what the hand-made choice leaves out
        "tokens_offered": sum(t["tokens"] for t in tools),
        "tokens_hidden": sum(t["tokens"] for t in hidden),
        "tokens_deselected": sum(t["tokens"] for t in deselected),
        # calls are counted on this computer only (tool name, count, last use); see services/mcp_usage.py
        "usage_since": used["since"],
    }


@status_router.post("/mcp/usage/reset")
def mcp_usage_reset() -> Dict[str, Any]:
    """Forget the call counts shown in Settings → MCP and start counting again."""
    return {"usage_since": mcp_usage.reset()["since"]}
