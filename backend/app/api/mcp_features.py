"""
Which MCP tools belong to which feature switch
==============================================

A switched-off feature (Settings → Admin → Features) offers no MCP tools: they are left out of ``tools/list``, out of
the AI Bubbler's tool list, and a direct ``tools/call`` answers "switched off". A tool listed here needs every flag
named for it; tools of the core (accounts, notes, activities, people, opportunities, ...) are not tied to a switch.

On top of the switches the user can turn single tools off by hand (Settings → MCP → Tools, "hand-picked tools" at the
end of this module): a tool turned off is left out the same way and a call is refused, also for the AI Bubbler.
``REQUIRED_TOOLS`` cannot be turned off.

``FLAGS_WITHOUT_TOOLS`` names the switches that have no MCP tool of their own, with the reason, so that
``test_mcp_features`` notices a new switch that was not decided.

Every tool is decided too: it is either mapped to a switch here or named in ``ALWAYS_ON_TOOLS``. A new tool that is in
neither fails ``test_every_tool_is_mapped_to_a_switch_or_always_on``, so nobody adds a tool to every client's list by
accident.

The switch ``mcp_admin_tools`` (on by default) is the one that is about MCP itself: it holds every delete tool (by
kind) and the import and maintenance tools of ``mcp_common.ADMIN_SWITCH_TOOLS``. A tool of an optional feature that
also deletes or imports needs both switches. bublex_get_sponsorship and the read-only status tools are never behind it.
"""
from typing import Dict, List, Optional, Sequence, Set, Tuple

from sqlalchemy.orm import Session


def _names(tools: Sequence[dict]) -> List[str]:
    return [t["name"] for t in tools]


def _build() -> Dict[str, Tuple[str, ...]]:
    from app.api.mcp_connections import TOOL_FLAGS as CONNECTION_FLAGS
    from app.api.mcp_goals import GOAL_TOOLS
    from app.api.mcp_linkedin import LINKEDIN_TOOLS
    from app.api.mcp_personal_sources import PERSONAL_SOURCES_TOOLS
    from app.api.mcp_webhooks import WEBHOOK_TOOLS

    out: Dict[str, Tuple[str, ...]] = {}
    for name in _names(GOAL_TOOLS):
        out[name] = ("goals",)
    for name in ("bublex_check_note_goals", "bublex_scan_goals", "bublex_draft_goal_achievement"):
        out[name] = ("goals", "goal_matching")
    for name in ("bublex_get_goal_review", "bublex_start_goal_review", "bublex_delete_goal_review", "bublex_goal_review_proposal",
                 "bublex_goal_review_answer", "bublex_goal_review_status"):
        out[name] = ("goals", "goal_review")
    for name in _names(LINKEDIN_TOOLS):
        out[name] = ("linkedin_outreach",)
    for name in _names(WEBHOOK_TOOLS):
        out[name] = ("webhooks",)
    out.update(CONNECTION_FLAGS)
    for name in _names(PERSONAL_SOURCES_TOOLS):
        out[name] = ("personal_sources",)
    out["bublex_get_presales_loop"] = ("personal_sources", "personal_sources_presales_loop")
    out["bublex_get_account_news"] = ("personal_sources", "personal_sources_news")
    out.update({
        "bublex_import_email": ("email_capture",),
        "bublex_get_email_capture_status": ("email_capture",),
        "bublex_run_email_watcher": ("email_capture", "email_watcher"),
        "bublex_get_voice_status": ("voice_notes",),
        "bublex_transcribe_audio": ("voice_notes",),
        "bublex_export_ics": ("calendar_ics",),
        "bublex_import_ics": ("calendar_ics",),
        "bublex_export_account": ("account_export_import",),
        "bublex_preview_account_import": ("account_export_import",),
        "bublex_import_account": ("account_export_import",),
        "bublex_find_note_promises": ("promises_tracker",),
        "bublex_get_notifications": ("today_digest",),
        "bublex_dismiss_notification": ("today_digest",),
        "bublex_snooze_notification": ("today_digest",),
        "bublex_restore_notification": ("today_digest",),
        "bublex_get_history": ("entity_history",),
        "bublex_check_duplicates": ("duplicate_check",),
        "bublex_stack_note": ("related_note_stacks",),
        "bublex_unstack_note": ("related_note_stacks",),
        "bublex_get_update_status": ("update_check",),
    })
    # One switch for all AI (#94): tools that only call a model are offered while "ai" is on. Other tools that
    # touch the AI (search, promises, week review) keep working without it and leave the model part out.
    for name in AI_ONLY_TOOLS:
        out[name] = ("ai",) + tuple(f for f in out.get(name, ()) if f != "ai")
    # Search by meaning (#114): re-indexing needs the vector store as well
    out["bublex_reindex_notes"] = out["bublex_reindex_notes"] + ("vector_store",)
    # Delete, import and maintenance tools: one switch, named last so a refusal names the feature's own switch first
    from app.api import mcp_common
    from app.api.mcp import TOOLS, _tool_kind

    for name in _names(TOOLS):
        if _tool_kind(name) == "delete" or name in mcp_common.ADMIN_SWITCH_TOOLS:
            out[name] = tuple(out.get(name, ())) + (ADMIN_SWITCH,)
    return out


