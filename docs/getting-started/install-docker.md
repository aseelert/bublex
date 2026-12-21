# Run in a container (Docker)

Bublex can run in one container: on your own computer with Docker Desktop, OrbStack or Podman, or on a home server or NAS. The container holds the program. Your data stays outside it, in two folders you choose.

The ready-made image is on Docker Hub: [`aseelert/bublex`](https://hub.docker.com/r/aseelert/bublex), for Intel/AMD (`amd64`) and ARM (`arm64`) processors. Pull it; you only need the Bublex source if you want to [build the image yourself](#build-the-image-yourself).

Not sure a container is the right way for you? [Which way to install](choose-install.md) compares all ways.

!!! note "Status"
    New. The image on Docker Hub is built from each release (tags `2.5.0`, `2.5` and `latest`). Built and tried on a Mac with Apple Silicon (OrbStack), with Docker volumes and with folders on the Mac, and with the three HTTPS ways (Caddy with its own authority, not with Let's Encrypt). The image for Intel/AMD processors was built and run on a Synology DS918+ (see [Synology](#synology)). Also tried with Podman 5.8 on the same Mac. Not tried yet: QNAP, Windows, a data or backup folder on a network share, and the Ollama container file. The Mac app as a window for a container was tried on the same Mac, against a self-signed container reached as `localhost` and under another name; not yet against a real NAS. What was tried and what not is listed in [What was tried](#what-was-tried).

## What you need

- Docker with Compose (`docker compose version` answers), or Podman with `podman compose` (see [Podman](#podman)).
- About 1 GB of disk space for the image, plus your data.
- For the AI functions: [Ollama](requirements.md), on the same machine or another one.

## Start it

Make a folder for Bublex, put a file named `compose.yaml` into it, and start it there. Pick one of the two files below: **Simple** has only what Bublex needs, **Advanced** takes its settings from a `.env` file.

```bash
mkdir bublex && cd bublex
```

=== "Simple"

    Only the required parts: the image from Docker Hub, the port, the two folders (as Docker volumes) and the way to the Ollama on this machine. Save it as `compose.yaml`:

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

    Start it. Compose pulls the image the first time:

    ```bash
    docker compose up -d
    ```

    To change a setting later, add it under `environment:`, for example `TZ: Europe/Berlin`, or switch to **Advanced**.

=== "Advanced (with .env)"

    A fixed version, your own folders, the network, HTTPS and every other setting come from a file named `.env` next to `compose.yaml`. `env_file` hands every line of `.env` to Bublex, so any [Docker variable](docker-variables.md) works without changing `compose.yaml`. Save it as `compose.yaml`:

    ```yaml
    name: bublex

    services:
      bublex:
        image: ${BUBLEX_IMAGE:-docker.io/aseelert/bublex:latest}
        container_name: bublex
        restart: unless-stopped
        init: true
        stop_grace_period: 30s
        env_file: .env                     # every setting in .env reaches Bublex
        ports:
          - "${BUBLEX_BIND:-127.0.0.1}:${BUBLEX_PORT:-8000}:8000"
        volumes:
          - ${BUBLEX_DATA:-bublex-data}:/data
          - ${BUBLEX_BACKUPS:-bublex-backups}:/backups
        extra_hosts:
          - "host.docker.internal:host-gateway"
        security_opt:
          - no-new-privileges:true
        cap_drop:
          - ALL
        cap_add:          # only for the start: own the two folders, then run as PUID:PGID
          - CHOWN
          - DAC_OVERRIDE
          - FOWNER
          - SETUID
          - SETGID

    volumes:
      bublex-data:
        name: bublex-data
      bublex-backups:
        name: bublex-backups
    ```

    And `.env` next to it. Every line is optional; delete what you do not need:

    ```bash
    # The image: a fixed version instead of the newest
    BUBLEX_IMAGE=docker.io/aseelert/bublex:2.5.0

    # Your own folders instead of Docker volumes, and who owns the files (id your-user)
    BUBLEX_DATA=/srv/bublex/data
    BUBLEX_BACKUPS=/srv/bublex/backups
    PUID=1000
    PGID=1000
    TZ=Europe/Berlin

    # Open it to the network, with a self-signed HTTPS certificate
    BUBLEX_BIND=0.0.0.0
    BUBLEX_TLS=selfsigned
    BUBLEX_TLS_NAMES=nas.lan,192.168.1.20
    BUBLEX_PUBLIC_URL=https://nas.lan:8000

    # Ollama on another computer
    OLLAMA_BASE_URL=http://192.168.1.30:11434
    ```

    Start it:

    ```bash
    docker compose up -d
    ```

    After you change `.env`, run `docker compose up -d` again; Compose starts the container anew with the new settings.

The `compose.yaml` of the repository is the advanced file with the HTTPS and Ollama extras of the next sections (`docker/compose.tls.yaml`, `docker/compose.caddy.yaml`, `docker/compose.ollama.yaml`); it passes only the main settings, not every line of `.env`. To use it instead: `curl -fsSLO https://raw.githubusercontent.com/aseelert/bublex/main/compose.yaml`.

Then:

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

To use your own folders instead, use the **Advanced** file of [Start it](#start-it) and put the folders into `.env` next to `compose.yaml` ([Docker variables](docker-variables.md) lists every setting, [`docker/env.example`](https://github.com/aseelert/bublex/blob/main/docker/env.example) is a commented sample):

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

and open `http://<name-or-address-of-the-machine>:8000`, or better `https://` after the next section.

!!! warning "Switch HTTPS on first"
    Without HTTPS the password travels unprotected on the network. Before other machines use Bublex, pick one of the three ways in the next section.

## HTTPS

Three ways. Pick the one that fits where Bublex runs.

The second and third way use an extra Compose file from the `docker` folder of the repository. Without a checkout, fetch them next to `compose.yaml` first:

```bash
mkdir -p docker
for f in compose.tls.yaml compose.caddy.yaml Caddyfile \
         compose.ollama.yaml compose.build.yaml env.example; do
  curl -fsSL -o "docker/$f" "https://raw.githubusercontent.com/aseelert/bublex/main/docker/$f"
done
```

| Way | Good for | The browser |
|---|---|---|
| **Self-signed certificate** | A quick, encrypted start in your home network | Warns once; you compare a fingerprint and accept |
| **Your own certificate** | You already have a certificate for the name of your NAS or server | No warning |
| **Caddy in front** | A public name with a free Let's Encrypt certificate, or a home network with Caddy's own authority | No warning (home network: after you install Caddy's root certificate once) |

### Self-signed certificate

Bublex makes the certificate itself. In `.env`:

```bash
BUBLEX_BIND=0.0.0.0
BUBLEX_TLS=selfsigned
BUBLEX_TLS_NAMES=nas.lan,192.168.1.20
```

`BUBLEX_TLS_NAMES` lists every name and address you open Bublex with. Then:

```bash
docker compose up -d
```

Open `https://nas.lan:8000`. The browser warns that it does not know who made the certificate. Compare the SHA-256 fingerprint it shows with the one in the log, then accept:

```bash
docker compose logs bublex | grep fingerprint
```

The certificate is valid for 397 days and is renewed at a start in its last 30 days; the browser then asks once more. It is kept in the data folder (`config/tls`).

### Your own certificate

Put the certificate (with its chain) and the private key (without a password) into one folder, and name it in `.env`:

```bash
BUBLEX_BIND=0.0.0.0
BUBLEX_CERTS=/volume1/docker/bublex/certs
BUBLEX_TLS_CERT_FILE=fullchain.pem
BUBLEX_TLS_KEY_FILE=privkey.pem
```

```bash
docker compose -f compose.yaml -f docker/compose.tls.yaml up -d
```

Open `https://<name in the certificate>:8000`.

- The two file names above are the defaults; leave the lines out if yours are named like that.
- The key file may belong to root and be readable by nobody else. The folder is mounted read-only.
- Bublex checks the two files before it starts and refuses to start if they are missing, do not belong together or have run out. The log says which.
- After you renew the certificate, run `docker compose restart bublex`.

### Caddy in front

[Caddy](https://caddyserver.com) is a small web server that gets and renews certificates by itself. It answers on ports 80 and 443 and passes the requests to Bublex.

For a **public name** (the name points to your machine, and ports 80 and 443 reach it from the internet), in `.env`:

```bash
BUBLEX_DOMAIN=notes.example.com
BUBLEX_ACME_EMAIL=you@example.com
```

For a **name in your home network**, leave the e-mail out. Caddy then makes its own certificate authority:

```bash
BUBLEX_DOMAIN=nas.lan
```

Start both:

```bash
docker compose -f compose.yaml -f docker/compose.caddy.yaml up -d
```

Open `https://notes.example.com` (or `https://nas.lan`).

- In the home network the browser trusts the certificate after you install Caddy's root certificate once on each device. Copy it out with `docker cp bublex-caddy:/data/caddy/pki/authorities/local/root.crt bublex-root.crt`.
- The Bublex port itself stays on `127.0.0.1` of the machine; other machines reach Bublex only through Caddy. Leave `BUBLEX_BIND` unset.
- Bublex believes only Caddy when it says which browser a request comes from (`BUBLEX_TRUSTED_PROXIES`). That keeps the slow-down for wrong passwords per browser.
- If the address range `172.31.250.0/24` is already used on your machine, set `BUBLEX_SUBNET` and `BUBLEX_PROXY_IP` in `.env`.
- When you add or remove this file later, run `docker compose down` first, so the network is made again.

### Good to know about HTTPS

- With HTTPS the login cookie is marked so the browser never sends it over plain HTTP.
- With its own certificate or a self-signed one, port 8000 speaks only HTTPS. `http://...:8000` then does not answer.
- An MCP client or a script must trust the certificate too. With a self-signed certificate most refuse; use your own certificate or Caddy for those.
- You already run another proxy (nginx, Traefik, the NAS's own)? Point it at `http://127.0.0.1:8000`, let it pass the `Host` name, `X-Forwarded-For` and `X-Forwarded-Proto`, and set `BUBLEX_TRUSTED_PROXIES` to the address the proxy connects from.

## Use the Mac app with a container

The [Bublex Mac app](install-macos.md#the-bublex-mac-app) can show a Bublex that runs somewhere else: a container on the same Mac, a NAS, a home server. The app then only connects. Start, stop, update and logs stay with the container.

1. In the app open **Settings… → Server** and choose **On another machine**.
2. Enter the address, for example `https://nas.lan:8000`, and click **Connect**. Another machine needs `https://`. Plain `http://` works only for a Bublex on this Mac (`http://localhost:8000`).
3. With a self-signed certificate the app shows the certificate's **SHA-256 fingerprint**. Compare it with the one in the container's log, then click **Trust This Certificate**:

    ```bash
    docker compose logs bublex | grep fingerprint
    ```

    A container on this Mac (`localhost`) needs no such step. With your own certificate or Caddy with a public certificate there is nothing to compare either.
4. The window opens and asks for the Bublex password, like a browser.
5. For the menu bar (desktop notifications, quick capture, **Copy Claude Code Command**) enter the password once under **Menu bar: notifications and capture** and click **Sign In**. The app does not keep the password. It keeps a token in your Mac's Keychain, and the window is logged in at the same time. You see the token in Bublex under **Settings → Security** as *Mac app (name of your Mac)*. **Sign Out** ends it on the server and removes it from the Keychain.
6. If the server asks for a [code from an authenticator app](../settings/security.md#a-code-from-an-authenticator-app-second-step), a **Code** field takes the place of the password after you click **Sign In**. Open the authenticator app, type the 6-digit code for Bublex and click **Sign In** again. **Cancel** goes back to the password.

Good to know:

- If the server later shows another certificate, the app stops and says so. Trust the new one only if you set the server up again yourself. A renewed self-signed certificate keeps its key, so the app goes on without asking.
- With the code from an authenticator app on: a wrong code shows **Wrong code.** and you can type the next one. Too many wrong tries are slowed down as on the login page, and the app shows the server's text (*Too many wrong tries. Try again in 30 seconds.*). If you take longer than 5 minutes, or five codes in a row are wrong, the app asks for the password again. Each code works once: if you just used a code in the browser, wait for the next one. The app does not keep the code, and it holds the password in memory only until the code step ends.
- When the server does not answer, the window says why and tries again by itself every two seconds.
- The menu shows **Connected to** with the server name. Start, Stop, Restart and the logs are hidden: they belong to the machine that runs Bublex.
- Back to a Bublex on this Mac: **Settings… → Server → On this Mac**. The address and the trusted certificate are kept.

## AI (Ollama)

The container uses the Ollama of the machine it runs on, at `http://host.docker.internal:11434`.

- **Mac, Windows (Docker Desktop, OrbStack):** works when the Ollama app runs.
- **Linux, NAS:** Ollama must listen on more than `127.0.0.1` (start it with `OLLAMA_HOST=0.0.0.0`).
- **Ollama on another machine:** set `OLLAMA_BASE_URL=http://that-machine:11434` in `.env`.
- **Podman:** the host is called `host.containers.internal`; set `OLLAMA_BASE_URL=http://host.containers.internal:11434`.
- **No Ollama at all (a NAS without a strong CPU or graphics card):** let a provider write the text instead. Add Claude or an OpenAI-compatible server under **Settings → AI & prompts → External AI providers**, switch on **Settings → Admin → Features → External models for AI features**, then choose it once under **Settings → AI → Models per feature → Default for all features**. The text of the notes that go into a request leaves your network, see [Choose the model per feature](../features/ai-services.md#choose-the-model-per-feature).
- **Ollama in a container too:** `docker compose -f compose.yaml -f docker/compose.ollama.yaml up -d`. The file shows how to pull the two models. Without a graphics card in the container this is slow.

Without Ollama Bublex works; only the AI functions wait. On a NAS without AI, switch **AI** (or only **Search by meaning (vector store)**) off in Settings → Admin → Features: Bublex then runs without the vector store and finds notes by words, see [Search without meaning](../features/search.md#search-without-meaning).

## Bring your existing data

1. On the old computer make a backup: Settings → Backup → **Run backup now**.
2. Copy the backup files into the backup folder of the container.
3. Start the container, set the password, and on the welcome dialog choose **Restore an existing database**.

For an encrypted backup you need its passphrase.

A database made with a newer SQLite (for example on a Mac) can have a word index that the older SQLite in the container cannot read. Bublex rebuilds that index from your notes automatically when the container starts; the notes themselves are not changed.

## Update

Make a backup first (Settings → Backup → **Run backup now**). Then, in the folder with `compose.yaml`:

```bash
docker compose pull
```

```bash
docker compose up -d
```

Your data stays in the two folders; database migrations run when the container starts. Settings → Admin shows these commands too. "Update now" in the app is not available in a container, because the program is part of the image.

- `latest` is the newest release. To stay on one version, set `BUBLEX_IMAGE=docker.io/aseelert/bublex:2.5.0` in `.env`, and change the number when you want to update. `2.5` follows the fixes of 2.5.
- The releases and what changed: [Changelog](../changelog.md).
- You built the image yourself? See [Build the image yourself](#build-the-image-yourself).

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
docker run -d --name bublex \
  --restart unless-stopped --init \
  -p 127.0.0.1:8000:8000 \
  -v bublex-data:/data \
  -v bublex-backups:/backups \
  --add-host host.docker.internal:host-gateway \
  -e TZ=Europe/Berlin \
  docker.io/aseelert/bublex:latest
```

Add more settings with `-e NAME=value` ([Docker variables](docker-variables.md)). To update: `docker pull docker.io/aseelert/bublex:latest`, then `docker rm -f bublex` and the same `docker run` again; the data stays in the two volumes.

## Build the image yourself

Only needed when you change the code or cannot reach Docker Hub. You need the Bublex folder (`git clone https://github.com/aseelert/bublex.git`) and about 2 GB of disk space for the build. In that folder:

```bash
docker compose -f compose.yaml -f docker/compose.build.yaml up -d --build
```

The first build takes a few minutes. `docker/compose.build.yaml` names the image `bublex:local` and sets the update command shown in Settings to `git pull` and the same build. Add the HTTPS or Ollama files with more `-f` as usual. To update: `git pull`, then the same command.

Without Compose:

```bash
docker build -t bublex:local .
```

To move the image to a NAS that cannot build it, build for its processor and copy the file:

```bash
docker buildx build --platform linux/amd64 -t bublex:local --load .
```

```bash
docker save bublex:local | gzip > bublex-image.tar.gz
```

On the NAS, load `bublex-image.tar.gz` as an image and start a container from it with the two folders and the port.

## Podman

The same `compose.yaml` works with Podman: tried with Podman 5.8 on a Mac (see [What was tried](#what-was-tried)). The differences:

- Start it with `podman compose up -d`. `podman compose` hands the file to a compose program: `docker-compose` when it is installed, otherwise `podman-compose`. On a Mac, start the Podman machine first (`podman machine start`).
- Read the setup code with `podman compose logs bublex | grep "Setup code"` or `podman exec bublex cat /data/config/setup-code.txt`. The setup page notices Podman and shows the `podman compose` command. In [Everyday commands](#everyday-commands) and in Settings → Admin replace `docker` with `podman`, for example `podman exec -it bublex python -m app.auth_cli reset-password`.
- **Health:** Podman drops the `HEALTHCHECK` of an image it builds in its own format (OCI), which is what `podman-compose` and `podman build` do. `compose.yaml` therefore repeats the health check, so `podman ps` shows `healthy` as well. Without Compose, start the container with `--health-cmd "python -m app.container health"`, or build with `podman build --format docker`.
- **Ollama on the host:** the line `host.docker.internal:host-gateway` in `compose.yaml` needs Podman 5.3 or newer. With an older Podman remove the `extra_hosts` lines and set `OLLAMA_BASE_URL=http://host.containers.internal:11434`.
- **Rootless Podman** (the normal case) maps the users of the container to a range of your own user. Named volumes (the default) just work. With your own folders (`BUBLEX_DATA`), the files in them belong to that range on the host, not to your user; that is expected. On a Mac the folders must be under `/Users`, which the Podman machine shares.
- **Pull or build fails with `unable to retrieve auth token: invalid username/password`:** an old Docker Hub login is stored for Podman. Run `podman logout docker.io` and try again; the images are public.
- **After a restart of the computer** Podman does not start containers by itself, also with `restart: unless-stopped`: on a Mac run `podman machine start`, then `podman compose up -d`; on Linux enable `podman-restart.service` for your user.

## Synology

Tried on a DS918+ with DSM 7.4 and **Container Manager** (it brings Docker and Compose).

1. Switch on SSH (Control Panel → Terminal & SNMP) and log in as an administrator. `docker` is in `/usr/local/bin`; if `docker` is not found, run `export PATH=$PATH:/usr/local/bin` or use `sudo`.
2. Make a folder, for example `/volume1/docker/bublex/app`, put `compose.yaml` into it (`curl -fsSLO https://raw.githubusercontent.com/aseelert/bublex/main/compose.yaml`), and make two folders next to it: `data` and `backups`.
3. Write `.env` in that folder:

    ```bash
    BUBLEX_DATA=/volume1/docker/bublex/data
    BUBLEX_BACKUPS=/volume1/docker/bublex/backups
    PUID=1024            # id your-user shows the numbers
    PGID=100
    BUBLEX_BIND=0.0.0.0
    BUBLEX_TLS=selfsigned
    BUBLEX_TLS_NAMES=192.168.1.20,nas.lan
    TZ=Europe/Berlin
    ```

4. `docker compose up -d`. Compose pulls the `amd64` or `arm64` image that fits the NAS.
5. Open `https://<address of the NAS>:8000` and set the password with the setup code (`docker compose logs bublex`).

**AI on a NAS.** A NAS processor is too slow for a language model, so do not run the Ollama container there. Either point `OLLAMA_BASE_URL` in `.env` to an Ollama on another computer in your network (it must listen on more than `127.0.0.1`, see [AI (Ollama)](#ai-ollama)), or switch AI off in Settings → Admin → Features (**AI**): Bublex then works without it, search by words included, and the Doctor does not report Ollama as missing.

## What was tried

| What | Result |
|---|---|
| Docker (OrbStack) on a Mac with Apple Silicon, Docker volumes and folders on the Mac | Works: build, start check, setup code and login, HTTPS in the three ways (Caddy with its own authority, not with Let's Encrypt) |
| Image for Intel/AMD (`amd64`), built and started on the same Mac | Starts and answers; not tried on such a machine |
| `compose.yaml` and the three extra files (`compose.tls.yaml`, `compose.caddy.yaml`, `compose.ollama.yaml`), read by Compose 2.40 | Valid (18.12.2026) |
| **Podman** (5.8.11 on a Mac with Apple Silicon, rootless, `podman compose` with docker-compose 5.5) | **Works** (18.12.2026): build, `healthy`, setup page with the `podman` command, setup code and login, a note embedded through Ollama on the host (`host-gateway`) and found by search, backup to `/backups` and its check, restart of the container and of the Podman machine with data and search index intact, self-signed HTTPS |
| **Synology DS918+** (DSM 7.4.1, Intel, 8 GB, Container Manager with Docker 24 and Compose 2.20), folders on the NAS, self-signed HTTPS, no Ollama | **Works** (18.12.2026): built on the NAS in about 8 minutes, `healthy` within a minute, about 170 MB of memory at rest; the page loads from the network, every API call asks for the login, a backup is written to `/backups`, the search index opens in the data folder. AI was not tried there: see [Synology](#synology). |
| **QNAP or another NAS** | **Not tried** |
| **Data or backup folder on a network share (SMB, NFS)** | **Not tried**: no share of a NAS was mounted on the test Mac. The start check that refuses a data folder without working file locks is covered by the automatic tests only. Keep the data folder on a local disk; the backup folder may be a share. |
| Windows | Not tried |

If you run Bublex on another NAS or on a network share, a short note in an [issue](https://github.com/aseelert/bublex/issues) helps: which system, what worked, what did not.

## Good to know

- **What is in the image:** the backend, the built web interface and the Python packages, on Debian, for Intel/AMD (`amd64`) and ARM (`arm64`) processors. No data. Tags: the version (`2.5.0`), the minor version (`2.5`) and `latest`.
- **Not root:** the container starts as root only to make the two folders belong to `PUID:PGID`, then runs Bublex as that user without any extra rights.
- **Health:** Docker shows the container as `healthy` when `http://localhost:8000/health` answers. The check is in the image and, for Podman, in `compose.yaml` too.
- **MCP:** the address is `http(s)://<machine>:8000/mcp` with the token from Settings → MCP.
- **The Mac app** can be the window for a container: see [Use the Mac app with a container](#use-the-mac-app-with-a-container).
- **Fonts:** the web interface loads its font from Google Fonts when the browser is online; offline it uses the system font.

## For developers

- Image: [`docker.io/aseelert/bublex`](https://hub.docker.com/r/aseelert/bublex), built from the release tag for `linux/amd64` and `linux/arm64` (`docker buildx build --platform linux/amd64,linux/arm64 --build-arg APP_VERSION=… --build-arg APP_GIT_COMMIT=… --push`). Its Docker Hub description is `docker/DOCKERHUB.md`.
- Every variable: [Docker variables](docker-variables.md).
- Files: `Dockerfile`, `compose.yaml`, `docker/compose.build.yaml`, `docker/entrypoint.sh`, `docker/env.example`, `docker/compose.tls.yaml`, `docker/compose.caddy.yaml`, `docker/Caddyfile`, `docker/compose.ollama.yaml`, `.dockerignore`.
- Settings the image sets: `BUBLEX_INSTALL=docker`, `BUBLEX_LOGIN=required`, `BUBLEX_ALLOWED_HOSTS=*`, `BUBLEX_SERVE_FRONTEND=1`, `BUBLEX_DATA_DIR=/data`, `BUBLEX_STATE_DIR=/data/config`, `BUBLEX_LOG_DIR=/data/logs`, `BACKUP_DIR=/backups`, `BUBLEX_SECRET_STORE=file`.
- `BUBLEX_ALLOWED_HOSTS=*` accepts every host name, because a container cannot know under which name it is reached. It is honoured only together with `BUBLEX_LOGIN=required`; without the forced login it is ignored and the host names must be listed.
- `BUBLEX_STATE_DIR` is one folder for what normally lives in `~/.bublex` and `~/.config/bublex`.
- The container starts with `python -m app.container serve` (`backend/app/container.py`): the storage check (`BUBLEX_SKIP_STORAGE_CHECK=1` switches it off), then HTTPS from `backend/app/tls.py`, then uvicorn. The health check is `python -m app.container health`.
- HTTPS settings: `BUBLEX_TLS=selfsigned` with `BUBLEX_TLS_NAMES`, or `BUBLEX_TLS_CERT` and `BUBLEX_TLS_KEY` (paths in the container). `BUBLEX_TRUSTED_PROXIES` is a comma separated list of addresses or ranges; only from those is `X-Forwarded-For` believed (only its last entry that is not a trusted proxy) and `X-Forwarded-Proto: https`, so addresses Bublex builds itself stay on `https://`.
- The files of the web interface are sent gzip-compressed when the browser accepts it (`backend/app/frontend_static.py`); API answers are not. Caddy compresses everything.
- The version shown in the app comes from the build arguments `APP_GIT_COMMIT` and `APP_GIT_BRANCH`: `APP_GIT_COMMIT=$(git rev-parse --short HEAD) docker compose -f compose.yaml -f docker/compose.build.yaml build`.
