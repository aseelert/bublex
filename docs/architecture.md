# How Bublex works

Bublex is a **local-first** application: a few small parts that all run on your own computer. This page explains the parts, where your data is kept, what happens when you use an AI feature, and where things are in the code.

## The parts

| Part | Technology | Port | What it does |
|---|---|---|---|
| **Web interface** | React 18, Vite, TypeScript, Tailwind CSS, Lexical editor | `5173` | Everything you see: notes, Home, Today, settings. |
| **Backend** | FastAPI (Python 3.11), SQLAlchemy | `8000` | The REST API at `/api`, the MCP service at `/mcp`, scheduled jobs such as backups, reading text out of files. |
| **Database** | SQLite | a file | Notes, accounts, people, contacts, activities, opportunities, settings and (by default) attachments. |
| **Search index** | Milvus Lite | a folder | Notes and file text as vectors, for search by meaning and AI answers. |
| **AI models** | Ollama | `11434` | Writes text and creates the vectors, on your computer. |

```mermaid
flowchart LR
    U[You] --> FE["Web interface<br/>:5173"]
    AI[AI clients<br/>via MCP] -->|/mcp + token| BE
    FE -->|REST /api| BE["Backend<br/>:8000"]
    BE --> SQL[("SQLite<br/>notes.db")]
    BE --> MIL[("Milvus Lite<br/>search index")]
    BE -->|text + vectors| OLL["Ollama<br/>:11434"]
```

!!! info "No cloud, no account, no tracking"
    Every box above is a process or a file on your computer. Nothing is sent anywhere by default. The backend only accepts requests from `localhost`, rejects requests from other websites, and the MCP service needs an access token.

    If you choose to, you can add Claude or an OpenAI-compatible service with your own API key for some AI features (see [AI in your notes](features/ai-services.md)). Only then does the text of those features leave your computer, and the app tells you so.

## Where your data is kept

=== "Database (SQLite)"

    Everything structured: notes, accounts, clusters, people, contacts, roles, activities, opportunities, product highlights, settings, and attachments unless you moved them into a folder.

    - **Default:** `database/structured/notes.db` (change with `DATABASE_URL`)
    - The database runs in WAL mode, so you see `notes.db-wal` and `notes.db-shm` next to it. Keep it on a local disk, not on a network or cloud-synced folder.
    - Deleting an account, note, person or contact cleans up everything that depends on it.
    - Changes to the database layout are numbered updates that run at start, with a copy of the database taken first. See [Admin](settings/admin.md).

=== "Search index (Milvus Lite)"

    Vectors of note text (and of files you chose to add) for search by meaning and AI answers. It is a cache: it can always be rebuilt from the database.

    - **Default:** `database/unstructured/milvus_data/` (change with `MILVUS_DATA_PATH`)
    - **Collection:** `notes_embeddings_v2`, cosine similarity, 1024 dimensions (matches `mxbai-embed-large`); a model with another vector size, chosen in Settings → AI → Search index model, writes into `notes_embeddings_v2_d<size>`
    - **Access:** through `MilvusClient` of PyMilvus 2.6 (`milvus-lite` stays on 2.x, which reads the existing `milvus_lite.db`). An index written by an older Bublex opens unchanged; nothing has to be rebuilt.

=== "AI models (Ollama)"

    The local model server that writes text and creates the vectors.

    - **Address:** `http://localhost:11434` (change with `OLLAMA_BASE_URL` or in Settings → AI & prompts)
    - **Writing model:** for example `llama3.2` or `qwen2.5` (`OLLAMA_MODEL`)
    - **Search model:** `mxbai-embed-large` (`OLLAMA_EMBEDDING_MODEL`)
    - **Timeout:** 300 seconds (`OLLAMA_TIMEOUT`); **context window:** 16384 tokens, more when a prompt needs it (`OLLAMA_NUM_CTX`)

Settings made in the app (models, prompts, backup folder) are stored in the database and win over the environment variables.

## What happens when you ask the AI

When you summarise a note or ask a question about your notes, Bublex looks up the relevant passages first and then lets the model answer from them (retrieval-augmented generation):

```mermaid
sequenceDiagram
    participant FE as Web interface
    participant BE as Backend
    participant OL as Ollama
    participant MV as Milvus Lite

    FE->>BE: Note or question
    BE->>OL: Turn the question into a vector
    OL-->>BE: Vector
    BE->>MV: Find the closest passages
    MV-->>BE: Best matching passages
    BE->>OL: Prompt + passages + question
    OL-->>BE: Answer, summary or draft
    BE-->>FE: Result with its sources
```

1. **Find:** the question becomes a vector and the closest passages of your notes are looked up.
2. **Write:** those passages plus the (editable) prompt go to the writing model.
3. **Show:** the answer comes back with the notes it was based on.

When you save a note, its text is turned into vectors **in the background**. Saving is instant and never fails because Ollama is busy or down; the note is simply indexed a little later.

## In the code

```text
bublex/
├── backend/            FastAPI app (Python 3.11)
│   └── app/
│       ├── api/        REST routers and the MCP service (mcp*.py)
│       ├── services/   Ollama, search index, file text, backups, ...
│       ├── models/     database tables (SQLAlchemy)
│       ├── schemas/    request and response shapes
│       ├── migrations/ numbered database updates
│       └── main.py     start, routers, scheduler
├── frontend/           React web interface
│   └── src/            pages, components, API clients
├── database/           your data (not in git)
├── scripts/            bublex.sh (setup, start, stop, update), demo data
├── macos-menu-app/     the Mac app
└── docs/               this documentation (MkDocs)
```

## Ports

| Service | Port | Change with |
|---|---|---|
| Backend | `8000` | `BACKEND_PORT` |
| Web interface | `5173` | `FRONTEND_PORT` |
| Ollama | `11434` | Ollama's own settings |

### One port instead of two

Normally two programs run: the backend on port `8000` and the web interface on port `5173`. In **single-port mode** the backend serves the built web interface itself, so one program and one port are enough. It is meant for packaged installs, for example a container.

1. Build the web interface once: `cd frontend && npm run build`.
2. Start Bublex with `BUBLEX_FRONTEND_MODE=backend ./scripts/bublex.sh start`.
3. Open `http://localhost:8000`. `./scripts/bublex.sh open` and `status` use that address too.

Good to know:

- It is off unless you set the variable. Without it nothing changes.
- The API keeps its addresses (`/api`, `/mcp`, `/docs`); only the pages come from the same port.
- The pages are the **built** copy in `frontend/dist`. In a git checkout that copy can be older than the source code, so build it again after an update. Settings → Admin shows the build the pages come from.
- Bublex still answers only on this computer (`127.0.0.1`). From another computer it always asks for a login; see [Security and login](settings/security.md).
- The Mac app still starts Bublex the normal way, with two ports. Single-port mode is for the terminal and for packaged installs.
- The [container](getting-started/install-docker.md) always runs this way.
- To go back, start without the variable: `./scripts/bublex.sh restart`.

For developers: `BUBLEX_SERVE_FRONTEND=1` switches it on for the backend alone (`uvicorn app.main:app`), and `BUBLEX_FRONTEND_DIST` names another folder with the built pages. The rules are in `backend/app/frontend_static.py`.

The backend also runs a background scheduler: the daily backup, auto-archiving of old completed activities, retries of the search index and, when configured, the sync of [My sources](features/personal-sources.md).

See also [Install on macOS](getting-started/install-macos.md), [Install on Windows](getting-started/install-windows.md) and [Troubleshooting](troubleshooting.md).