ADMIN_SWITCH = "mcp_admin_tools"

# Tools that belong to no switch: what Bublex is for. Add a new tool here only when every assistant needs it;
# otherwise map it to a switch above. Grouped as in docs/features/mcp-service.md.
ALWAYS_ON_TOOLS = {
    "find and overview": (
        "bublex_find", "bublex_get_account_overview", "bublex_get_person_overview", "bublex_get_customer_overview",
        "bublex_get_account", "bublex_get_meeting_brief", "bublex_get_account_timeline", "bublex_get_account_changes",
        "bublex_get_account_impact", "bublex_get_opportunity_summary", "bublex_get_week_review", "bublex_get_cleanup",
    ),
    "notes": (
        "bublex_list_notes", "bublex_get_note", "bublex_search_notes", "bublex_create_note", "bublex_update_note",
        "bublex_bulk_update_notes", "bublex_merge_notes", "bublex_get_related_notes", "bublex_get_note_lineage",
        "bublex_list_note_links", "bublex_create_note_link", "bublex_suggest_note_metadata",
        "bublex_get_formatting_guide",
        "bublex_list_note_templates", "bublex_create_note_template", "bublex_update_note_template",
    ),
    "activities": (
        "bublex_list_action_items", "bublex_create_action_item", "bublex_create_action_items",
        "bublex_update_action_item", "bublex_bulk_update_action_items", "bublex_list_recurring_action_items",
        "bublex_create_recurring_action_item", "bublex_update_recurring_action_item",
    ),
    "accounts, people and contacts": (
        "bublex_list_accounts", "bublex_create_account", "bublex_update_account", "bublex_set_account_health",
        "bublex_list_people", "bublex_create_person", "bublex_update_person",
        "bublex_list_customers", "bublex_create_customer", "bublex_update_customer",
        "bublex_list_roles", "bublex_create_role", "bublex_update_role",
        "bublex_list_clusters", "bublex_create_cluster", "bublex_update_cluster",
        "bublex_archive", "bublex_restore", "bublex_list_archive", "bublex_find_merge_candidates", "bublex_merge_records",
    ),
    "opportunities, products and tags": (
        "bublex_list_opportunities", "bublex_create_opportunity", "bublex_update_opportunity",
        "bublex_list_product_highlights", "bublex_create_product_highlight", "bublex_update_product_highlight",
        "bublex_list_tags", "bublex_get_product_heatmap",
    ),
    "reports and views": (
        "bublex_get_manager_report_data", "bublex_get_statistics_insights", "bublex_export_data",
        "bublex_list_saved_views", "bublex_create_saved_view", "bublex_update_saved_view",
    ),
    # Read-only, or stopping a running AI task: they must work while the delete and maintenance tools are off.
    "status": (
        "bublex_get_doctor", "bublex_get_storage_info", "bublex_get_index_health", "bublex_get_ai_activity",
        "bublex_stop_ai_task", "bublex_list_backups", "bublex_get_attachment_storage", "bublex_get_auto_archive_status",
    ),
    # The plan and the note limit (app/sponsor.py): never behind a switch, see CLAUDE.md section 9.
    "sponsorship": ("bublex_get_sponsorship",),
}


def always_on_names() -> Set[str]:
    return {name for names in ALWAYS_ON_TOOLS.values() for name in names}


