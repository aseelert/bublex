# Ways in

**HTTP.** [main.py](../backend/app/main.py) registers every router under `/api/v1` (a few carry their own `/api/...` prefix). Each file in `backend/app/api/` is one resource, e.g. [notes.py](../backend/app/api/notes.py), [accounts.py](../backend/app/api/accounts.py), [search.py](../backend/app/api/search.py).

**MCP.** `/mcp` is served by [mcp.py](../backend/app/api/mcp.py); see [MCP server](areas/mcp.md).

**Scheduled jobs** (scheduler loop in [main.py](../backend/app/main.py)):

| When | Job |
|---|---|
| daily at `BACKUP_TIME` | database backup |
| every 4 hours | log cleanup |
| daily 06:00 | recurring action items |
| daily at `AUTO_ARCHIVE_TIME` | auto-archive, history prune |
| every 5 minutes | e-mail watcher |
| every 15 minutes | personal sources sync |
| every 6 hours | sponsor token refresh |

**Command line.**
- [bublex.sh](../scripts/bublex.sh): `setup`, `start`, `stop`, `restart`, `status`, `logs`, `doctor`, `open`, `reset-password`, `update`.
- [container.py](../backend/app/container.py): `python -m app.container serve|check|health` in Docker.
- [auth_cli.py](../backend/app/auth_cli.py): password reset.
- `backend/scripts/`: backup, restore, reindex embeddings, init DB.
- `scripts/release/`: upgrade checks and release helpers; `scripts/demo/`: demo instance.

**Frontend.** Routes are in [App.tsx](../frontend/src/App.tsx): `/`, `/home`, `/activity`, `/today`, `/search`, `/statistics`, `/goals`, `/manager-report`, `/wiki`, `/settings`, `/accounts/:id`, `/opportunities`, `/linkedin`.

## Sources
- backend/app/main.py
- backend/app/api/notes.py
- backend/app/api/accounts.py
- backend/app/api/search.py
- backend/app/api/mcp.py
- backend/app/container.py
- backend/app/auth_cli.py
- scripts/bublex.sh
- frontend/src/App.tsx
