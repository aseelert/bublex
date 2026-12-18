"""
Which MCP tools belong to which feature switch
==============================================

A switched-off feature (Settings → Admin → Features) offers no MCP tools: they are left out of ``tools/list``, out of
the AI Bubbler's tool list, and a direct ``tools/call`` answers "switched off". A tool listed here needs every flag
named for it; tools of the core (accounts, notes, activities, people, opportunities, ...) are not tied to a switch.

``FLAGS_WITHOUT_TOOLS`` names the switches that have no MCP tool of their own, with the reason, so that
``test_mcp_features`` notices a new switch that was not decided.
"""
from typing import Dict, List, Optional, Sequence, Set, Tuple

from sqlalchemy.orm import Session


def _names(tools: Sequence[dict]) -> List[str]:
    return [t["name"] for t in tools]


def _build() -> Dict[str, Tuple[str, ...]]:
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
    return out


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
    "accountless_activities": "changes where an activity without account is stored, not which tools exist",
    "prompt_management": "prompt editing in Settings only",
    "transcript_context": "changes what AI Summary reads, no tool",
    "backup_restore": "restoring is not offered over MCP; bublex_list_backups only lists",
    "backup_encryption": "a backup option in Settings only",
    "agent_chat": "the chat button itself; it uses these same tools",
    "update_apply": "updating is not offered over MCP",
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
    from app.features import FEATURES, is_enabled

    return {f.key for f in FEATURES if not is_enabled(db, f.key)}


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


def off_message(flag: str) -> str:
    from app.features import FEATURES

    label = next((f.label for f in FEATURES if f.key == flag), flag)
    return f"{label} is switched off (Settings → Admin → Features), so this tool is not available."
