# Start here

Bublex is a local-first notes app for people who look after customer accounts. A note is tied to an account, people and opportunities; activities track what is still to do. A local language model (Ollama) summarises notes and answers questions. Nothing leaves the machine unless the user opts in. It also exposes an MCP server so Claude and other AI clients can read and edit the data.

Read these first:

1. [README.md](../README.md): features and install.
2. [CLAUDE.md](../CLAUDE.md): the repo rules (parity checklist, migrations, feature flags, the sponsor guardrail).
3. [main.py](../backend/app/main.py): app start, middleware, routers, scheduler.
4. [note.py](../backend/app/models/note.py): the central model and the free note limit.
5. [App.tsx](../frontend/src/App.tsx): the frontend routes.

More detail lives in [docs/](../docs/index.md) (user manual, built with MkDocs) and [architecture.md](../docs/architecture.md).

## Sources
- README.md
- CLAUDE.md
- backend/app/main.py
- backend/app/models/note.py
- frontend/src/App.tsx
- docs/index.md
- docs/architecture.md
