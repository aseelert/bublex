# Where things live

| Folder | What is in it |
|---|---|
| `backend/app/api/` | REST routers and the MCP tool modules (`mcp*.py`) |
| `backend/app/models/` | SQLAlchemy models, one file per entity |
| `backend/app/schemas/` | Pydantic request/response shapes |
| `backend/app/services/` | Business logic, AI, search, import, backup |
| `backend/app/migrations/` | Numbered migration scripts, registry and runner |
| `backend/app/middleware/` | Request guard, logging, AI switch and scope |
| `backend/app/starter/` | Starter database (`example.db`), plays and skills |
| `backend/app/tests/` | Backend tests |
| `backend/scripts/` | Older one-off and maintenance scripts |
| `frontend/src/` | React app: `components/`, `services/api/`, `hooks/`, `utils/`, `contexts/`, `types/` |
| `frontend/dist/` | Tracked build output, rebuilt only in dedicated PRs |
| `scripts/` | `bublex.sh` (start/stop/doctor), `demo/` (demo seed, screenshots), `release/`, `sponsor/` |
| `docs/` | User manual (MkDocs) and the changelog |
| `docker/` | Compose files, Caddy proxy, entrypoint |
| `macos-menu-app/` | Mac menu bar app |
| `.claude/rules/` | Working rules for agents |
| `database/` | Default data folder (the real data; never touch in tests) |

Areas: [Notes and search](areas/notes-and-search.md), [Accounts and people](areas/accounts-and-people.md), [Activities and opportunities](areas/activities-and-opportunities.md), [AI and the agent](areas/ai-and-agent.md), [MCP server](areas/mcp.md), [Integrations](areas/integrations.md), [Goals and reports](areas/goals-and-reports.md), [Data safety](areas/data-and-safety.md), [Frontend](areas/frontend.md).

## Sources
- CLAUDE.md
- scripts/bublex.sh
- database/README.md
- docker/entrypoint.sh
- backend/app/config.py
