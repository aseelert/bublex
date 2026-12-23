"""Ordered list of all migrations shipped with this code version.

To add a migration: create ``scripts/mNNNN_<name>.py`` exposing ``MIGRATION`` and
append it here. Never edit or reorder a migration that has been released; the
Admin UI flags applied scripts whose checksum changed.
"""
from typing import List

from app.migrations.base import Migration
from app.migrations.scripts import m0001_baseline_schema, m0002_feature_flags, m0003_prompt_library, m0004_prompt_assignments, m0005_attachment_marks, m0006_recurring_action_items_schema, m0007_manager_report_quick_prompts, m0008_seed_system_templates, m0009_archive_activities, m0010_auto_archive_activities, m0011_opportunities_table, m0012_orphan_cleanup, m0013_notes_fts, m0014_note_embedding_status, m0015_summary_prompt_related_notes, m0016_performance_indexes, m0017_email_capture, m0018_saved_views, m0019_backup_encryption, m0020_calendar_imports, m0021_mcp_token, m0022_notification_state, m0023_activity_due_time, m0024_account_export_import, m0025_activity_include_in_calendar, m0026_person_contact_fields, m0027_linkedin_outreach, m0028_archive_entities, m0029_account_health_settings, m0030_personal_accounts, m0031_attachment_storage, m0032_neutral_product_names, m0033_perf_indexes, m0034_entity_events, m0035_goals, m0036_goal_groups, m0037_goal_activities, m0038_goal_review, m0039_sponsor_state, m0040_note_deleted_at

MIGRATIONS: List[Migration] = [
    m0001_baseline_schema.MIGRATION,
    m0002_feature_flags.MIGRATION,
    m0003_prompt_library.MIGRATION,
    m0004_prompt_assignments.MIGRATION,
    m0005_attachment_marks.MIGRATION,
    m0006_recurring_action_items_schema.MIGRATION,
    m0007_manager_report_quick_prompts.MIGRATION,
    m0008_seed_system_templates.MIGRATION,
    m0009_archive_activities.MIGRATION,
    m0010_auto_archive_activities.MIGRATION,
    m0011_opportunities_table.MIGRATION,
    m0012_orphan_cleanup.MIGRATION,
    m0013_notes_fts.MIGRATION,
    m0014_note_embedding_status.MIGRATION,
    m0015_summary_prompt_related_notes.MIGRATION,
    m0016_performance_indexes.MIGRATION,
    m0017_email_capture.MIGRATION,
    m0018_saved_views.MIGRATION,
    m0019_backup_encryption.MIGRATION,
    m0020_calendar_imports.MIGRATION,
    m0021_mcp_token.MIGRATION,
    m0022_notification_state.MIGRATION,
    m0023_activity_due_time.MIGRATION,
    m0024_account_export_import.MIGRATION,
    m0025_activity_include_in_calendar.MIGRATION,
    m0026_person_contact_fields.MIGRATION,
    m0027_linkedin_outreach.MIGRATION,
    m0028_archive_entities.MIGRATION,
    m0029_account_health_settings.MIGRATION,
    m0030_personal_accounts.MIGRATION,
    m0031_attachment_storage.MIGRATION,
    m0032_neutral_product_names.MIGRATION,
    m0033_perf_indexes.MIGRATION,
    m0034_entity_events.MIGRATION,
    m0035_goals.MIGRATION,
    m0036_goal_groups.MIGRATION,
    m0037_goal_activities.MIGRATION,
    m0038_goal_review.MIGRATION,
    m0039_sponsor_state.MIGRATION,
    m0040_note_deleted_at.MIGRATION,
]
