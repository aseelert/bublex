# Troubleshooting & FAQ

This page lists the most common problems and how to fix them. Because everything runs on your own computer, almost every problem comes down to one of three things: **Ollama**, **ports**, or **the data stores**.

!!! tip "Quick health check"
    Run `./scripts/bublex.sh status` to see whether the backend (`:8000`) and frontend (`:5173`) are running, then open `http://localhost:8000/docs` to confirm the API is up.

---

## A "Something went wrong" screen appears

If a part of the screen fails to draw, Bublex shows an error screen instead of a blank page. Your saved notes are not affected. Use **Try again**, or **Reload**, or **Start page**. Moving to another page in the dock also clears it. To report the problem, click **Copy details** and paste the text into an issue: it contains the error message, the page, the app version and a technical trace, but no note content.

## The Mac app window stays grey

The Mac app waits until Bublex is ready before it shows the page, and reloads by itself (up to four times) if the window stays empty; then it shows the reason with **Try again**. ⌘R reloads without the cache. Bublex's own pages stay in the app window; outside sites, files and the API docs open in your default browser.

If you still see a grey window, you probably run an older build of the app. Rebuild and install it: `./macos-menu-app/quick-build.sh --install`.

## The Mac app says "Bublex is not reachable"

This is the Mac app connected to a Bublex on another machine (**Settings… → Server → On another machine**). The text under the title says why:

- **does not answer:** the machine is off, the container is stopped, or you are not in the same network or VPN. The app tries again by itself.
- **This Mac does not know the certificate:** open **Settings…**, compare the fingerprint with the one in the server's log (`docker compose logs bublex | grep fingerprint`) and click **Trust This Certificate**.
- **not the one you trusted before:** the server shows another certificate than last time. Trust it only if you set the server up again yourself (a new container with a new data folder makes a new certificate).
- **answers, but not as Bublex:** the address or the port is wrong.

After an update of the Mac app, macOS may ask once whether Bublex may use its item in the Keychain. The app you build yourself has no developer signature, so macOS sees a changed program. Choose **Always Allow**, or sign in again under **Settings… → Server**.

## Ollama not connected / model not found

Bublex's AI features need a running **Ollama** instance with both a chat model and an embedding model pulled.

**Symptoms:** AI summaries/chat fail or hang, "connection refused", or "model not found".

**Fix:**

=== "macOS"

    ```bash
    # Is Ollama running?
    curl http://localhost:11434/api/tags

    # Pull the models Bublex expects (defaults)
    ollama pull qwen2.5            # or llama3.2 — a chat model
    ollama pull mxbai-embed-large # the embedding model
    ```

=== "Windows"

    ```powershell
    # Is Ollama running?
    curl http://localhost:11434/api/tags

    ollama pull qwen2.5
    ollama pull mxbai-embed-large
    ```

Then open **Settings → AI & prompts** and click **Test**. It checks the Ollama address, the writing model and the search model one by one.

!!! warning "Embedding model must match the dimension"
    The search index uses **1024-dimension** vectors by default (`mxbai-embed-large`). A model with another size (chosen in **Settings → AI → Search index model**) gets an index of its own; after any change of the embedding model run **Reindex all**. Until it is done, search finds words only.

**Custom Ollama location?** Override the base URL via the `OLLAMA_BASE_URL` environment variable, or set it in **Settings → AI & prompts** (stored in the database).

---

## The container does not start or is not reachable

Read the log first: `docker compose logs bublex`.

