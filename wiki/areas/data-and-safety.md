# Data safety, migrations and sponsorship

**Migrations.** Schema changes are numbered, idempotent scripts in [scripts/](../../backend/app/migrations/scripts/m0001_baseline_schema.py), listed in [registry.py](../../backend/app/migrations/registry.py) and applied at start by [runner.py](../../backend/app/migrations/runner.py), which snapshots the database first and records each run in `schema_migrations`. Do not add new `_ensure_*` functions to [database.py](../../backend/app/database.py). Admin view: [admin.py](../../backend/app/api/admin.py).

**Feature flags.** [features.py](../../backend/app/features.py) declares each flag (default, `requires_db`, issue); admin overrides live in `feature_flags`.

**Backups.** [db_backup.py](../../backend/app/db_backup.py), [backup_service.py](../../backend/app/services/backup_service.py), [restore_service.py](../../backend/app/services/restore_service.py), [backup_settings.py](../../backend/app/api/backup_settings.py), optional encryption in [backup_crypto.py](../../backend/app/backup_crypto.py).

**Archive and history.** [archive_service.py](../../backend/app/services/archive_service.py), [auto_archive.py](../../backend/app/services/auto_archive.py), [entity_history.py](../../backend/app/services/entity_history.py), [entity_event.py](../../backend/app/models/entity_event.py). Automatic changes must be reversible.

**Login.** [auth.py](../../backend/app/api/auth.py), [auth_service.py](../../backend/app/services/auth_service.py) (password, TOTP). Request limits: [request_guard.py](../../backend/app/middleware/request_guard.py).

**Sponsorship guardrail.** Without a sponsor token a database holds 150 notes (archived count); over it only note creation is refused (HTTP 402 `note_limit`). The logic is in [sponsor.py](../../backend/app/sponsor.py) and the check in [note.py](../../backend/app/models/note.py); state in [sponsor_state.py](../../backend/app/models/sponsor_state.py) (migration 0039). Never weaken it; see [CLAUDE.md](../../CLAUDE.md) section 9.

**Containers.** [container.py](../../backend/app/container.py) checks storage, pins backup and Ollama paths; [tls.py](../../backend/app/tls.py) adds HTTPS.

## Sources
- backend/app/migrations/registry.py
- backend/app/migrations/runner.py
- backend/app/migrations/scripts/m0001_baseline_schema.py
- backend/app/database.py
- backend/app/api/admin.py
- backend/app/features.py
- backend/app/db_backup.py
- backend/app/services/backup_service.py
- backend/app/services/restore_service.py
- backend/app/api/backup_settings.py
- backend/app/backup_crypto.py
- backend/app/services/archive_service.py
- backend/app/services/auto_archive.py
- backend/app/services/entity_history.py
- backend/app/models/entity_event.py
- backend/app/api/auth.py
- backend/app/services/auth_service.py
- backend/app/middleware/request_guard.py
- backend/app/sponsor.py
- backend/app/models/note.py
- backend/app/models/sponsor_state.py
- backend/app/container.py
- backend/app/tls.py
- CLAUDE.md