AI_ONLY_TOOLS = (
    "bublex_check_note_goals", "bublex_scan_goals", "bublex_draft_goal_achievement", "bublex_start_goal_review",
    "bublex_generate_linkedin_outreach", "bublex_run_playbook", "bublex_ask_account", "bublex_summarize_meeting",
    "bublex_reindex_notes",
)


_MAP: Optional[Dict[str, Tuple[str, ...]]] = None


def tool_features() -> Dict[str, Tuple[str, ...]]:
    """tool name -> the feature switches it needs (all of them)."""
    global _MAP
    if _MAP is None:
        _MAP = _build()
    return _MAP


FLAGS_WITHOUT_TOOLS = {
    "ai_activity_from_note": "a button in the note view; bublex_create_action_item works without it",
    "recently_deleted": "changes what bublex_delete_note does; bublex_restore and bublex_list_archive reach the notes either way",
    "accountless_activities": "changes where an activity without account is stored, not which tools exist",
    "prompt_management": "prompt editing in Settings only",
    "transcript_context": "changes what AI Summary reads, no tool",
    "backup_restore": "restoring is not offered over MCP; bublex_list_backups only lists",
    "backup_encryption": "a backup option in Settings only",
    "agent_chat": "the chat button itself; it uses these same tools",
    "update_apply": "updating is not offered over MCP",
    "shortcuts": "actions for Siri and Apple Shortcuts; bublex_create_note, bublex_create_action_item and bublex_list_action_items do the same",
    "mcp_token_required": "protects the MCP endpoint itself",
    "personal_sources_default_plays": "changes the content of the personal-sources tools",
    "personal_sources_builtin_playbooks": "changes which playbooks bublex_list_playbooks returns",
    "personal_sources_verify_people": "a check after a playbook answer",
    "personal_sources_play_status": "a field in the account overview",
    "personal_sources_knowledge_pages": "decides which wiki pages an answer may use; no tool of its own",
    "personal_sources_monday": "a sync source; its items arrive through the personal-sources tools",
    "ai_external_features": "chooses the AI provider, no tool",
    "page_tabs": "a browser layout option",
    "goal_auto_add": "changes whether a match is added or suggested, not which tools exist",
    "goal_match_on_save": "changes when a note is checked (on save or only in the year check and review), not which tools exist",
}


def disabled_flags(db: Session) -> Set[str]:
    from app.features import list_features  # one query for all switches

    return {f["key"] for f in list_features(db) if not f["enabled"]}


def blocked_by(name: str, off: Set[str]) -> Optional[str]:
    """The first switched-off feature the tool needs, or None when it may run."""
    for flag in tool_features().get(name, ()):
        if flag in off:
            return flag
    return None


def enabled_tool_names(names: Sequence[str], db: Optional[Session] = None) -> List[str]:
    """``names`` without the tools of switched-off features."""
    own = db is None
    if own:
        from app.database import SessionLocal

        db = SessionLocal()
    try:
        off = disabled_flags(db)
    finally:
        if own:
            db.close()
    return [n for n in names if blocked_by(n, off) is None]


def offered_tool_names(names: Sequence[str], db: Optional[Session] = None) -> List[str]:
    """``names`` without the tools of switched-off features and without the tools turned off by hand: what MCP clients
    and the AI Bubbler are offered."""
    own = db is None
    if own:
        from app.database import SessionLocal

        db = SessionLocal()
    try:
        off, picked_off = disabled_flags(db), deselected_tools(db)
    finally:
        if own:
            db.close()
    return [n for n in names if blocked_by(n, off) is None and n not in picked_off]


def off_message(flag: str) -> str:
    from app.features import FEATURES

    label = next((f.label for f in FEATURES if f.key == flag), flag)
    return f"{label} is switched off (Settings → Admin → Features), so this tool is not available."


# --------------------------------------------------------------------------- what the list costs


_COSTS: Optional[Dict[str, int]] = None


def tool_costs() -> Dict[str, int]:
    """tool name -> about how many tokens its definition costs in tools/list (see ``mcp_common.spec_tokens``)."""
    global _COSTS
    if _COSTS is None:
        from app.api import mcp_common
        from app.api.mcp import TOOLS, _tool_kind

        _COSTS = {t["name"]: mcp_common.spec_tokens(mcp_common.listed_spec(t, _tool_kind(t["name"]))) for t in TOOLS}
    return _COSTS


