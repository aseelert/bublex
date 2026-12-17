# Run in a container (Docker)

Bublex can run in one container: on your own computer with Docker Desktop, OrbStack or Podman, or on a home server or NAS. The container holds the program. Your data stays outside it, in two folders you choose.

!!! note "Status"
    New. There is no ready-made image to download yet: you build it from the Bublex folder with one command. Built and tried on a Mac with Apple Silicon (OrbStack), with Docker volumes and with folders on the Mac. The image for Intel/AMD processors was built and started once on the same Mac, not on a real NAS. Not tried yet: Podman, Synology, QNAP, Windows and the Ollama container file. HTTPS and the Mac app as a window for a container come in later steps.

## What you need

- Docker with Compose (`docker compose version` answers), or Podman with `podman compose`.
- The Bublex folder (a `git clone` of the repository).
- About 2 GB of disk space for the build; the finished image has about 1 GB.
- For the AI functions: [Ollama](requirements.md), on the same machine or another one.

## Start it

In the Bublex folder:

```bash
docker compose up -d --build
```

The first build takes a few minutes. Then:

1. Open <http://localhost:8000>.
2. Bublex shows **Set a password** and asks for a setup code. Read it from the log:

    ```bash
    docker compose logs bublex | grep "Setup code"
    ```

3. Enter the code and a password of at least 12 characters, and save the recovery codes it shows.

A container always asks for the login. The details are in [Security and login](../settings/security.md).

## The two folders

| In the container | What it holds | Default |
|---|---|---|
| `/data` | The database, the search index, attachments, settings, the login file, the backup key and the logs | Docker volume `bublex-data` |
| `/backups` | The daily backups | Docker volume `bublex-backups` |

To use your own folders instead, create a file named `.env` next to `compose.yaml` (the file `docker/env.example` lists every setting):

```bash
BUBLEX_DATA=/volume1/docker/bublex/data
BUBLEX_BACKUPS=/volume1/docker/bublex/backups
PUID=1026
PGID=100
TZ=Europe/Berlin
```

- `PUID` and `PGID` are the user and group that own the files in the two folders. On a NAS, `id your-user` shows the numbers. The default is `1000` and `1000`.
- `TZ` is your time zone. Backups run at 02:00 of that zone.
- **The data folder must be on a local disk** of the machine that runs the container, or a Docker volume. Not a network share (SMB, NFS): the database needs file locks that shares do not give reliably. Bublex checks this at every start and refuses to start on such a folder, with the reason in the log.
- The backup folder may be a network share. Inside a container Bublex writes backups only to `/backups`; Settings → Backup refuses another folder, because it would be lost with the container.

## Who can reach it

By default only the machine that runs the container: the port is published on `127.0.0.1`. To reach Bublex from other machines in your network, add to `.env`:

```bash
BUBLEX_BIND=0.0.0.0
```

and open `http://<name-or-address-of-the-machine>:8000`.

!!! warning "Plain HTTP for now"
    Without HTTPS the password travels unprotected on the network. Use this only inside your own network or over a VPN. Do not forward the port to the internet yet. HTTPS with your own certificate is the next step of this work.

## AI (Ollama)

The container uses the Ollama of the machine it runs on, at `http://host.docker.internal:11434`.

- **Mac, Windows (Docker Desktop, OrbStack):** works when the Ollama app runs.
- **Linux, NAS:** Ollama must listen on more than `127.0.0.1` (start it with `OLLAMA_HOST=0.0.0.0`).
- **Ollama on another machine:** set `OLLAMA_BASE_URL=http://that-machine:11434` in `.env`.
- **Podman:** the host is called `host.containers.internal`; set `OLLAMA_BASE_URL=http://host.containers.internal:11434`.
- **Ollama in a container too:** `docker compose -f compose.yaml -f docker/compose.ollama.yaml up -d --build`. The file shows how to pull the two models. Without a graphics card in the container this is slow.

Without Ollama Bublex works; only the AI functions wait.

## Bring your existing data

1. On the old computer make a backup: Settings → Backup → **Run backup now**.
2. Copy the backup files into the backup folder of the container.
3. Start the container, set the password, and on the welcome dialog choose **Restore an existing database**.

For an encrypted backup you need its passphrase.

## Update

In the Bublex folder, after a backup:

```bash
git pull
```

```bash
docker compose up -d --build
```

Your data stays in the two folders; database migrations run when the container starts. Settings → Admin shows these commands too. "Update now" in the app is not available in a container, because the program is part of the image.

## Everyday commands

| Command | What it does |
|---|---|
| `docker compose logs -f bublex` | Show the log |
| `docker compose restart bublex` | Restart |
| `docker compose down` | Stop and remove the container (the data stays) |
| `docker exec -it bublex python -m app.auth_cli reset-password` | Forgot the password and the recovery codes |
| `docker exec bublex python -m app.auth_cli status` | Is a password set |

## Without Compose

```bash
docker build -t bublex:local .
```

```bash
docker run -d --name bublex --restart unless-stopped -p 127.0.0.1:8000:8000 -v bublex-data:/data -v bublex-backups:/backups bublex:local
```

To move the image to a NAS that cannot build it, build for its processor and copy the file:

```bash
docker buildx build --platform linux/amd64 -t bublex:local --load .
```

```bash
docker save bublex:local | gzip > bublex-image.tar.gz
```

On the NAS, load `bublex-image.tar.gz` as an image and start a container from it with the two folders and the port.

## Good to know

- **What is in the image:** the backend, the built web interface and the Python packages, on Debian, for Intel/AMD (`amd64`) and ARM (`arm64`) processors. No data.
- **Not root:** the container starts as root only to make the two folders belong to `PUID:PGID`, then runs Bublex as that user without any extra rights.
- **Health:** Docker shows the container as `healthy` when `http://localhost:8000/health` answers.
- **MCP:** the address is `http://<machine>:8000/mcp` with the token from Settings → MCP.
- **The Mac app** cannot use a container as its backend yet. Use the browser.
- **Fonts:** the web interface loads its font from Google Fonts when the browser is online; offline it uses the system font.

## For developers

- Files: `Dockerfile`, `compose.yaml`, `docker/entrypoint.sh`, `docker/env.example`, `docker/compose.ollama.yaml`, `.dockerignore`.
- Settings the image sets: `BUBLEX_INSTALL=docker`, `BUBLEX_LOGIN=required`, `BUBLEX_ALLOWED_HOSTS=*`, `BUBLEX_SERVE_FRONTEND=1`, `BUBLEX_DATA_DIR=/data`, `BUBLEX_STATE_DIR=/data/config`, `BUBLEX_LOG_DIR=/data/logs`, `BACKUP_DIR=/backups`, `BUBLEX_SECRET_STORE=file`.
- `BUBLEX_ALLOWED_HOSTS=*` accepts every host name, because a container cannot know under which name it is reached. It is honoured only together with `BUBLEX_LOGIN=required`; without the forced login it is ignored and the host names must be listed.
- `BUBLEX_STATE_DIR` is one folder for what normally lives in `~/.bublex` and `~/.config/bublex`.
- The start check is `python -m app.container check` (`backend/app/container.py`); `BUBLEX_SKIP_STORAGE_CHECK=1` switches it off.
- The version shown in the app comes from the build arguments `APP_GIT_COMMIT` and `APP_GIT_BRANCH`: `APP_GIT_COMMIT=$(git rev-parse --short HEAD) docker compose build`.
