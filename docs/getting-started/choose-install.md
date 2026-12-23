# Which way to install

Bublex can run in a few different ways: installed with Homebrew on a Mac, from source with the command line, in a container on a computer, home server or NAS, or from source on Windows. On a Mac, the Bublex Mac app can show any of them in its own window. This page helps you pick the way that fits you, with the good and the less good sides of each. Have a look at the [Requirements](requirements.md) first; when you have chosen, the last column of the first table takes you to the install guide.

## Which one is for me?

Find the line that sounds most like you. The second column is our recommendation, the third column the guide to follow.

| I want… | Take this | Guide |
|---|---|---|
| To try Bublex on my Mac with the least setup, in the browser | **Homebrew** | [Install with Homebrew](install-homebrew.md) |
| Bublex in its own window, with a menu bar icon, on my Mac | **From source + the Mac app** | [Install on macOS](install-macos.md#the-bublex-mac-app) |
| The newest changes as soon as they are merged, or to work on Bublex myself | **From source** | [Install on macOS](install-macos.md) |
| Bublex on Linux, a home server or a NAS | **Docker + the browser** | [Run in a container](install-docker.md) |
| One Bublex that I open from several computers or my phone | **Docker (or a server) with login and HTTPS**; on a Mac, the Mac app as its window | [HTTPS](install-docker.md#https) and [Use the Mac app with a container](install-docker.md#use-the-mac-app-with-a-container) |
| Bublex kept apart from everything else on my Mac | **Docker** with OrbStack, Docker Desktop or Podman | [Run in a container](install-docker.md) |
| Bublex on Windows | **From source in PowerShell** | [Install on Windows](install-windows.md) |

Not sure? On a Mac, start with Homebrew. You can move to another way later and take your data with you (see [Change your mind later](#change-your-mind-later)).

## Our recommendation per platform

Each platform has one way we suggest first. The last column says why.

| Platform and situation | Recommended | Why |
|---|---|---|
| **Mac**, you alone, the browser is fine | Homebrew | One install command, finished releases only, a backup before every upgrade, your data outside Homebrew. |
| **Mac**, you alone, you want the window and the menu bar | From source + the Mac app | The Mac app drives the Bublex folder of a source install. With a Homebrew install the app is not tested yet. |
| **Mac**, developer or tester | From source | Follows `main`; `./scripts/bublex.sh update` brings every merged change. |
| **Linux**, **NAS**, **home server** | Docker + the browser | Login always on, HTTPS built in, starts again by itself. There is no Bublex desktop app for Linux: the browser is the app. |
| **Several devices** | Docker (or a server) + login + HTTPS | Bublex runs in one place; every device opens it over HTTPS. On a Mac, the Mac app can be the window. |
| **Windows** | From source in PowerShell | The way the Windows guide describes. Docker on Windows is not tried yet. |

## Homebrew (Mac)

[Homebrew](https://brew.sh) installs Bublex as one package: the code, its Python environment and the built web interface, and Ollama unless you say otherwise. You start it with the `bublex` command and open it in the browser at <http://localhost:5173>.

**Good for:** one person on a Mac who wants Bublex running quickly and updated only to finished releases.

**Pros**

- Fewest steps: `brew install bublex`, pull the two AI models, `bublex start`.
- No Python, Node or Git setup of your own. Homebrew brings the exact package versions.
- Your data lives outside Homebrew, so `brew upgrade` and `brew uninstall` never remove it.
- `bublex doctor` checks ports, Ollama and the models before the first start.

**Cons**

- You get releases only. Changes merged after the last release reach you with the next release.
- The Mac app with a Homebrew install is not tested yet: the app expects a Bublex folder from `git clone`. Do not run the Homebrew Bublex and a Bublex started by the app at the same time; they use the same ports.
- Tried on Apple Silicon with Homebrew 7. Not confirmed yet: `brew services`, `brew test`, Intel Macs.

**Updates.** The Homebrew package follows the release tags of the repository, not the `main` branch. **Settings → Admin → Updates** and the bell tell you when a new release is out. You update in the terminal: `bublex stop`, `bublex upgrade` (a backup of the database and the search index first, then `brew upgrade bublex`), `bublex start`. A plain `brew upgrade bublex` makes no backup.

**AI (Ollama).** Homebrew installs Ollama with Bublex; add `--without-ollama` if you already run the Ollama app. The two models you pull yourself, once.

**Backups and data.** Everything is in `~/Library/Application Support/Bublex`, or in the folder you [choose at the first start](starter-databases.md#choose-where-your-data-lives): the database, the search index and backups. Daily backups are set up in [Settings → Backup](../settings/backup.md); they run while Bublex runs.

**Remote access and login.** Made for this Mac. No login on this computer unless you switch **Require login** on; any request from another computer always needs the login. See [Security and login](../settings/security.md).

**Starts by itself:** `brew services start bublex` starts it at login (not tested yet).

[Install with Homebrew](install-homebrew.md)

## From source with the command line (Mac)

You clone the repository into a folder you keep (we suggest `~/GitHub/bublex`), run `./scripts/bublex.sh setup` once and start it with `./scripts/bublex.sh start`. The backend runs on port 8000, the web interface on <http://localhost:5173>.

**Good for:** developers, testers, and everyone who wants the Mac app today.

**Pros**

- You always have the newest version of `main`, and the code to look at or change.
- The Mac app installs from the same folder without Xcode: `./macos-menu-app/quick-build.sh --prebuilt`.
- One script for everything: `start`, `stop`, `status`, `logs`, `doctor`, `update`, `reset-password`.
- Updates can run from the app itself (**Update now**).

**Cons**

- You install Python 3.11, Node.js 18 or newer, Git and Ollama yourself (about 15 minutes, most of it downloads).
- The folder must stay where it is: your data, the update commands and the Mac app all point to it.
- `main` gets every merged change, not only releases.

**Updates.** `./scripts/bublex.sh update` checks first, backs up the database and the search index, takes the new version from `main` (only a clean fast-forward), installs new packages when needed and restarts. Or switch on **Update now** in **Settings → Admin → Features** (off by default) and update from the app. See [Update Bublex](update.md).

**AI (Ollama).** Ollama runs on the same Mac, as the menu bar app or with `brew install ollama`. You pull the two models yourself.

**Backups and data.** The data lives in the Bublex folder (`database/`). Daily backups go to the folder you choose in [Settings → Backup](../settings/backup.md); every update makes its own backup first.

**Remote access and login.** As with Homebrew: no login on this Mac unless you switch it on, always a login from another computer.

**Starts by itself:** add the Mac app to **System Settings → General → Login Items**; the app can start the services in the background when it opens.

[Install on macOS](install-macos.md)

## The Mac app: a window for the other ways

The Bublex Mac app is not an install of its own. It is a small menu bar app (Apple Silicon, macOS 14 or newer) that shows a Bublex in its own window instead of a browser tab. It works in two ways, chosen in **Settings… → Server**:

| Server setting | What the app does | Tried with |
|---|---|---|
| **On this Mac** | Starts, stops and restarts the Bublex in your source folder (it runs `./scripts/bublex.sh`) | A source install |
| **On another machine** | Only connects, over `https://`, to a Bublex in a container, on a NAS or a server; start, stop and logs stay there | A container on the same Mac; not yet a real NAS |

**Good for:** Mac users who prefer an app to a browser tab, and who want desktop notifications for Today and quick capture from the menu bar.

**Pros**

- Its own window, the menu bar icon, desktop notifications, **Capture Clipboard as Note** and the next meeting note from your calendar.
- One window for a Bublex on this Mac or on another machine.
- For a self-signed certificate it shows the fingerprint to compare before it trusts the server.

**Cons**

- Apple Silicon only. Not signed by Apple: a copy that came by download, mail or AirDrop needs **Open Anyway** once.
- Installed from a source folder (`--prebuilt`). A download of the app on its own is planned, not available yet.
- **Sign In** to another machine cannot ask for the code from an authenticator app yet. Sign in before you switch the code on, or use a script token.
- The window has its own browser storage: things Bublex keeps in the browser start empty in the app.

**Updates.** When the [changelog](../changelog.md) mentions the Mac app, install the new app: `./macos-menu-app/quick-build.sh --prebuilt`.

[The Bublex Mac app](install-macos.md#the-bublex-mac-app)

## Docker (Mac, Linux, NAS, server)

Bublex runs in one container, from the ready-made image on Docker Hub ([`aseelert/bublex`](https://hub.docker.com/r/aseelert/bublex), `amd64` and `arm64`): get `compose.yaml` and run `docker compose up -d`. It works with Docker, [OrbStack](https://orbstack.dev) or Docker Desktop on a Mac, with [Podman](https://podman.io), and on a home server or NAS. The container serves the web interface itself, at <http://localhost:8000>. Your data stays outside the container, in two folders.

**Good for:** Linux, a NAS or home server, one Bublex for several devices, and Mac users who want Bublex kept apart from the rest of the computer.

**Pros**

- Nothing to install on the machine besides Docker (or Podman) and one file, `compose.yaml`. No build: the image comes ready-made from Docker Hub.
- The login is always on, and HTTPS is built in three ways: a self-signed certificate, your own certificate, or Caddy in front.
- Starts again by itself with Docker (`restart: unless-stopped`).
- Data and backups in two folders you choose; `docker compose down` keeps them.
- One port only (8000), and the Mac app can be the window.

**Cons**

- **Update now** in the app is not available: the program is part of the image.
- The data folder must be on a local disk or a Docker volume, never on a network share. Bublex refuses to start on such a folder.
- Podman does not start the container again after the computer restarts, unless you set that up (see [Podman](install-docker.md#podman)).
- Tried on a Mac with OrbStack, with Podman 5.8 on a Mac, and on a Synology DS918+. Not tried yet: QNAP, Windows, a data or backup folder on a network share, the Ollama container.

**Updates.** Make a backup first (**Settings → Backup → Run backup now**), then `docker compose pull` and `docker compose up -d` in the folder with `compose.yaml`. Database updates run when the container starts.

**AI (Ollama).** The container uses the Ollama of the machine it runs on. On Linux and a NAS, Ollama must listen on more than `127.0.0.1`. An Ollama on another computer works with `OLLAMA_BASE_URL`. On a NAS, do not run Ollama: the processor is too slow for a language model. Use an Ollama on another computer, or switch **AI** off in **Settings → Admin → Features**; Bublex then finds notes by words. Single AI features can already use Claude or an OpenAI-compatible service with your own key ([AI in your notes](../features/ai-services.md#choose-the-model-per-feature)); an outside model for all AI functions is planned ([#113](https://github.com/aseelert/bublex/issues/113)).

**Backups and data.** `/data` holds the database, search index, attachments, settings and logs; `/backups` the daily backups, at 02:00 of your time zone (`TZ`). Both are Docker volumes unless you name your own folders in `.env`. The backup folder may be a network share.

**Remote access and login.** Only the machine itself can reach it at first (`127.0.0.1`). With `BUBLEX_BIND=0.0.0.0` other machines can; switch HTTPS on first. A container always asks for the login. The second step with a code from an authenticator app is available; see [Security and login](../settings/security.md#a-code-from-an-authenticator-app-second-step).

[Run in a container](install-docker.md)

## Windows (from source)

You install Python 3.11, Node.js and Git (with `winget` or the installers) and Ollama for Windows, clone the repository and set up the backend and the web interface in PowerShell. Then you start both yourself, in two PowerShell windows, and open <http://localhost:5173>.

**Good for:** Windows users who want Bublex on their own computer.

**Pros**

- Runs on Windows with the same web interface and local AI through Ollama for Windows.
- Every step is a plain PowerShell command.

**Cons**

- No start script: `./scripts/bublex.sh` is for macOS and Linux. Both windows stay open while you use Bublex.
- No Mac app, nothing that starts Bublex at login.
- Docker on Windows is not tried yet.

**Updates.** By hand in the Bublex folder: make a backup (**Settings → Backup → Run backup now**), `git pull`, repeat the package steps of the guide when packages changed, then start both windows again.

**AI (Ollama).** Ollama for Windows runs in the background at `http://localhost:11434`. You pull the two models yourself.

**Backups and data.** The data lives in the Bublex folder (`database\`); do not move or rename it. Daily backups are set up in [Settings → Backup](../settings/backup.md).

**Remote access and login.** As on a Mac: no login on this computer unless you switch it on, always a login from another computer.

[Install on Windows](install-windows.md)

## All ways side by side

The table puts the ways next to each other. "From source" means the Mac install with `git clone`.

| | Homebrew | From source (Mac) | Docker / Podman | Windows |
|---|---|---|---|---|
| **Runs on** | Mac | Mac | Mac, Linux, NAS, server | Windows |
| **Install effort** | Lowest: a few commands | About 15 minutes, you install the tools | Docker plus one `docker compose up -d` | About as long as from source, in PowerShell |
| **Version you get** | Releases only | Newest `main` | What you pulled with `git pull` | What you pulled with `git pull` |
| **Updates** | `bublex upgrade`, backup first | `./scripts/bublex.sh update` or **Update now**, backup first | `docker compose pull` + `docker compose up -d`, backup by hand | By hand, backup by hand |
| **Starts by itself** | `brew services` (not tested yet) | Mac app in Login Items | Yes with Docker; Podman needs a step after a restart | No |
| **Mac app** | Not tested yet | Yes, **On this Mac** | Yes, **On another machine** | Not available |
| **From other devices** | Login always; bring your own HTTPS (proxy or VPN) | Login always; bring your own HTTPS | Login always; HTTPS built in | Login always; bring your own HTTPS |
| **AI (Ollama)** | On the same Mac, installed with it | On the same Mac | On the host, another computer, or off | Ollama for Windows |
| **Suits** | One person on a Mac | Developers, testers, Mac app users | Linux, NAS, server, several devices | Windows users |

## Change your mind later

Your notes are not tied to one way. To move, make a backup in **Settings → Backup → Run backup now** on the old install, copy the backup file to the new one, and on the first start choose **Restore an existing database** (for an encrypted backup you need its passphrase). The container guide describes this in [Bring your existing data](install-docker.md#bring-your-existing-data). Your login and the code from the authenticator app do not travel in a notes backup; you set them again on the new install.

## Next step

Check the [Requirements](requirements.md), then follow the guide of the way you chose: [Homebrew](install-homebrew.md), [macOS from source](install-macos.md), [Docker](install-docker.md) or [Windows](install-windows.md).
