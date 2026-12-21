# REST API

## What it is for

Everything Bublex does in the app goes through a local REST API, so a script, a spreadsheet macro or another tool can read and write the same data. The API is described in the standard OpenAPI format and comes with a page you can try it on.

## Where to find it

With Bublex running on your computer (default port 8000):

| Address | What you get |
| --- | --- |
| `http://localhost:8000/docs` | Interactive documentation (Swagger UI): every route, its fields, and a **Try it out** button. Also in the app under **Settings → Debug → FastAPI Docs**. |
| `http://localhost:8000/redoc` | The same description as a readable reference. |
| `http://localhost:8000/openapi.json` | The machine-readable description, for code generators and API clients. |

The routes are grouped by topic (accounts, notes, action-items, opportunities, search, webhooks, ...). Each route has a one-line summary taken from its description.

## How to use it

1. Open `http://localhost:8000/docs` in your browser.
2. Pick a group, for example **accounts**, and open **GET /api/accounts**.
3. Click **Try it out**, then **Execute**. The answer and the matching `curl` command appear below.

Examples from a terminal:

```bash
# List accounts
curl -s http://localhost:8000/api/accounts | head -c 400

# Create a note on account 1
curl -s -X POST http://localhost:8000/api/accounts/1/notes \
  -H 'Content-Type: application/json' \
  -d '{
        "title": "Call with Acme Retail",
        "content": "Next step: send the offer by 15.12.2026"
      }'

# Mark an activity as completed
curl -s -X PUT http://localhost:8000/api/action-items/42 \
  -H 'Content-Type: application/json' -d '{"status": "completed"}'

# Download the API description
curl -s http://localhost:8000/openapi.json -o bublex-openapi.json
```

## Good to know

- The API is local. It only answers requests addressed to `localhost`, `127.0.0.1` or `[::1]` (or hosts you list in `BUBLEX_ALLOWED_HOSTS`). Scripts need no token; web pages from other origins are refused.
- With a login ([Security and login](../settings/security.md)) a script sends a script token as `Authorization: Bearer <token>`; without it the answer is `401` with `"code": "login_required"`. From another computer a login is always required.
- Writing is real: the API changes your actual data. Try new calls on the demo instance.
- The MCP endpoint `/mcp` is a separate interface for AI assistants and needs its own token. See [MCP service](mcp-service.md).
- To be told when something changes instead of asking, use [Webhooks](webhooks.md).

## For developers

Routes live in `backend/app/api/*.py`; tags and the page description are set in `backend/app/main.py` (`OPENAPI_TAGS`). A route's summary is the first line of its docstring.
