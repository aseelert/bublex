# Bublex

**Where notes become answers.** Bublex is a local-first notes, activities and AI assistant for customer work: notes per account, activities and goals, search by words and by meaning, AI answers from your own notes through a local [Ollama](https://ollama.com), and an MCP server for AI assistants. One container serves the web interface, the REST API and `/mcp` on port 8000.

- **Documentation:** https://aseelert.github.io/bublex/
- **Run in a container (full guide):** https://aseelert.github.io/bublex/getting-started/install-docker/
- **Every variable:** https://aseelert.github.io/bublex/getting-started/docker-variables/
- **Source and issues:** https://github.com/aseelert/bublex
- **Changelog:** https://aseelert.github.io/bublex/changelog/

## Tags

| Tag | What it is |
|---|---|
| `latest` | The newest release |
| `2.5.0` | One release, never changes |
| `2.5` | The newest fix release of 2.5 |

Platforms: `linux/amd64` (Intel/AMD, most NAS) and `linux/arm64` (Apple Silicon, Raspberry Pi 4/5, ARM servers). Debian bookworm, Python 3.11.

## Quick start with Compose (recommended)

Save this as `compose.yaml` in an empty folder. It has only what Bublex needs:

```yaml
services:
  bublex:
    image: docker.io/aseelert/bublex:latest
    container_name: bublex
    restart: unless-stopped
    init: true
    ports:
      - "127.0.0.1:8000:8000"   # only this machine can open it
    volumes:
      - bublex-data:/data         # database, search index, settings, logs
      - bublex-backups:/backups   # the daily backups
    extra_hosts:
      - "host.docker.internal:host-gateway"   # reach Ollama on this machine

volumes:
  bublex-data:
  bublex-backups:
```

```bash
docker compose up -d
docker compose logs bublex | grep "Setup code"
```

Open <http://localhost:8000>, enter the setup code and choose a password (at least 12 characters). The login is always on in the container.

For your own folders, HTTPS and every other setting, use the **advanced** `compose.yaml` with a `.env` file from the guide (https://aseelert.github.io/bublex/getting-started/install-docker/#start-it), or the repository's [compose.yaml](https://github.com/aseelert/bublex/blob/main/compose.yaml) ([all variables](https://aseelert.github.io/bublex/getting-started/docker-variables/), [commented sample](https://github.com/aseelert/bublex/blob/main/docker/env.example)).

## Quick start with `docker run`

```bash
docker run -d --name bublex --restart unless-stopped --init \
  -p 127.0.0.1:8000:8000 \
  -v bublex-data:/data -v bublex-backups:/backups \
  --add-host host.docker.internal:host-gateway \
  -e TZ=Europe/Berlin \
  aseelert/bublex:latest
```

## Update

Make a backup first (Settings → Backup → **Run backup now**), then:

```bash
docker compose pull && docker compose up -d
```

Database migrations run when the container starts. Your data stays in the two folders.

## Folders and port

| In the container | What it holds |
|---|---|
| `/data` | Database, search index, attachments, settings, login file, backup key, logs. **Local disk or Docker volume only**, never a network share (Bublex checks this at start). |
| `/backups` | The daily backups (02:00 in `TZ`). May be a network share. |
| Port `8000` | Web interface, REST API, `/mcp`, `/health`. Published on `127.0.0.1` by default; `BUBLEX_BIND=0.0.0.0` opens it to your network. |

The container starts as root only to give the two folders to `PUID:PGID` (default `1000:1000`), then runs Bublex as that user without extra rights. Health check: `python -m app.container health`.

## HTTPS

Three ways, all described in the guide (https://aseelert.github.io/bublex/getting-started/install-docker/#https): a self-signed certificate (`BUBLEX_TLS=selfsigned`, `BUBLEX_TLS_NAMES`), your own certificate (`docker/compose.tls.yaml`), or Caddy in front (`docker/compose.caddy.yaml`). Switch HTTPS on before other machines use Bublex.

## AI (Ollama)

The container uses Ollama on the host at `http://host.docker.internal:11434`. Ollama elsewhere: `OLLAMA_BASE_URL=http://that-machine:11434`. Without Ollama, Bublex works and finds notes by words; on a NAS switch **AI** off in Settings → Admin → Features, or use an outside provider. Details: https://aseelert.github.io/bublex/getting-started/install-docker/#ai-ollama

## Environment variables

Every variable Bublex reads, with its default. The same list, kept current, is at https://aseelert.github.io/bublex/getting-started/docker-variables/. Variables in the first table are read by Compose; all others by Bublex in the container (`compose.yaml` passes on `PUID`, `PGID`, `TZ`, `OLLAMA_BASE_URL`, `BUBLEX_TLS`, `BUBLEX_TLS_NAMES`, `BUBLEX_PUBLIC_URL`, `BUBLEX_UPGRADE_COMMAND`; add others under `environment:` or with `-e`). "(set by the image)" = leave it alone.

### Compose file only

Read by `compose.yaml` and the overlays in `docker/` (and `docker/Caddyfile`), put into `.env` next to `compose.yaml`. The app never sees these names.

| Variable | Default | What it does |
|---|---|---|
| `BUBLEX_IMAGE` | `docker.io/aseelert/bublex:latest` | Image to run. Pin a version with `docker.io/aseelert/bublex:2.5.0`; `docker/compose.build.yaml` uses `bublex:local` for an image you build yourself. |
| `APP_GIT_COMMIT` / `APP_GIT_BRANCH` (build args, `docker/compose.build.yaml`) | empty | Commit and branch baked into an image you build yourself, shown under Settings → About. The Docker Hub image has them already. |
| `BUBLEX_BIND` | `127.0.0.1` | Host address the port is published on; `0.0.0.0` opens Bublex to your network. |
| `BUBLEX_PORT` | `8000` | Port on the host machine (inside the container it is always 8000). |
| `BUBLEX_DATA` | volume `bublex-data` | Host folder or volume mounted as `/data` (database, search index, settings, logs). |
| `BUBLEX_BACKUPS` | volume `bublex-backups` | Host folder or volume mounted as `/backups`; may be a network share. |
| `BUBLEX_CERTS` | not set (required with `compose.tls.yaml`) | Host folder with your certificate and key, mounted read-only as `/certs`. |
| `BUBLEX_TLS_CERT_FILE` | `fullchain.pem` | File name of the certificate (with chain) inside `BUBLEX_CERTS`. |
| `BUBLEX_TLS_KEY_FILE` | `privkey.pem` | File name of the private key (no password) inside `BUBLEX_CERTS`. |
| `BUBLEX_DOMAIN` | `localhost` | Name Caddy serves Bublex under (`https://<name>`). |
| `BUBLEX_ACME_EMAIL` | `internal` | Your e-mail for a Let's Encrypt certificate; `internal` = Caddy's own certificate authority (home network). |
| `BUBLEX_HTTPS_BIND` | `0.0.0.0` | Host address Caddy's ports 80 and 443 are published on. |
| `BUBLEX_HTTP_PORT` | `80` | Host port for Caddy's HTTP (certificate challenge, redirect). |
| `BUBLEX_HTTPS_PORT` | `443` | Host port for Caddy's HTTPS. |
| `BUBLEX_PROXY_IP` | `172.31.250.250` | Fixed address of the Caddy container; also passed to Bublex as `BUBLEX_TRUSTED_PROXIES`. |
| `BUBLEX_SUBNET` | `172.31.250.0/24` | Network range of the compose network with Caddy; must contain `BUBLEX_PROXY_IP`. |

Compose also passes these through to the container (described in their own sections): `PUID`, `PGID`, `TZ` (default `UTC` in compose), `OLLAMA_BASE_URL`, `BUBLEX_TLS`, `BUBLEX_TLS_NAMES`, `BUBLEX_PUBLIC_URL`, `BUBLEX_UPGRADE_COMMAND` (empty in `compose.yaml`, so the app shows `docker compose pull && docker compose up -d`; `docker/compose.build.yaml` sets the build command), `BUBLEX_TLS_CERT`/`BUBLEX_TLS_KEY` (tls overlay), `BUBLEX_TRUSTED_PROXIES` (caddy overlay). `compose.ollama.yaml` sets `OLLAMA_BASE_URL=http://ollama:11434`.

### Container start

| Variable | Default | What it does |
|---|---|---|
| `PUID` | `1000` (Dockerfile) | User id Bublex runs as; the entrypoint gives `/data` (and the `/backups` folder itself) to this user, then drops root. `0` = run as root (not recommended). |
| `PGID` | `1000` (Dockerfile) | Group id Bublex runs as (same use as `PUID`). |
| `UMASK` | `027` | File permission mask for files Bublex writes (027 = nobody outside the group can read them). |
| `TZ` | not set in the image (= UTC); `UTC` in `compose.yaml` | Time zone of the container: the nightly backup and auto-archive run at this local time, and calendar feeds fall back to it. |
| `BUBLEX_TLS_CERT` / `BUBLEX_TLS_KEY` | not set | Paths of your own certificate and key; the entrypoint copies them to a private folder (`/run/bublex-tls`) before dropping root. See Network and security. |
| `BUBLEX_SKIP_STORAGE_CHECK` | not set | `1` starts even when the data folder fails the SQLite check (file locks, write-ahead log); risks a damaged database on network shares. |

The entrypoint also reads `BUBLEX_DATA_DIR`, `BUBLEX_STATE_DIR`, `BUBLEX_LOG_DIR` and `BACKUP_DIR` (see Storage and Backups) to know which folders to create and own, and sets `HOME` to the state folder.

### Network and security

| Variable | Default | What it does |
|---|---|---|
| `BUBLEX_LOGIN` | `required` (set by the image); app default `auto` | `required` = every request needs a login or token; `off` = never; `auto` = login only for requests from other machines. |
| `BUBLEX_ALLOWED_HOSTS` | `*` (set by the image); app default empty | Extra host names the server accepts besides localhost (comma separated); `*` = any name, only honoured together with `BUBLEX_LOGIN=required`. |
| `BUBLEX_TRUSTED_PROXIES` | not set (Caddy overlay: `172.31.250.250`) | Addresses or ranges (comma separated) of reverse proxies whose `X-Forwarded-For` header is believed. |
| `BUBLEX_PUBLIC_URL` | `http://localhost:5173` | Address people open Bublex with; used for links in calendar feeds. Set it to your real URL (for example `https://notes.example.com`) in a container. |
| `BUBLEX_TLS` | not set (= off) | `selfsigned` = Bublex makes and serves its own HTTPS certificate on port 8000; empty/`off` = plain HTTP. |
| `BUBLEX_TLS_NAMES` | not set | Names and IP addresses (comma separated) to put in the self-signed certificate, besides localhost. |
| `BUBLEX_TLS_CERT` | not set | Path in the container of your own certificate (PEM, with chain); with `BUBLEX_TLS_KEY` it switches HTTPS on. No `SYNAPTIK_` fallback. |
| `BUBLEX_TLS_KEY` | not set | Path in the container of the matching private key (no password). No `SYNAPTIK_` fallback. |
| `BUBLEX_TLS_CERT_SOURCE` / `BUBLEX_TLS_KEY_SOURCE` | set by the entrypoint | Original paths of your certificate files, only shown in messages (set by the image's entrypoint; do not set). |
| `FRONTEND_PORT` / `BACKEND_PORT` | not set | Extra local ports whose browser origins are accepted (used by the source install's start script; not needed in the container). |

### Storage and paths

| Variable | Default | What it does |
|---|---|---|
| `BUBLEX_DATA_DIR` | `/data` (set by the image) | Folder that holds all data; the database, search index and backups default to folders inside it. |
| `BUBLEX_STATE_DIR` | `/data/config` (set by the image) | One folder for the login database, backup key, sponsor file and other small state files (instead of `~/.bublex` and `~/.config/bublex`). |
| `BUBLEX_LOG_DIR` | `/data/logs` (set by the image) | Folder for `app.log` and `uvicorn.log`. |
| `DATABASE_URL` | not set → `sqlite:////data/structured/notes.db` | SQLite database location (set by the image through `BUBLEX_DATA_DIR`; do not change). |
| `MILVUS_DATA_PATH` | not set → `/data/unstructured/milvus_data` | Folder of the search index (set by the image through `BUBLEX_DATA_DIR`; do not change). |
| `BUBLEX_AUTH_DB` | not set → `<state dir>/auth.db` | Login and token database file. |
| `BUBLEX_SECRET_STORE` | `file` (set by the image) | `file` keeps saved secrets (API keys) in a protected file instead of the OS keychain, which a container does not have. |
| `BUBLEX_MIGRATE_DIRS` | `0` (set by the image); app default `1` | Whether old `~/.synaptik` folders are renamed to `~/.bublex` once at start; off in the container. |
| `BUBLEX_FRONTEND_DIST` | not set → `/app/frontend/dist` | Folder of the built web interface (set by the image layout; do not change). |
| `BUBLEX_SERVE_FRONTEND` | `1` (set by the image) | The backend also serves the web interface, so one port (8000) is enough. |
| `BUBLEX_AGENT_CONFIG` | not set → `<data dir>/agent_providers.json` | File with the outside AI provider settings. |
| `BUBLEX_WEBHOOKS_CONFIG` | not set → `/data/webhooks.json` | File with the webhook settings. |
| `PERSONAL_SOURCES_CONFIG` | not set → `/data/personal_sources.json` | File with the My sources settings (wiki folders, sync commands). |
| `BUBLEX_SOURCE_ROOTS` | not set | Extra folders (separated by `:`) that My sources may read besides the home folder; in a container, mount the folder and list its container path here. |
| `BUBLEX_MCP_USAGE_FILE` | not set → `<state dir>/mcp_usage.json` | File where MCP tool usage counts are kept. |
| `BUBLEX_HISTORY_DAYS` | `365` | Days the change history of records is kept before it is pruned. |
| `BUBLEX_DB_BUSY_TIMEOUT_MS` | `5000` | Milliseconds a request waits for a locked database before it fails. |
| `BUBLEX_DB_BACKGROUND_BUSY_TIMEOUT_MS` | `30000` | Same wait, for background jobs (backups, indexing). |

### Backups

| Variable | Default | What it does |
|---|---|---|
| `BACKUP_DIR` | `/backups` (set by the image); app default `<data dir>/backups` | Folder for the nightly backups; in a container it must stay the mounted `/backups`. No prefix. |
| `BACKUP_TIME` | `02:00` | Default time (HH:MM, container time zone) of the nightly backup. Another time saved in Settings, Backups wins. |
| `BACKUP_RETENTION_DAYS` | `7` | Default number of days backups are kept until it is changed in Settings, Backups. |
| `BUBLEX_BACKUP_PASSPHRASE` | not set | Passphrase for encrypted backups; wins over the key file. Pass it as a secret, not in a shared file. |
| `BACKUP_KEY_FILE` | not set → `<state dir>/backup.key` (`/data/config/backup.key`) | File that holds the backup passphrase; keep it outside the backup folder. No prefix. |
| `AUTO_ARCHIVE_TIME` | `03:30` | Time (HH:MM) of the daily auto-archive of old completed activities and the history clean-up. |

### AI (Ollama)

| Variable | Default | What it does |
|---|---|---|
| `OLLAMA_BASE_URL` | `http://host.docker.internal:11434` (image); app default `http://localhost:11434` | Address of Ollama; a saved "localhost" address is replaced by this value in the container. No prefix. |
| `OLLAMA_MODEL` | `llama3.2` | Default chat model until another is picked in Settings, AI. |
| `OLLAMA_EMBEDDING_MODEL` | `mxbai-embed-large` | Default model that turns notes into search vectors. |
| `OLLAMA_TIMEOUT` | `300` | Seconds to wait for an Ollama answer. |
| `OLLAMA_NUM_CTX` | `16384` | Context window (tokens) sent with every request, so long prompts are not cut. |
| `OLLAMA_USE_MPS` | `true` | Read but not used anywhere (no effect). |
| `BUBLEX_ANSWER_LANGUAGE` | not set | Force AI answers into `de` or `en`; unset = answer in the question's language. |
| `BUBLEX_INTERNAL_DOMAINS` | not set | Your own e-mail domains (comma separated); addresses there count as colleagues, not customer contacts, when the AI reads mails. |

### Search tuning

All take a number between 0 and 1 unless noted; an invalid value falls back to the default with a warning.

| Variable | Default | What it does |
|---|---|---|
| `SEARCH_MIN_SCORE` | `0.4` | Lowest similarity a note needs to count as a match. |
| `SEARCH_MIN_SCORE_TEAM` | `0.25` | Looser cut-off for "who / team" questions. |
| `SEARCH_MEANING_MARGIN` | `0.06` | On the Search page, meaning hits must be this close to the best hit. |
| `SEARCH_SEMANTIC_ONLY_MIN` | `0.55` | When no note contains the words, the best meaning hit must reach this score. |
| `SEARCH_MEANING_SPREAD` | `0.05` | ... and stand out from the other candidates by this much. |
| `SEARCH_RRF_K` | `60` (whole number) | Weighting constant that merges word and meaning results. |
| `SEARCH_SCORES_BY_MODEL` | not set | JSON with the three cut-offs per embedding model, e.g. `{"nomic-embed-text": {"min": 0.5, "team": 0.3, "margin": 0.05}}`. |

### Uploads and size limits

| Variable | Default | What it does |
|---|---|---|
| `UPLOAD_MAX_MB` | `100` | Largest attachment or image upload, in MB. |
| `RESTORE_UPLOAD_MAX_MB` | `4096` | Largest backup file accepted by "Restore an existing database" on first start. |
| `ACCOUNT_IMPORT_MAX_MB` | `200` | Largest `.bublex-account` file accepted by the account import. |
| `EMAIL_MAX_MESSAGE_MB` | `25` | Largest e-mail that can be captured. |
| `EMAIL_MAX_ATTACHMENT_MB` | `10` | Largest single attachment kept from a captured e-mail. |
| `EMAIL_MAX_TOTAL_ATTACHMENTS_MB` | `25` | Largest total of attachments kept from one e-mail. |
| `VOICE_MAX_AUDIO_MB` | `50` | Largest voice recording accepted. |

### Calendar and default account

| Variable | Default | What it does |
|---|---|---|
| `CALENDAR_TIMEZONE` | not set → `TZ`, else the system zone, else UTC | Time zone (IANA name such as `Europe/Berlin`) of the calendar feeds. |
| `CALENDAR_DAY_START` | `08:00` | Start (HH:MM) of the busy block in calendar feeds. |
| `CALENDAR_DAY_END` | `20:00` | End (HH:MM) of that block; ignored when not after the start. |
| `CALENDAR_UID_DOMAIN` | `synaptik.local` | Domain part of calendar event ids; changing it makes calendar apps show events twice. |
| `DEFAULT_ACTIVITY_ACCOUNT_NAME` | `General Activities` | Name of the account that collects activities without a customer. |

(Feed links use `BUBLEX_PUBLIC_URL`, see Network and security. The e-mail limits are in see Uploads and size limits.)

### Voice

| Variable | Default | What it does |
|---|---|---|
| `VOICE_WHISPER_MODEL` | `small` | Speech-to-text model size (`tiny`, `base` are faster) or a local model folder. |
| `VOICE_MODEL_DIR` | not set (faster-whisper cache) | Folder for downloaded speech models; put it under `/data` to keep them across updates. |
| `VOICE_WHISPER_DEVICE` | `cpu` | `cpu`, `cuda` or `auto`. |
| `VOICE_WHISPER_COMPUTE` | `int8` | Compute type for the model (int8 suits CPUs). |

(`VOICE_MAX_AUDIO_MB`: see Uploads and size limits. Voice needs the optional `faster-whisper` package.)

### Updates and sponsor

| Variable | Default | What it does |
|---|---|---|
| `BUBLEX_INSTALL` | `docker` (set by the image) | Tells Bublex how it was installed (`docker`, `homebrew`), which changes the update text and the container checks. |
| `BUBLEX_UPGRADE_COMMAND` | `docker compose pull && docker compose up -d` (`docker/compose.build.yaml`: the `git pull` and build command) | Update command shown in Settings → Admin for a container. |
| `BUBLEX_UPDATE_CHECK_NETWORK` | not set (= on) | `off` stops the update check from asking the release server. |
| `BUBLEX_UPDATE_RELEASES_URL` | `https://github.com/aseelert/bublex.git` | Git repository whose release tags the update check reads. |
| `BUBLEX_SPONSOR_TOKEN` | not set | Sponsor token given by the environment; wins over a token saved in Settings. |
| `BUBLEX_SPONSOR_FILE` | not set → `<state dir>/sponsor.json` | File where a token entered in Settings is stored. |
| `BUBLEX_SPONSOR_URL` | `https://sponsor.bublex.workers.dev` | Token page used for the automatic token refresh. |
| `BUBLEX_SPONSOR_REFRESH` | not set (= on, unless switched off in Settings) | `off` stops the automatic token refresh (the only outside call besides the update check). |

## Licence

Elastic License 2.0 (https://github.com/aseelert/bublex/blob/main/LICENSE). Free with every feature; without a sponsor token a database holds up to 150 notes. See https://aseelert.github.io/bublex/.