def switch_costs(db: Session) -> Dict[str, Dict[str, int]]:
    """For each switch that has tools: how many tools need it (``mcp_tools``, ``mcp_tokens``) and how many of those
    are offered right now (``mcp_tools_offered``; fewer when another switch they need is off). A tool that needs two
    switches is counted for both, so the rows do not add up; the real totals are in ``/mcp/status``."""
    costs, off = tool_costs(), disabled_flags(db)
    out: Dict[str, Dict[str, int]] = {}
    for name, flags in tool_features().items():
        offered = not any(flag in off for flag in flags)
        for flag in flags:
            row = out.setdefault(flag, {"mcp_tools": 0, "mcp_tokens": 0, "mcp_tools_offered": 0})
            row["mcp_tools"] += 1
            row["mcp_tokens"] += costs.get(name, 0)
            row["mcp_tools_offered"] += 1 if offered else 0
    return out


# --------------------------------------------------------------------------- topics (Settings → MCP → Tools)

# Not a topic of their own: the AI switch, search by meaning and the switch of the delete/maintenance tools sit on top
# of a topic (a goal check is a Goals tool that also needs AI).
_NOT_A_TOPIC = {"ai", "vector_store", ADMIN_SWITCH}
MAINTENANCE_TOPIC = "Data and maintenance"
_TOPIC_LABELS = {"status": "Status", "sponsorship": "Status"}
# Switches with one or two tools: listed in the core topic they extend instead of a group of their own.
_TOPIC_HOME = {
    "duplicate_check": "Notes", "related_note_stacks": "Notes", "promises_tracker": "Notes", "voice_notes": "Notes",
    "ai": "Notes", "entity_history": "Find and overview", "calendar_ics": "Activities", "update_check": "Status",
    "review_deck": "Reports and views", "contacts_import": "Accounts, people and contacts", "task_sync": "Activities", "chat_capture": "Notes",
    "company_search": "Find and overview", "notebook_export": "Reports and views",
}


def _always_on_topic(name: str) -> Optional[str]:
    for group, names in ALWAYS_ON_TOOLS.items():
        if name in names:
            return _TOPIC_LABELS.get(group, group[:1].upper() + group[1:])
    return None


def tool_topic(name: str, labels: Dict[str, str]) -> Tuple[str, Optional[str]]:
    """Where Settings → MCP lists a tool: ``(topic label, feature key)``. The feature key is the switch the topic stands
    for (Goals, LinkedIn outreach, ...), or None for the core topics of ``ALWAYS_ON_TOOLS``. A switch with one or two tools
    is listed in the core topic it extends (``_TOPIC_HOME``). A delete tool of the core joins the topic of its
    create/update/list sibling (bublex_delete_note -> Notes); other tools that are only behind the maintenance switch
    are "Data and maintenance"."""
    own = _always_on_topic(name)
    if own:
        return own, None
    flags = tool_features().get(name, ())
    feature = next((f for f in flags if f not in _NOT_A_TOPIC), None)
    if feature in _TOPIC_HOME:
        return _TOPIC_HOME[feature], None
    if feature:
        return labels.get(feature, feature), feature
    short = name[len("bublex_"):] if name.startswith("bublex_") else name
    if short.startswith("delete_"):
        obj = short[len("delete_"):]
        for sibling in (f"create_{obj}", f"update_{obj}", f"list_{obj}s", f"list_{obj}"):
            topic = _always_on_topic(f"bublex_{sibling}")
            if topic:
                return topic, None
    if flags == ("ai",):
        return _TOPIC_HOME["ai"], None
    return MAINTENANCE_TOPIC, None


# --------------------------------------------------------------------------- hand-picked tools (Settings → MCP → Tools)
#
# The user can turn single tools off on top of the switches. Only the tools turned off are stored, so a tool added by a
# later version is offered until the user turns it off too, and "Reset to default" just forgets the rows.
# They live in the table of the feature switches (``feature_flags``, migration 0002) as rows ``mcp_tool_off:<tool>``
# with ``enabled = 0``: no database change, and the choice travels with the database (backup, restore, starter).
# ``app.features`` reads only the keys of its own registry, so these rows never show up as a switch.

TOOL_OFF_PREFIX = "mcp_tool_off:"

# Tools that cannot be turned off by hand. bublex_find turns a name into an id: almost every other tool needs an id, so
# an assistant without it cannot reach an account, person or note by name. bublex_get_sponsorship tells an assistant
# why creating a note is refused at the free note limit; like every plan tool it is never behind a switch (CLAUDE.md
# section 9). A feature switch still decides as before (neither is behind one).
REQUIRED_TOOLS = ("bublex_find", "bublex_get_sponsorship")


