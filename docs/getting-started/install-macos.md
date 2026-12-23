# Install on macOS

This guide takes you from a fresh Mac to Bublex running in your browser. It takes about 15 minutes, most of it waiting for downloads.

Not sure this is the right way for you? [Which way to install](choose-install.md) compares all ways.

!!! tip "Fastest way: Homebrew"
    `brew install bublex` installs Bublex itself, with its Python environment and web interface, in one step. See [Install with Homebrew](install-homebrew.md). This page describes the install from source with `git clone`, which developers need and which the Mac app build uses.

Here you install Bublex with `git clone` and start it with one script. Homebrew is only used for the tools Bublex needs (Python, Node, Git).

## The short version

```bash
# 1. Tools
brew install python@3.11 node git
brew install ollama            # then open the Ollama app once

# 2. Get Bublex into a folder you keep
mkdir -p ~/GitHub && cd ~/GitHub
git clone https://github.com/aseelert/bublex.git
cd bublex

# 3. Set it up (Python environment and web packages)
./scripts/bublex.sh setup

# 4. The two AI models (one-time download, a few GB)
ollama pull llama3.2
ollama pull mxbai-embed-large

# 5. Check the setup, then start it
./scripts/bublex.sh doctor
./scripts/bublex.sh start
```

`doctor` checks the ports, Ollama and the two models and tells you what is missing. Then open <http://localhost:5173>. The steps below explain each part.

!!! note "Before you start"
    Have a look at the [Requirements](requirements.md). You need a few GB of free disk space for the AI models, and 16 GB of memory is recommended.

## 1. Install the tools

