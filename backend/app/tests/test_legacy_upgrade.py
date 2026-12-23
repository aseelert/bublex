"""Upgrade of a real database from before today's migrations (fixtures/legacy_db_2026-09-28.sql).

Runs scripts/init_db.py in subprocesses because the app binds one SQLite engine per
process, so each scenario needs its own.
"""
import json
import os
import sqlite3
import subprocess
import sys

BACKEND = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "legacy_db_2026-09-28.sql")
OLD_QUICK_PROMPT = "What are the key highlights and achievements?"


def _init(db_path):
    return subprocess.run(
        [sys.executable, os.path.join(BACKEND, "scripts", "init_db.py"), "--db", str(db_path)],
        capture_output=True, text=True, cwd=BACKEND,
    )


def _schema(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return {
            table: sorted(row[1] for row in conn.execute(f"PRAGMA table_info({table})"))
            # SQLite's own tables (sqlite_stat1 from PRAGMA optimize, sqlite_sequence) differ between SQLite versions
            for (table,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        }
    finally:
        conn.close()


PERFORMANCE_INDEXES = {
    "ix_notes_account_archived_position": ("notes", ["account_id", "is_archived", "position"]),
    "ix_note_assignments_person_id": ("note_assignments", ["person_id"]),
    "ix_note_tags_tag_name": ("note_tags", ["tag_name"]),
    "ix_note_customers_customer_id": ("note_customers", ["customer_id"]),
    "ix_action_item_persons_person_id": ("action_item_persons", ["person_id"]),
    "ix_action_item_notes_note_id": ("action_item_notes", ["note_id"]),
    "ix_action_item_customers_customer_id": ("action_item_customers", ["customer_id"]),
}


def _performance_indexes(db_path):
    conn = sqlite3.connect(db_path)
    try:
        found = {}
        for name, (table, _columns) in PERFORMANCE_INDEXES.items():
            columns = [row[2] for row in conn.execute(f"PRAGMA index_info({name})")]
            found[name] = (table, columns)
        return found
    finally:
        conn.close()


def _legacy_db(tmp_path, edit=None, extra_sql=""):
    """The fixture database; ``edit`` may rewrite the SQL, ``extra_sql`` runs after it."""
    path = tmp_path / "legacy.db"
    conn = sqlite3.connect(path)
    with open(FIXTURE) as handle:
        sql = handle.read()
    conn.executescript(edit(sql) if edit else sql)
    if extra_sql:
        conn.executescript(extra_sql)
    conn.close()
    return path


def test_legacy_database_upgrades_to_the_fresh_schema_and_keeps_data(tmp_path):
    legacy = _legacy_db(tmp_path)
    before = _schema(legacy)
    assert "schema_migrations" not in before and "feature_flags" not in before

    result = _init(legacy)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "State: ok" in result.stdout

    fresh = tmp_path / "fresh.db"
    assert _init(fresh).returncode == 0
    assert _schema(legacy) == _schema(fresh)
    # the performance indexes (0016) exist on the upgraded database exactly as on a fresh install
    assert _performance_indexes(legacy) == PERFORMANCE_INDEXES == _performance_indexes(fresh)

    conn = sqlite3.connect(legacy)
    try:
        assert conn.execute("SELECT name FROM accounts").fetchall() == [("Legacy Customer",)]
        assert conn.execute("SELECT title, content FROM notes").fetchall() == [("Legacy note", "written before the upgrade")]
        assert conn.execute("SELECT name FROM persons").fetchall() == [("Legacy Person",)]
        person_columns = {row[1] for row in conn.execute("PRAGMA table_info(persons)")}
        assert {"title", "email", "phone", "address"} <= person_columns
        # background-indexing columns exist; the legacy note is "never tracked" until the sweep/reindex
        note_columns = {row[1] for row in conn.execute("PRAGMA table_info(notes)")}
        assert {"embedding_status", "embedding_error", "embedding_indexed_at", "embedding_model"} <= note_columns
        assert conn.execute("SELECT embedding_status, embedding_model FROM notes").fetchall() == [(None, None)]
        assert conn.execute("SELECT count(*) FROM person_accounts").fetchone()[0] == 1
        applied = [r[0] for r in conn.execute("SELECT id FROM schema_migrations WHERE status = 'applied' ORDER BY id")]
        assert applied[0] == "0001_baseline_schema" and "0007_manager_report_quick_prompts" in applied and "0014_note_embedding_status" in applied
        assert "0016_performance_indexes" in applied
        # encrypted backups (0019): the new column exists and existing installs keep writing plain backups
        assert "0019_backup_encryption" in applied
        assert "encrypt_backups" in {row[1] for row in conn.execute("PRAGMA table_info(backup_settings)")}
        assert conn.execute("SELECT count(*) FROM backup_settings WHERE encrypt_backups != 0").fetchone()[0] == 0
        assert "0012_orphan_cleanup" in applied and "0017_email_capture" in applied
        assert "0020_calendar_imports" in applied
        # Today digest (0022): the dismissals table and the three thresholds exist and start with the defaults
        assert "0022_notification_state" in applied
        assert conn.execute("SELECT count(*) FROM notification_states").fetchone()[0] == 0
        assert {"stale_account_days", "stale_opportunity_days", "due_soon_days"} <= {row[1] for row in conn.execute("PRAGMA table_info(activity_settings)")}
        conn.execute("INSERT INTO activity_settings (id, auto_archive_enabled, auto_archive_days, auto_archive_include_cancelled) VALUES (1, 1, 90, 0)")
        assert conn.execute("SELECT stale_account_days, stale_opportunity_days, due_soon_days FROM activity_settings").fetchone() == (30, 14, 7)
        conn.execute("DELETE FROM activity_settings")
        assert conn.execute("SELECT count(*) FROM email_captures").fetchone()[0] == 0
        assert "0018_saved_views" in applied
        # MCP token (0021): the table exists and stays empty until the token is first needed
        assert "0021_mcp_token" in applied
        assert conn.execute("SELECT count(*) FROM mcp_settings").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM saved_views").fetchone()[0] == 0
        # account export/import (0024): the audit table exists, empty, and no existing table was altered
        assert "0024_account_export_import" in applied
        assert conn.execute("SELECT count(*) FROM account_imports").fetchone()[0] == 0
        assert {"bundle_id", "account_id", "mode", "imported_at", "source_json", "counts_json", "audit_note_id"} == {
            row[1] for row in conn.execute("PRAGMA table_info(account_imports)")
        } - {"id"}
        # archive and restore (0028): archived_at exists on the four entities and every existing row stays active
        assert "0028_archive_entities" in applied
        for table in ("accounts", "persons", "customers", "clusters"):
            assert "archived_at" in {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
            assert conn.execute(f"SELECT count(*) FROM {table} WHERE archived_at IS NOT NULL").fetchone()[0] == 0
        # Recently deleted (0040): the column exists and no existing note is in it
        assert "0040_note_deleted_at" in applied
        assert conn.execute("SELECT count(*) FROM notes WHERE deleted_at IS NOT NULL").fetchone()[0] == 0
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        assert "0013_notes_fts" in applied
        # the FTS index was backfilled from the pre-existing note and stays in sync via triggers
        assert conn.execute("SELECT rowid FROM notes_fts WHERE notes_fts MATCH '\"upgrade\"'").fetchall() == [(1,)]
        conn.execute("INSERT INTO notes (account_id, title, content, meeting_type, is_archived, is_sensitive) VALUES (1, 'Datenbankmigration', 'x', 'internal', 0, 0)")
        conn.execute("INSERT INTO note_tags (note_id, tag_name) VALUES (last_insert_rowid(), 'nimbus.data')")
        assert conn.execute("SELECT count(*) FROM notes_fts WHERE notes_fts MATCH '\"migration\"'").fetchone()[0] == 1
        assert conn.execute("SELECT count(*) FROM notes_fts WHERE notes_fts MATCH '\"nimbus.data\"'").fetchone()[0] == 1
    finally:
        conn.close()
    # the original was copied before it was changed
    backups = os.listdir(tmp_path / "migration-backups")
    assert len(backups) == 1 and backups[0].startswith("legacy.pre-migration-")


def test_unedited_quick_prompts_are_upgraded_but_edited_ones_are_kept(tmp_path):
    upgraded = _legacy_db(tmp_path)
    conn = sqlite3.connect(upgraded)
    assert conn.execute("SELECT manager_report_quick_prompts FROM ai_settings").fetchone()[0].startswith(OLD_QUICK_PROMPT)
    conn.close()
    assert _init(upgraded).returncode == 0
    conn = sqlite3.connect(upgraded)
    assert "{accounts}" in conn.execute("SELECT manager_report_quick_prompts FROM ai_settings").fetchone()[0]
    conn.close()

    edited_dir = tmp_path / "edited"
    edited_dir.mkdir()
    edited = _legacy_db(edited_dir)
    conn = sqlite3.connect(edited)
    conn.execute("UPDATE ai_settings SET manager_report_quick_prompts = 'My own question'")
    conn.commit()
    conn.close()
    assert _init(edited).returncode == 0
    conn = sqlite3.connect(edited)
    assert conn.execute("SELECT manager_report_quick_prompts FROM ai_settings").fetchone()[0] == "My own question"
    conn.close()


def test_opportunity_json_is_copied_into_the_opportunities_table(tmp_path):
    legacy = _legacy_db(tmp_path)
    entries = [
        {"title": "Renewal", "link": "https://acme.lightning.force.com/lightning/r/Opportunity/006gR000006VfcvQAC/view",
         "note_ids": [1, 77], "stage": "propose", "amount": 25000, "currency": "EUR", "last_checked": "2026-09-30"},
        {"title": "Box folder", "link": "https://app.box.com/folder/1", "archived": True},
    ]
    conn = sqlite3.connect(legacy)
    conn.execute("UPDATE accounts SET salesforce_opportunities = ?", (json.dumps(entries),))
    conn.commit()
    conn.close()

    assert _init(legacy).returncode == 0
    conn = sqlite3.connect(legacy)
    try:
        rows = conn.execute(
            "SELECT id, account_id, title, position, archived, stage, amount, currency, last_checked, sf_id"
            " FROM opportunities ORDER BY position"
        ).fetchall()
        assert [(r[1], r[2], r[3], r[4]) for r in rows] == [(1, "Renewal", 0, 0), (1, "Box folder", 1, 1)]
        assert rows[0][5:] == ("propose", 25000.0, "EUR", "2026-09-30", "006gR000006VfcvQAC")
        # note 1 exists and is linked; 77 was a stale reference and is not
        assert conn.execute("SELECT opportunity_id, note_id FROM opportunity_notes").fetchall() == [(rows[0][0], 1)]
        assert conn.execute("SELECT count(*) FROM opportunity_action_items").fetchone()[0] == 0
        # the JSON column is kept untouched as a rollback copy
        assert json.loads(conn.execute("SELECT salesforce_opportunities FROM accounts").fetchone()[0]) == entries
        assert "0011_opportunities_table" in [r[0] for r in conn.execute("SELECT id FROM schema_migrations WHERE status = 'applied'")]
    finally:
        conn.close()

    assert _init(legacy).returncode == 0  # a second run copies nothing again
    conn = sqlite3.connect(legacy)
    assert conn.execute("SELECT count(*) FROM opportunities").fetchone()[0] == 2
    conn.close()


def test_init_db_seeds_system_templates_and_is_idempotent_on_a_new_path(tmp_path):
    path = tmp_path / "new.db"
    assert _init(path).returncode == 0
    conn = sqlite3.connect(path)
    templates = conn.execute("SELECT name, default_tags, is_system FROM note_templates").fetchall()
    assert templates and all(row[2] == 1 for row in templates)
    assert isinstance(json.loads(templates[0][1]), list)
    conn.close()
    assert not (tmp_path / "migration-backups").exists()  # empty fresh database: nothing worth backing up

    assert _init(path).returncode == 0
    conn = sqlite3.connect(path)
    assert conn.execute("SELECT count(*) FROM note_templates").fetchone()[0] == len(templates)
    triggers = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'trigger'")}
    assert {"notes_fts_ai", "notes_fts_au", "notes_fts_ad", "note_tags_fts_ai", "note_tags_fts_ad", "note_tags_fts_au"} <= triggers
    conn.close()


def test_existing_activities_and_templates_stay_active_after_the_archive_migration(tmp_path):
    legacy = _legacy_db(tmp_path)
    conn = sqlite3.connect(legacy)
    account_id = conn.execute("SELECT id FROM accounts").fetchone()[0]
    conn.execute(
        "INSERT INTO action_items (account_id, title, status, position) VALUES (?, 'Old activity', 'completed', 0)",
        (account_id,),
    )
    conn.execute(
        "INSERT INTO recurring_action_items (account_id, title, recurrence_pattern, is_active, next_generation_date)"
        " VALUES (?, 'Old template', 'WEEKLY', 1, '2026-01-01')",
        (account_id,),
    )
    conn.commit()
    conn.close()
    assert "is_archived" not in _schema(legacy)["action_items"]

    assert _init(legacy).returncode == 0
    assert _init(legacy).returncode == 0  # idempotent
    schema = _schema(legacy)
    assert {"is_archived", "archived_at"} <= set(schema["action_items"])
    assert {"due_time", "due_end_time"} <= set(schema["action_items"])  # 0023: optional activity times
    assert "include_in_calendar" in schema["action_items"]  # 0025: calendar toggle
    assert "is_archived" in schema["recurring_action_items"]

    conn = sqlite3.connect(legacy)
    try:
        assert conn.execute("SELECT title, status, is_archived, archived_at FROM action_items").fetchall() == [("Old activity", "completed", 0, None)]
        assert conn.execute("SELECT due_time, due_end_time FROM action_items").fetchall() == [(None, None)]  # nothing backfilled
        assert conn.execute("SELECT include_in_calendar FROM action_items").fetchall() == [(1,)]  # existing activities stay in the calendar
        assert conn.execute("SELECT title, is_archived FROM recurring_action_items").fetchall() == [("Old template", 0)]
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0009_archive_activities'").fetchone() == ("applied",)
    finally:
        conn.close()


def test_account_health_settings_columns_are_added_empty_and_idempotent(tmp_path):
    legacy = _legacy_db(tmp_path)
    assert "health_cadence_days" not in _schema(legacy)["accounts"]
    assert _init(legacy).returncode == 0
    assert _init(legacy).returncode == 0  # idempotent
    columns = {"health_cadence_days", "health_snooze_until", "health_override_level", "health_override_until", "health_note"}  # 0029
    assert columns <= set(_schema(legacy)["accounts"])
    conn = sqlite3.connect(legacy)
    try:
        # nothing is backfilled: NULL means automatic, so no account changes colour
        assert conn.execute("SELECT count(*) FROM accounts WHERE health_cadence_days IS NOT NULL OR health_snooze_until IS NOT NULL "
                            "OR health_override_level IS NOT NULL OR health_override_until IS NOT NULL OR health_note IS NOT NULL").fetchone() == (0,)
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0029_account_health_settings'").fetchone() == ("applied",)
    finally:
        conn.close()


def test_personal_account_columns_are_added_false_and_idempotent(tmp_path):
    legacy = _legacy_db(tmp_path)
    assert "is_personal" not in _schema(legacy)["accounts"]
    assert _init(legacy).returncode == 0
    assert _init(legacy).returncode == 0  # idempotent
    assert "is_personal" in _schema(legacy)["accounts"]  # 0030
    assert "hide_personal_accounts" in _schema(legacy)["user_preferences"]
    conn = sqlite3.connect(legacy)
    try:
        # nothing is backfilled: every existing account stays a normal (non-personal) account
        assert conn.execute("SELECT count(*) FROM accounts WHERE is_personal IS NOT 0").fetchone() == (0,)
        assert conn.execute("SELECT count(*) FROM user_preferences WHERE hide_personal_accounts IS NOT 0").fetchone() == (0,)
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0030_personal_accounts'").fetchone() == ("applied",)
    finally:
        conn.close()


def test_attachment_storage_columns_are_added_empty_and_idempotent(tmp_path):
    legacy = _legacy_db(tmp_path)
    assert "storage_path" not in _schema(legacy)["note_images"]
    assert _init(legacy).returncode == 0
    assert _init(legacy).returncode == 0  # idempotent
    assert "storage_path" in _schema(legacy)["note_images"]  # 0031
    assert {"attachment_storage", "attachment_folder"} <= set(_schema(legacy)["backup_settings"])
    conn = sqlite3.connect(legacy)
    try:
        # nothing is moved or backfilled: every attachment stays in the database
        assert conn.execute("SELECT count(*) FROM note_images WHERE storage_path IS NOT NULL").fetchone() == (0,)
        assert conn.execute("SELECT count(*) FROM backup_settings WHERE attachment_storage IS NOT NULL OR attachment_folder IS NOT NULL").fetchone() == (0,)
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0031_attachment_storage'").fetchone() == ("applied",)
    finally:
        conn.close()


def test_entity_events_table_is_added_empty_and_idempotent(tmp_path):
    legacy = _legacy_db(tmp_path)
    assert "entity_events" not in _schema(legacy)
    assert _init(legacy).returncode == 0
    assert _init(legacy).returncode == 0  # idempotent
    assert {"entity_type", "entity_id", "account_id", "label", "action", "changed_fields", "source", "created_at"} <= set(_schema(legacy)["entity_events"])  # 0034
    conn = sqlite3.connect(legacy)
    try:
        # no backfill: the history starts when the migration has run
        assert conn.execute("SELECT count(*) FROM entity_events").fetchone() == (0,)
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0034_entity_events'").fetchone() == ("applied",)
    finally:
        conn.close()


def test_goals_tables_are_added_empty_and_idempotent(tmp_path):
    legacy = _legacy_db(tmp_path)
    assert "goals" not in _schema(legacy)
    assert _init(legacy).returncode == 0
    assert _init(legacy).returncode == 0  # idempotent
    schema = _schema(legacy)
    assert {"title", "goal_text", "year", "status", "position", "is_archived", "archived_at"} <= set(schema["goals"])  # 0035
    assert {"goal_id", "title", "description", "achieved_on", "note_id", "state", "source", "score", "is_archived"} <= set(schema["goal_achievements"])
    assert {"goal_tool_url", "goal_tool_label"} <= set(schema["user_preferences"])
    assert "group_id" in schema["goals"] and {"year", "name", "position"} <= set(schema["goal_groups"])  # 0036
    assert "action_item_id" in schema["goal_achievements"]  # 0037
    assert {"year", "status", "stage", "summary_md", "plan_json", "scan"} <= set(schema["goal_review_runs"])  # 0038
    assert {"achievement_id", "note_id", "action_item_id"} <= set(schema["goal_achievement_sources"])
    conn = sqlite3.connect(legacy)
    try:
        assert conn.execute("SELECT count(*) FROM goals").fetchone() == (0,)
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0035_goals'").fetchone() == ("applied",)
    finally:
        conn.close()


# Old databases were written with SQLite's foreign keys unenforced. The app now enforces
# them, so the upgrade must (a) keep child rows when it rebuilds a parent table and
# (b) repair rows that already point at nothing, without failing.

_OLD_PERSONS = "role_type VARCHAR NOT NULL, "  # pre-roles shape: forces the persons table rebuild
_OLD_RECURRING = """
DROP TABLE recurring_action_items;
CREATE TABLE recurring_action_items (
    id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL, title VARCHAR NOT NULL, recurrence_pattern VARCHAR NOT NULL,
    recurrence_day_of_week INTEGER, start_date DATE, next_due_date DATE, is_active BOOLEAN,
    FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE);
INSERT INTO recurring_action_items VALUES (1, 1, 'Weekly sync', 'weekly', 2, '2026-10-01', '2026-11-02', 1);
INSERT INTO action_items (id, account_id, title, status, parent_recurring_id) VALUES (1, 1, 'Generated', 'OPEN', 1);
INSERT INTO note_assignments VALUES (1, 1);
"""


def test_sponsor_state_records_the_existing_notes_once_and_zero_on_a_fresh_install(tmp_path):
    legacy = _legacy_db(tmp_path)
    assert "sponsor_state" not in _schema(legacy)
    conn = sqlite3.connect(legacy)
    notes_before = conn.execute("SELECT count(*) FROM notes").fetchone()[0]
    conn.close()
    assert _init(legacy).returncode == 0
    assert {"key", "value"} <= set(_schema(legacy)["sponsor_state"])  # 0039
    conn = sqlite3.connect(legacy)
    try:
        # the true value is known: the notes the database holds when the free note limit arrives
        assert conn.execute("SELECT value FROM sponsor_state WHERE key = 'grandfathered_notes'").fetchone() == (str(notes_before),)
        conn.execute("INSERT INTO notes (account_id, title, content, meeting_type, is_archived, is_sensitive) VALUES (1, 'Later note', 'x', 'internal', 0, 0)")
        conn.commit()
    finally:
        conn.close()
    assert _init(legacy).returncode == 0  # idempotent: the recorded number is never overwritten
    conn = sqlite3.connect(legacy)
    try:
        assert conn.execute("SELECT value FROM sponsor_state WHERE key = 'grandfathered_notes'").fetchone() == (str(notes_before),)
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0039_sponsor_state'").fetchone() == ("applied",)
    finally:
        conn.close()
    fresh = tmp_path / "fresh.db"
    assert _init(fresh).returncode == 0
    conn = sqlite3.connect(fresh)
    try:
        assert conn.execute("SELECT value FROM sponsor_state WHERE key = 'grandfathered_notes'").fetchone() == ("0",)
    finally:
        conn.close()


def test_table_rebuilds_during_upgrade_do_not_cascade_into_child_rows(tmp_path):
    def old_persons(sql):
        head, tail = sql.split("CREATE TABLE persons (", 1)
        tail = tail.replace("role_type VARCHAR, ", _OLD_PERSONS, 1)
        return head + "CREATE TABLE persons (" + tail.replace("INSERT INTO persons VALUES(1,'Legacy Person',NULL", "INSERT INTO persons VALUES(1,'Legacy Person','Architect'", 1)

    legacy = _legacy_db(tmp_path, edit=old_persons, extra_sql=_OLD_RECURRING)
    conn = sqlite3.connect(legacy)
    assert conn.execute("SELECT count(*) FROM pragma_table_info('persons') WHERE name = 'role_type' AND \"notnull\" = 1").fetchone()[0] == 1
    conn.close()

    result = _init(legacy)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "State: ok" in result.stdout

    conn = sqlite3.connect(legacy)
    try:
        assert conn.execute("SELECT count(*) FROM pragma_table_info('persons') WHERE name = 'role_type' AND \"notnull\" = 1").fetchone()[0] == 0  # rebuilt
        assert conn.execute("SELECT count(*) FROM person_accounts").fetchone()[0] == 1
        assert conn.execute("SELECT count(*) FROM note_assignments").fetchone()[0] == 1
        assert conn.execute("SELECT title, recurrence_day FROM recurring_action_items").fetchall() == [("Weekly sync", 2)]  # rebuilt
        assert conn.execute("SELECT parent_recurring_id FROM action_items WHERE id = 1").fetchone()[0] == 1  # not SET NULL by the DROP
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    finally:
        conn.close()


def test_upgrade_repairs_existing_orphans_and_never_fails_on_them(tmp_path):
    legacy = _legacy_db(tmp_path, extra_sql="""
        INSERT INTO person_accounts VALUES (1, 9001);
        INSERT INTO person_accounts VALUES (8001, 1);
        INSERT INTO notes VALUES (50, 9002, 'Orphan note', 'x', NULL, 0, 'internal', 0, 0, 0, NULL, NULL, NULL, '2026-10-07', '2026-10-07');
        INSERT INTO note_images (id, note_id, filename, mime_type, data) VALUES ('img-1', 7001, 'a.png', 'image/png', x'00');
        INSERT INTO action_items (id, account_id, title, status, parent_recurring_id) VALUES (2, 1, 'Keeps its account', 'OPEN', 6001);
    """)
    result = _init(legacy)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "State: ok" in result.stdout

    conn = sqlite3.connect(legacy)
    try:
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        assert conn.execute("SELECT count(*) FROM person_accounts").fetchone()[0] == 1  # only the valid (1, 1) row
        assert conn.execute("SELECT count(*) FROM notes WHERE id = 50").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM note_images").fetchone()[0] == 0
        assert conn.execute("SELECT parent_recurring_id FROM action_items WHERE id = 2").fetchone() == (None,)
        # real data is untouched
        assert conn.execute("SELECT title FROM notes").fetchall() == [("Legacy note",)]
        assert conn.execute("SELECT name FROM persons").fetchall() == [("Legacy Person",)]
    finally:
        conn.close()
    assert _init(legacy).returncode == 0  # a second start is a no-op


def test_existing_completed_activities_get_a_completion_date_after_the_auto_archive_migration(tmp_path):
    legacy = _legacy_db(tmp_path)
    conn = sqlite3.connect(legacy)
    account_id = conn.execute("SELECT id FROM accounts").fetchone()[0]
    conn.execute(
        "INSERT INTO action_items (account_id, title, status, position, updated_at) VALUES (?, 'Finished long ago', 'completed', 0, '2026-03-01 09:00:00')",
        (account_id,),
    )
    conn.execute(
        "INSERT INTO action_items (account_id, title, status, position, updated_at) VALUES (?, 'Still open', 'open', 1, '2026-03-02 09:00:00')",
        (account_id,),
    )
    conn.commit()
    conn.close()
    assert "completed_at" not in _schema(legacy)["action_items"]

    assert _init(legacy).returncode == 0
    assert _init(legacy).returncode == 0  # idempotent
    schema = _schema(legacy)
    assert {"completed_at", "archived_by", "auto_archive_exempt"} <= set(schema["action_items"])
    assert "auto_archive_enabled" in schema["activity_settings"]

    conn = sqlite3.connect(legacy)
    try:
        rows = conn.execute("SELECT title, completed_at, archived_by, auto_archive_exempt, is_archived FROM action_items ORDER BY id").fetchall()
        # completed rows take updated_at as the best available completion date; the migration archives nothing
        assert rows == [("Finished long ago", "2026-03-01 09:00:00", None, 0, 0), ("Still open", None, None, 0, 0)]
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0010_auto_archive_activities'").fetchone() == ("applied",)
    finally:
        conn.close()


def test_neutral_product_names_migration_keeps_user_edits():
    """0032: a row equal to the old shipped default gets the new one; an edited row is left alone; a second run changes nothing."""
    from sqlalchemy import create_engine, text

    from app.migrations.scripts import m0032_neutral_product_names as mig
    from app.models import ai_settings as m

    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE ai_settings (id INTEGER PRIMARY KEY, title_prompt_en TEXT, linkedin_outreach_products TEXT)"))
        conn.execute(text("INSERT INTO ai_settings VALUES (1, :t, :p), (2, 'my own title prompt', :p)"),
                     {"t": mig.OLD_DEFAULTS["title_prompt_en"], "p": mig.OLD_DEFAULTS["linkedin_outreach_products"]})
        mig.up(conn)
        mig.up(conn)
        rows = conn.execute(text("SELECT title_prompt_en, linkedin_outreach_products FROM ai_settings ORDER BY id")).fetchall()
    assert rows[0] == (m.DEFAULT_TITLE_PROMPT_EN, m.DEFAULT_LINKEDIN_OUTREACH_PRODUCTS)
    assert rows[1] == ("my own title prompt", m.DEFAULT_LINKEDIN_OUTREACH_PRODUCTS)
    assert "watsonx" in mig.OLD_DEFAULTS["linkedin_outreach_products"] and "watsonx" not in m.DEFAULT_LINKEDIN_OUTREACH_PRODUCTS


PERF_INDEXES_0033 = {
    "ix_opportunities_stage": ("opportunities", ["stage"]),
    "ix_opportunities_archived_stage": ("opportunities", ["archived", "stage"]),
    "ix_opportunities_last_checked": ("opportunities", ["last_checked"]),
    "ix_customers_email": ("customers", ["email"]),
    "ix_action_items_status_archived_due": ("action_items", ["status", "is_archived", "due_date"]),
}


def _indexes_0033(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return {
            name: (table, [row[2] for row in conn.execute(f"PRAGMA index_info({name})")])
            for name, (table, _cols) in PERF_INDEXES_0033.items()
        }
    finally:
        conn.close()


def test_perf_indexes_0033_exist_on_upgrade_and_fresh_install_and_are_idempotent(tmp_path):
    legacy = _legacy_db(tmp_path)
    assert _indexes_0033(legacy)["ix_customers_email"][1] == []  # not there before the upgrade
    assert _init(legacy).returncode == 0
    assert _init(legacy).returncode == 0  # idempotent
    fresh = tmp_path / "fresh.db"
    assert _init(fresh).returncode == 0
    assert _indexes_0033(legacy) == PERF_INDEXES_0033 == _indexes_0033(fresh)
    conn = sqlite3.connect(legacy)
    try:
        assert conn.execute("SELECT status FROM schema_migrations WHERE id = '0033_perf_indexes'").fetchone() == ("applied",)
    finally:
        conn.close()