class ToolSelectionError(ValueError):
    pass


def deselected_tools(db: Session) -> Set[str]:
    """The tools the user turned off by hand (empty when the table is missing, like the switches)."""
    from sqlalchemy import text

    try:
        rows = db.execute(
            text("SELECT key FROM feature_flags WHERE key LIKE :prefix AND enabled = 0"), {"prefix": TOOL_OFF_PREFIX + "%"}
        ).all()
    except Exception:  # table not created yet (migration pending)
        db.rollback()
        return set()
    return {key[len(TOOL_OFF_PREFIX):] for (key,) in rows}


def set_deselected_tools(db: Session, names: Sequence[str]) -> List[str]:
    """Replace the tools turned off by hand with ``names`` (an empty list restores the default: every tool offered).
    Raises ToolSelectionError for an unknown tool or a tool of ``REQUIRED_TOOLS``. Old synaptik_* names are accepted."""
    from sqlalchemy import text

    from app import branding
    from app.api.mcp import TOOLS

    known = {t["name"] for t in TOOLS}
    wanted = sorted({branding.canonical_tool_name(str(n)) for n in names})
    unknown = [n for n in wanted if n not in known]
    if unknown:
        raise ToolSelectionError(f"Unknown tool: {', '.join(unknown)}")
    required = [n for n in wanted if n in REQUIRED_TOOLS]
    if required:
        raise ToolSelectionError(f"Every assistant needs {', '.join(required)}; it cannot be turned off.")
    db.execute(text("DELETE FROM feature_flags WHERE key LIKE :prefix"), {"prefix": TOOL_OFF_PREFIX + "%"})
    for name in wanted:
        db.execute(text("INSERT INTO feature_flags (key, enabled) VALUES (:key, 0)"), {"key": TOOL_OFF_PREFIX + name})
    db.commit()
    return wanted


def deselected_message(name: str) -> str:
    return (f"{name} is turned off in Settings → MCP → Tools, so it is not offered to assistants. "
            "Turn it on there to use it.")


# --------------------------------------------------------------------------- presets (Settings → MCP → Tools)
#
# A preset sets the hand-made choice to exactly one toolset, the same definitions a connection asks for with
# ``?toolset=`` (``mcp_common.toolset_names``), plus ``REQUIRED_TOOLS``. Nothing extra is stored: the active preset is
# read off the choice (``active_preset``), and any other choice is "custom". Feature switches still decide on top.

PRESETS: Tuple[Tuple[str, str, str], ...] = (
    ("all", "Everything", "Every tool that is switched on."),
    ("core", "Daily work", "Find, read and search, plus creating and editing notes, activities, accounts, contacts and opportunities."),
    ("read", "Read only", "Find, read and search; nothing is changed."),
)
CUSTOM_PRESET = "custom"


class PresetError(ValueError):
    pass


def preset_tools(key: str) -> Set[str]:
    """The tools a preset offers (before the feature switches): its toolset plus the required tools."""
    from app.api import mcp_common
    from app.api.mcp import TOOLS, _tool_kind

    if key not in {k for k, _, _ in PRESETS}:
        raise PresetError(f"Unknown preset '{key}'. Use one of: {', '.join(k for k, _, _ in PRESETS)}.")
    return set(mcp_common.toolset_names(key, TOOLS, _tool_kind)) | set(REQUIRED_TOOLS)


def preset_off(key: str) -> List[str]:
    """What ``set_deselected_tools`` stores for a preset: every known tool outside it."""
    from app.api.mcp import TOOLS

    keep = preset_tools(key)
    return sorted(t["name"] for t in TOOLS if t["name"] not in keep)


def active_preset(off: Sequence[str]) -> str:
    """The preset whose choice equals ``off`` (the tools turned off by hand), or ``custom``."""
    wanted = set(off)
    for key, _, _ in PRESETS:
        if set(preset_off(key)) == wanted:
            return key
    return CUSTOM_PRESET


def presets() -> List[Dict[str, object]]:
    """Every preset with its tools (sorted), for Settings → MCP → Tools."""
    return [{"key": key, "label": label, "description": text, "tools": sorted(preset_tools(key))}
            for key, label, text in PRESETS]