=== "With Homebrew (recommended)"

    If you do not have Homebrew yet, install it from [brew.sh](https://brew.sh):

    ```bash
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    ```

    Then install Python, Node and Git:

    ```bash
    brew install python@3.11 node git
    ```

=== "Manual downloads"

    - **Python 3.11**: [python.org/downloads](https://www.python.org/downloads/) (install the `.pkg`)
    - **Node.js 18 or newer**: [nodejs.org](https://nodejs.org/)
    - **Git**: comes with the Xcode Command Line Tools, `xcode-select --install`

**Ollama:** download it from [ollama.com](https://ollama.com) (or `brew install ollama`) and open it once. It then runs in the menu bar and answers at `http://localhost:11434`.

Check that everything is there:

```bash
python3.11 --version
node --version
git --version
ollama --version
```

## 2. Get the code

Put Bublex in a folder you will keep. We recommend `~/GitHub`: the menu bar app finds it there by itself, and the update steps in the app name this folder.

```bash
mkdir -p ~/GitHub
cd ~/GitHub
git clone https://github.com/aseelert/bublex.git
cd bublex
pwd        # shows the full path, for example /Users/you/GitHub/bublex
```

Run all further commands **inside this folder**. Do not move or rename it later: your data (the `database/` folder), the update commands and the menu bar app all point to it. If you want it somewhere else, clone again and copy `database/` over while Bublex is stopped.

## 3. Set up Bublex

One command creates the Python environment (`backend/venv`, with Python 3.11), installs the backend packages and runs `npm install` for the web interface:

```bash
./scripts/bublex.sh setup
```

You can run it again at any time. It repairs a broken environment, for example after a Python upgrade. `start` also installs missing packages by itself when the package lists change.

??? note "Doing it by hand instead"
    ```bash
    python3.11 -m venv backend/venv
    backend/venv/bin/pip install --upgrade pip
    backend/venv/bin/pip install -r backend/requirements.txt
    cd frontend && npm install && cd ..
    ```
    The environment must be at exactly `backend/venv`; a `backend/.venv` is ignored.

## 4. Download the AI models

```bash
ollama pull llama3.2            # writes summaries, rewrites and answers
ollama pull mxbai-embed-large   # search by meaning
ollama list
```

You can pick another writing model later in **Settings → AI & prompts**. Keep `mxbai-embed-large` for search.

## 5. Start Bublex

=== "Script (recommended)"

    ```bash
    ./scripts/bublex.sh start
    ```

    It starts the backend (port 8000) and the web interface (port 5173), waits until both answer and writes logs to `.run/logs/`. Other commands:

    ```bash
    ./scripts/bublex.sh status            # what runs: backend, web, MCP, Ollama
    ./scripts/bublex.sh stop              # stop everything
    ./scripts/bublex.sh restart           # stop and start again
    ./scripts/bublex.sh logs backend -f   # follow a log
    ```

    `status` looks like this:

    ```text
      ● Backend   running  pid 2246      http://localhost:8000  API docs: /docs
      ● Frontend  running  pid 53010     http://localhost:5173
      ● MCP       ...                    http://localhost:8000/mcp
      ● Ollama    connected, 6 models    http://localhost:11434  chat: llama3.2
      ● Python    Python 3.11.x          .../backend/venv
    ```

    The script never stops a program it does not recognise as Bublex. If another app uses a port, it says so. To use other ports:

    ```bash
    BACKEND_PORT=8001 FRONTEND_PORT=5174 ./scripts/bublex.sh start
    ```

=== "Mac app"

    The Bublex Mac app (Apple Silicon) starts and stops Bublex for you and shows it in its own window. See [The Bublex Mac app](#the-bublex-mac-app) below.

=== "Two terminals"

    ```bash
    # Terminal 1: backend
    cd backend
    venv/bin/python -m uvicorn app.main:app --reload --port 8000
    ```

    ```bash
    # Terminal 2: web interface
    cd frontend
    npm run dev
    ```

## 6. Open the app

Open **<http://localhost:5173>**. On the first start Bublex asks [where to keep your data and backups](starter-databases.md#choose-where-your-data-lives), then offers example data, so you can look around right away, or an empty start. Then follow the [Quick start](quickstart.md).

The backend's interactive API documentation is at `http://localhost:8000/docs`.

## The Bublex Mac app

The Mac app puts Bublex in your menu bar and opens it in its own window instead of a browser tab. It is only a remote control for `scripts/bublex.sh`, so the terminal and the app always agree.

### Do I have to build it myself?

No. The repository contains a ready-made app for Apple Silicon Macs: `macos-menu-app/prebuilt/Bublex-macos-arm64.zip` (about 500 KB). One command installs it, and you do not need Xcode:

```bash
./macos-menu-app/quick-build.sh --prebuilt
```

It unpacks the app, quits a running copy, copies it to `/Applications/Bublex.app` and starts it. Bublex itself keeps running. The app has nothing personal inside: it finds your Bublex folder by itself (or you set it in its settings) and keeps its settings on your Mac.

Build it yourself only when you have an Intel Mac or changed the app's code (see below).

**You need:** an Apple Silicon Mac (`uname -m` prints `arm64`), macOS 14 or newer, and the Bublex folder with `./scripts/bublex.sh setup` done. To build the app yourself you also need **Xcode 15 or newer** from the App Store, opened once to accept its licence; the Command Line Tools alone cannot build an app.

### Install it

Choose one way:

**A. Ready-made app (no Xcode).** `./macos-menu-app/quick-build.sh --prebuilt`, as above.

**B. Build it yourself, one command.** It builds the app, quits a running copy, copies it to `/Applications/Bublex.app` and starts it. Bublex itself keeps running.

```bash
./macos-menu-app/quick-build.sh --install
```

**C. Build, then copy it yourself.**

1. Build without installing: `./macos-menu-app/quick-build.sh --no-install`
2. Open the folder with the finished app: `open macos-menu-app/.build/Build/Products/Release`
3. Drag **Bublex.app** into **Applications** (press `Shift-Cmd-A` for a second Finder window). Choose *Replace* if an older one is there.
4. Open **Bublex** from Applications.

An app you built yourself or installed with `--prebuilt` opens without a warning, because a file from your own clone has no download mark. If the zip reaches you by download, mail or AirDrop instead, macOS may block the first start: see the next section. Add it to **System Settings → General → Login Items** to start it when you log in.

### Capture from the menu bar

Besides start and stop, the Mac app has a **Capture** submenu:

- **Capture Clipboard as Note** (also **Control-Option-Command-B**): the text on the clipboard, a mail or a calendar invitation, becomes a note. See [E-mail capture](../features/email-capture.md).
- **Create Meeting Note from Next Event**: reads your Mac calendar and creates the note for the next event. macOS asks once for calendar access. See [Calendar](../features/calendar.md).

Both work with the Bublex on this Mac or, after **Sign In** in the settings, with a Bublex on another machine. With **Require login** on they sign in with the token file `~/.bublex/local-api.token`, like the scripts; when Bublex does not take it, the menu says **Not signed in: notifications and capture are paused** and a capture tells you the same. After updating from an older app, install the new app once (`./macos-menu-app/quick-build.sh --install`).

### Use a copy from someone else

This also applies to the ready-made zip when you copy it by hand instead of using `--prebuilt`.

1. Get `Bublex.app` from a colleague, zipped (in Finder: right-click → *Compress*) so it arrives in one piece.
2. Double-click the zip and drag **Bublex.app** into **Applications**.
3. Open it. The app is not signed with an Apple developer account, so macOS blocks the first start of a copy that came by download, mail or AirDrop. Open **System Settings → Privacy & Security**, scroll down to the message about Bublex and choose **Open Anyway**. You are asked only once.

    If you prefer Terminal, this removes the download mark instead: `xattr -dr com.apple.quarantine /Applications/Bublex.app`

4. Only take the app from someone you trust, and from the same Bublex version as your folder: a newer folder may need a newer app. When the [changelog](../changelog.md) mentions the Mac app, get a fresh copy or build it.

If your clone is not in `~/GitHub/bublex`, `~/Documents/bublex` or `~/Projects/bublex`, open **Settings…** (⌘,) in the app, tab **Server**, and set the **Folder**.

### What the menu offers

Once **Bublex.app** is in Applications and running, the Bublex icon sits in the menu bar. Click it to open this menu:

![The Bublex menu in the macOS menu bar: status, Open Bublex, Open in Browser, Restart, Stop, Service Status, Connect AI Clients, Troubleshooting, Settings and Quit](../assets/screenshots/macos-menu-app.png){ width="260" }

**Desktop Notifications** in the menu switches native notifications for the Today digest on or off and sends a test; see [Today and the bell](../features/today-and-notifications.md#desktop-notifications-mac-app).

- A **status line** with a green dot when everything runs
- **Open Bublex** (⌘O) and **Open in Browser**
- **Restart Bublex** (⌘R): always restarts backend and web interface together
- **Start Bublex** or **Stop Bublex**, whichever fits
- **Service Status**: backend, web interface, MCP and Ollama with their addresses
- **Connect AI Clients**: copy the MCP address or the ready `claude mcp add` command with your token
- **Troubleshooting**: open the logs, restart only the backend or only the web interface
- **Settings…** (⌘,) and **Quit Bublex** (⌘Q)

### Settings of the app

- **General:** what happens when Bublex opens (open the window, or start the services in the background) and when it quits (stop the services; off by default, so AI clients can still reach your notes), the Dock icon and notifications.
- **Server:** where Bublex runs. **On this Mac:** the Bublex folder, the ports (8000 and 5173 by default, applied at the next restart) and the window address. **On another machine:** the address of a container, NAS or server; the app then only connects. See [Use the Mac app with a container](install-docker.md#use-the-mac-app-with-a-container). Also how often the status is checked, and **Restore Defaults** (it keeps the server address).

In the app window, ⌘R reloads, ⌘[ and ⌘] go back and forward, and ⌘W hides the window while Bublex keeps running in the menu bar. Downloads ask where to save; links to other websites open in your default browser.

**Remove it:** delete `/Applications/Bublex.app` and, if you added it, remove it from the Login Items. Your data is not touched.

### No notifications?

The app checks the [Today digest](../features/today-and-notifications.md#desktop-notifications-mac-app) every 15 minutes and announces each item once. Open **Settings… → General** (or the menu **Desktop Notifications → Status and Settings…**). Under **Today digest** you see:

- **macOS permission**: *Allowed*, *Not allowed* or *Not asked yet*. **Notification Settings…** opens System Settings at Bublex. Switch on **Allow notifications** and choose **Banners** or **Alerts**.
- **Last check**: when the app last looked and what came out, for example *Nothing new*, *Quiet hours*, *Not signed in* or *Bublex did not answer*. **Check Now** looks right away, also in quiet hours.

Then go through this list:

1. **Send a test.** Menu **Desktop Notifications → Test notification**. If macOS asks, choose **Allow**. The last check then says whether macOS took it.
2. **A Focus is on.** When a Focus (Do Not Disturb, Work, Sleep, …) is active, macOS holds back the banners of every app the Focus does not allow. The notification still lands in Notification Center (click the date in the menu bar). Add **Bublex** to the allowed apps of that Focus: **Focus…** in the settings opens the right place. Bublex does not send "time-sensitive" notifications that get through a Focus by themselves: the ready-made app is not signed by Apple, which that needs.
3. **Nothing new.** Each item is announced once. An item that was already announced comes back only when it changes (for example an activity that becomes overdue). Items that macOS did not take (no permission) are not counted as announced; they come with the next check after you allowed notifications.
4. **Quiet hours.** Between 22:00 and 07:00 (the default) nothing is checked. Change the hours in **Settings… → General**; the same start and end hour turns quiet hours off.
5. **Switched off.** **Desktop Notifications → Notifications: on** in the menu, and **Settings → Admin → Features → Today digest** in Bublex.
6. **Not signed in.** With **Require login** on, the menu shows **Not signed in: notifications and capture are paused** when Bublex does not take the app's token. See [Security and login](../settings/security.md).

The app writes the reason of every failed check to its own log, `~/Library/Logs/Bublex/mac-app.log` (menu **Desktop Notifications → Show App Log**). Tokens are never written there.

## If something goes wrong

!!! warning "A port is in use"
    Start with other ports (`BACKEND_PORT` / `FRONTEND_PORT`), or stop the program that uses the port and try again.

!!! note "The backend does not start"
    Run `./scripts/bublex.sh setup`. It creates `backend/venv` with Python 3.11 and installs the packages. If it cannot find Python 3.11, install it with `brew install python@3.11`.

!!! tip "Read the logs"
    `.run/logs/backend.log` and `.run/logs/frontend.log` show what went wrong at start. More help is in [Troubleshooting](../troubleshooting.md).

## Next step

Continue with the **[Quick start](quickstart.md)**.