- **"The folder ... does not honour file locks" or "SQLite cannot work in ...".** The data folder is on a network share or a file system the database cannot use. Put the data on a local disk of the machine or use the Docker volume. The backup folder may stay on the share.
- **"The folder ... is not writable for user ...".** Set `PUID` and `PGID` in `.env` to the owner of your two folders (`id your-user` shows the numbers).
- **The page does not open from another computer.** By default the port is open only on the machine itself. Set `BUBLEX_BIND=0.0.0.0` in `.env` and run `docker compose up -d`.
- **It asks for a setup code.** `docker compose logs bublex | grep "Setup code"`.
- **"Ollama is not reachable".** See [AI (Ollama)](getting-started/install-docker.md#ai-ollama): on Linux and on a NAS Ollama must listen on more than `127.0.0.1`.
- **Backups appear at the wrong time.** Set `TZ` in `.env` to your time zone.
- **"The certificate ... and the key ... do not belong together", "... does not exist" or "... ran out".** Bublex did not start because the certificate cannot be used. Check the folder in `BUBLEX_CERTS` and the two file names, then `docker compose up -d` again. The key must not have a password.
- **The browser says the connection is not private.** With `BUBLEX_TLS=selfsigned` that is expected once: compare the fingerprint with `docker compose logs bublex | grep fingerprint` and accept. If the name you typed is not in `BUBLEX_TLS_NAMES`, add it and restart.
- **`http://...:8000` does not answer any more.** With a certificate the port speaks only HTTPS: use `https://`.
- **Caddy does not get a certificate.** `docker compose logs caddy` says why. For a public name, ports 80 and 443 must reach the machine from the internet and the name must point to it.

## Bublex asks for a login, or a script gets 401 "Login required"

- **I forgot the password.** Use a recovery code on the login page, or run `./scripts/bublex.sh reset-password` on the computer where Bublex runs. All ways are in [Security and login](settings/security.md#if-you-forget-the-password-or-lose-your-phone).
- **I lost the phone with the authenticator app.** On the code step choose **Lost your phone? Use a recovery code**; a recovery code, the reset command and the `RESET_PASSWORD` file also switch the code off. See [Security and login](settings/security.md#if-you-forget-the-password-or-lose-your-phone).
- **The code from the authenticator app is refused.** Check that the phone's clock is set automatically (a code is valid for 30 seconds, one step either way), and wait for the next code: each code works once. After five wrong codes, or after 5 minutes, the login asks for the password again.
- **It asks for a setup code.** Bublex was opened from another computer and has no password yet. The code is in the Bublex log (`Setup code: ...`) and in `~/.bublex/setup-code.txt`.
- **A script or `curl` gets `401` with `"code": "login_required"`.** Create a script token in Settings → Security and send it as `Authorization: Bearer <token>`.
- **It asks although I am on the same computer.** The switch **Require login** is on, or the request goes through a proxy or uses another host name than `localhost`.
- **"Too many wrong tries".** Wait the time shown; it grows with every wrong try and ends by itself.

## MCP client gets 401 Unauthorized (or 403 / 415)

**Symptoms:** Claude Code, Claude Desktop, Bob Shell or another client shows Bublex as *failed* or *needs authentication*; `curl http://localhost:8000/mcp` answers `401`.

The MCP endpoint needs the access token (see [MCP Service → Token](features/mcp-service.md#the-access-token)).

1. Open **Settings → MCP**, press **Reveal** or **Copy** and put the token into the client as `Authorization: Bearer <token>`. The snippets on that page already contain it.
2. If it worked before, the token was probably **regenerated** (or you restored a backup from before): update every client with the current token. For Claude Code run `claude mcp remove bublex` and add it again with the new snippet.
3. `403` "Host not allowed": you are using another host name than `localhost`, `127.0.0.1` or `[::1]`. Start the backend with `BUBLEX_ALLOWED_HOSTS=my-host.lan` (comma separated).
4. `403` "Cross-site request blocked": the request came from a web page of another site. That is blocked on purpose.
5. `415`: the client must send `Content-Type: application/json`.

---

## Ports already in use (8000 / 5173)

**Symptoms:** "address already in use", or `bublex.sh` reports the port is busy and skips starting.

The helper script already tries to stop a process holding the port, but if it can't, check manually:

=== "macOS"

    ```bash
    # See what's on the port
    lsof -nP -iTCP:8000 -sTCP:LISTEN
    lsof -nP -iTCP:5173 -sTCP:LISTEN

    # Stop everything cleanly
    ./scripts/bublex.sh stop
    ```

=== "Windows"

    ```powershell
    netstat -ano | findstr :8000
    netstat -ano | findstr :5173
    # Then stop the PID
    taskkill /PID <pid> /F
    ```

**Run on different ports** with environment overrides (recognized by `bublex.sh`):

```bash
BACKEND_PORT=8001 FRONTEND_PORT=5174 ./scripts/bublex.sh start
```

!!! note
    If you change the backend port, remember the frontend expects the API at `:8000`; check the frontend's API base configuration if you move it.

---

## Embeddings show 0 / search returns nothing — re-index

**Symptoms:** The Statistics page or Milvus stats show **0 chunks**, semantic search is empty, or AI chat can't find relevant notes.

**Things to check:**

1. **Ollama embedding model is available** — `ollama pull mxbai-embed-large` (see above). Embeddings can't be created without it.
2. **Notes were saved after Ollama was up** — embedding happens when a note is created/updated. If notes existed before Ollama was running, re-save them or re-index.
3. **The Milvus data folder exists and is writable** — default `database/unstructured/milvus_data/`.

!!! tip "Re-index from Settings"
    **Settings → AI & prompts → Search index** shows how many notes are indexed, waiting or failed, with **Reindex failed**, **Index missing** and **Reindex all**. **Settings → Databases** lets you look into the stores. For attachments, switch **Vectorize** on for the file so its text is indexed.

---

## Backend venv issues

**Symptoms:** `ModuleNotFoundError` on start, or the script says Python 3.11 is missing.

**Fix:** let the script repair the one environment (`backend/venv`). It recreates a broken venv, installs `requirements.txt`, and tells you if Python 3.11 itself is missing (`brew install python@3.11`):

```bash
./scripts/bublex.sh setup
```

Wrong Python version in `backend/venv`? Delete it and run setup again: `rm -rf backend/venv && ./scripts/bublex.sh setup`.

Then start the backend manually to read errors directly:

```bash
backend/venv/bin/python -m uvicorn app.main:app --reload --port 8000
```

!!! warning "Use Python 3.11"
    The backend targets **Python 3.11**. Other versions may fail to install `pymilvus[milvus_lite]` or the file-extraction dependencies (`pypdf`, `python-pptx`, `python-docx`, `openpyxl`).

---

## npm install issues (frontend)

**Symptoms:** `npm run dev` fails, missing modules, or Vite won't start.

**Fix:**

```bash
cd frontend
node -v        # needs Node 18+
rm -rf node_modules package-lock.json
npm install
npm run dev    # serves on http://localhost:5173
```

!!! tip
    If you see engine/version warnings, upgrade Node to an 18+ LTS release. Vite 6 and React 18 expect a modern Node.

---

## Windows vs macOS path differences

The helper script `scripts/bublex.sh` is a **bash** script intended for macOS/Linux. On Windows:

| Topic | macOS | Windows |
|---|---|---|
| Helper script | `./scripts/bublex.sh start` | Run backend & frontend manually (see below) |
| Python in venv | `backend/venv/bin/python` | `backend\venv\Scripts\python.exe` |
| Path separators | `/` | `\` (or `/` inside most tools) |

**Manual run on Windows:**

```powershell
# Backend
backend\venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# Frontend (new terminal)
cd frontend
npm run dev
```

Environment variable overrides (e.g. `DATABASE_URL`, `MILVUS_DATA_PATH`, `OLLAMA_BASE_URL`) use absolute paths; on Windows use full `C:\...` paths.

See the [Windows install guide](getting-started/install-windows.md) for the complete walkthrough.

---

## Where data and logs live

| What | Location (default) |
|---|---|
| Structured data (SQLite) | `database/structured/notes.db` |
| Vector embeddings (Milvus Lite) | `database/unstructured/milvus_data/` |
| Backups | `database/backups/` |
| Backend log | `.run/logs/backend.log` |
| Frontend log | `.run/logs/frontend.log` |
| PID files | `.run/backend.pid`, `.run/frontend.pid` |

!!! note
    The logs and PID files are written by `bublex.sh` into the `.run/` folder at the repo root. Tail them to debug a start-up problem:

    ```bash
    tail -f .run/logs/backend.log
    tail -f .run/logs/frontend.log
    ```

---

## How to reset

!!! danger "These actions delete data"
    Resetting the stores removes your notes and/or embeddings. **Back up first** (Settings → Backup & Scheduler, or copy the `database/` folder).

**Reset just the vectors (keep notes):** stop the app, delete the Milvus data folder, restart, then re-index.

```bash
./scripts/bublex.sh stop
rm -rf database/unstructured/milvus_data
./scripts/bublex.sh start
```

**Full reset (notes + vectors):** stop the app and remove both stores. The backend re-initializes an empty SQLite database on startup.

```bash
./scripts/bublex.sh stop
rm -f  database/structured/notes.db
rm -rf database/unstructured/milvus_data
./scripts/bublex.sh start
```

---

## FAQ

??? question "Does Bublex send my notes anywhere?"
    Not by default. The backend, SQLite, Milvus Lite and Ollama all run locally, only `localhost` pages may call the backend, the MCP endpoint needs an access token, and there is no telemetry. Only if you add Claude or an OpenAI-compatible service with your own API key and choose it for a feature does the text of that feature go to that service.

??? question "Can I change the chat or embedding model?"
    Yes. Change them in **Settings → AI & prompts** (or set `OLLAMA_MODEL` / `OLLAMA_EMBEDDING_MODEL`). After changing the search (embedding) model, run **Reindex all**.

??? question "The AI is slow. Is something broken?"
    Local LLMs depend on your hardware. The backend uses a generous `300s` Ollama timeout (`OLLAMA_TIMEOUT`). Smaller chat models respond faster; larger ones are more capable but slower.

??? question "Can I run on different ports?"
    Yes: `BACKEND_PORT=8001 FRONTEND_PORT=5174 ./scripts/bublex.sh start`.

Still stuck? [How Bublex works](architecture.md) explains the moving parts, and `.run/logs/backend.log` usually names the problem. You can also [open an issue](contributing.md).
