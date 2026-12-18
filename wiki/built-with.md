# Built with

| Part | Technology | Declared in |
|---|---|---|
| Backend | Python 3.11, FastAPI, Uvicorn, Pydantic | [requirements.txt](../backend/requirements.txt) |
| Database | SQLite via SQLAlchemy 2 | [database.py](../backend/app/database.py), [config.py](../backend/app/config.py) |
| Vectors | Milvus Lite (pinned to 2.x on purpose) | [requirements.txt](../backend/requirements.txt) |
| LLM | Ollama (default llama3.2, embeddings mxbai-embed-large) | [config.py](../backend/app/config.py) |
| Login | TOTP (pyotp), QR codes (segno) | [requirements.txt](../backend/requirements.txt) |
| Files | pypdf, python-docx, python-pptx, openpyxl, Pillow | [requirements.txt](../backend/requirements.txt) |
| Voice | faster-whisper (local) | [requirements.txt](../backend/requirements.txt) |
| Calendar | icalendar | [requirements.txt](../backend/requirements.txt) |
| Frontend | React 18, TypeScript, Vite, React Router, TanStack Query, Lexical editor, Tailwind/PostCSS | [package.json](../frontend/package.json) |
| Tests | pytest; vitest and Testing Library | [pytest.ini](../backend/pytest.ini), [package.json](../frontend/package.json) |
| Docs | MkDocs | [mkdocs.yml](../mkdocs.yml) |
| Packaging | Docker, Homebrew formula, macOS menu app | [Dockerfile](../Dockerfile), [bublex.rb](../Formula/bublex.rb) |

Settings come from environment variables read through [branding.py](../backend/app/branding.py) (`BUBLEX_*`, with the old `SYNAPTIK_*` names still accepted).

## Sources
- backend/requirements.txt
- backend/app/config.py
- backend/app/database.py
- backend/app/branding.py
- backend/pytest.ini
- frontend/package.json
- mkdocs.yml
- Dockerfile
- Formula/bublex.rb
