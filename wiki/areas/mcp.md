# MCP server

Bublex serves the Model Context Protocol at `/mcp` so AI clients can read and change the data. Tools were named `synaptik_*` before; old names still work ([branding.py](../../backend/app/branding.py)).

| File | Holds |
|---|---|
| [mcp.py](../../backend/app/api/mcp.py) | endpoint and read tools |
| [mcp_manage.py](../../backend/app/api/mcp_manage.py) | create, edit, delete tools |
| [mcp_overview.py](../../backend/app/api/mcp_overview.py) | overview tools |
| [mcp_goals.py](../../backend/app/api/mcp_goals.py), [mcp_linkedin.py](../../backend/app/api/mcp_linkedin.py), [mcp_personal_sources.py](../../backend/app/api/mcp_personal_sources.py), [mcp_webhooks.py](../../backend/app/api/mcp_webhooks.py) | tools of optional features |
| [mcp_common.py](../../backend/app/api/mcp_common.py) | shared helpers, admin-switch tool list |
| [mcp_features.py](../../backend/app/api/mcp_features.py) | which tool belongs to which feature switch, and the always-on list |
| [mcp_settings.py](../../backend/app/api/mcp_settings.py) | settings and token ([mcp_token.py](../../backend/app/services/mcp_token.py)) |

Rule: anything a user can do in the UI must be reachable by a tool. A new REST resource needs tools or an entry in `NOT_EXPOSED` (parity test); each tool is mapped to a feature switch or the always-on list. Delete and import tools sit behind `mcp_admin_tools`. Sensitive notes never expose content. Over the note limit, create tools answer `note_limit`.

## Sources
- backend/app/branding.py
- backend/app/api/mcp.py
- backend/app/api/mcp_manage.py
- backend/app/api/mcp_overview.py
- backend/app/api/mcp_goals.py
- backend/app/api/mcp_linkedin.py
- backend/app/api/mcp_personal_sources.py
- backend/app/api/mcp_webhooks.py
- backend/app/api/mcp_common.py
- backend/app/api/mcp_features.py
- backend/app/api/mcp_settings.py
- backend/app/services/mcp_token.py
- docs/features/mcp-service.md
