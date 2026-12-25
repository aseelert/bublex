# Bublex for macOS

A native Mac app that shows Bublex in its own window (no browser tab, no address bar) and keeps the
local services running from the menu bar.

## What it does

- **A real window.** Bublex opens in a native window (SwiftUI + WebKit) with the title bar hidden and the traffic lights over the content. The size and position are remembered. Dictation (microphone), file uploads, downloads (a Save panel asks where, Downloads preselected, with a notification), `window.open` and the JavaScript dialogs work as in the browser. Links to other websites open in your default browser.
- **Starts what it needs.** On launch it checks the services; if they are not running it runs `scripts/bublex.sh start` (older checkouts: `scripts/bublex.sh`, which the app falls back to), shows a splash with the Bublex bubble and "Starting Bublex…", and fades the app in once `/api/admin/version` answers. If the start fails you see the last lines of the output with **Show log** and **Try again**. A restart from the menu bar shows the splash until the app's scripts answer, and a page that stays empty after loading is reloaded by itself (then explained with **Try again**) instead of leaving a grey window.
- **Stays in the menu bar.** Closing the window (⌘W) only hides it; the app and the services keep running. The menu bar item has Open Bublex, Open in Browser, Start / Stop / Restart (all or backend / frontend), Copy MCP URL, View Logs, Preferences and Quit. The Dock icon is shown while the window is open (and always unless "Show in Dock" is off).
- **Desktop notifications.** Every 15 minutes the app reads the Today digest from the local backend and posts one grouped macOS notification for new items (overdue and due activities, quiet accounts, stale opportunities, old backup). Menu: **Desktop Notifications** with **Notifications: on/off** and **Test notification**; quiet hours and the maximum number of titles are in Settings, General. A click opens Today or the item. An item counts as announced only when macOS took the notification. Settings, General shows the macOS permission, the time and result of the last check, **Check Now** and buttons for the notification and Focus settings; a failed check writes its reason to `~/Library/Logs/Bublex/mac-app.log`. Rules live in `NotificationLogic.swift`; check them with `./Tests/notification_logic_check.sh` (needs `swiftc` only).
- **Shortcuts.** ⌘R reload, ⌘[ back, ⌘] forward, ⌘, Preferences, ⌘W hide the window, ⇧⌘O open in the browser, ⌥⌘L logs (⇧⌘L is light / dark mode on the page). *Print* on a page opens the print window of macOS.
- **Nothing unsaved gets lost.** Reload, Stop, Restart and a click on a notification ask first when the open page has changes that are not saved. After a restart the window opens the same page again. Which page it opens and where it looks for the project: `WindowLogic.swift`, checked by `./Tests/window_logic_check.sh`.
- **One source of truth.** The app drives `scripts/bublex.sh`, so terminal and app always agree.
- **Or a window for another machine.** Settings → Server → *On another machine*: the app connects to a Bublex in a container, on a NAS or a server over https and starts nothing itself. A self-signed certificate is accepted only after you compared its fingerprint (this Mac itself: without asking). *Sign In* keeps a token in the Keychain for notifications, capture and the MCP command. Rules in `RemoteLogic.swift`, checked by `./Tests/remote_logic_check.sh`.

## "Instead of localhost": what this is and is not

The window replaces the **browser**, not the **server**. Bublex is still a Python backend (FastAPI, SQLite,
Milvus Lite, calls to Ollama) plus the frontend server, running as local processes on your Mac. The app hides
that (no browser, no visible URL) and starts and stops them for you, but it cannot remove them: if the
services are stopped, the window has nothing to show. By default the window loads the frontend address
`http://localhost:5173/` (the Vite dev server, or the built copy when the script runs with
`BUBLEX_FRONTEND_MODE=preview`; both proxy `/api` to the backend on port 8000). The backend does not serve
`frontend/dist` itself, so the frontend process is still needed. Change the address in **Preferences → App address**.

Because the window is a separate web view, it has its own browser storage: data that Bublex keeps in the
browser (for example assistant chat history, layout choice) starts empty in the app and is not shared with Safari or Chrome.

## Requirements

- Apple Silicon Mac, **macOS 14** or later, Xcode 15+ (or the Command Line Tools with a full Xcode)
- Bublex installed with `./scripts/bublex.sh setup` completed

## Installation

### Quick install (recommended)

```bash
./macos-menu-app/quick-build.sh --install
```

Builds the app, quits any running Synaptik or Bublex, installs to `/Applications/Bublex.app`, and removes the old `Synaptik.app` and `HorizonNotesMenu.app` if present, and launches it. On first launch Bublex imports the old Synaptik settings (see the [usage guide](USAGE_GUIDE.md#moving-from-synaptik)). Backend and frontend services keep running. Use `./quick-build.sh --no-install` to build only. `./quick-build.sh --prebuilt` installs the ready-made `prebuilt/Bublex-macos-arm64.zip` without Xcode (Apple Silicon). After a change to the app, refresh that zip with `./quick-build.sh --package` and commit it in a dedicated PR.

The app is built from source on each machine into `macos-menu-app/.build/`, which is git-ignored. No built `.app` or Xcode build output (`build/`, DerivedData, module caches) is committed, so run the script after cloning.

### From Xcode

```bash
cd macos-menu-app
open HorizonNotesMenu.xcodeproj
```

Press ⌘R to build and run. The Bublex window opens and the icon appears in your menu bar.

## Usage

Launch Bublex: the window opens (starting the services if needed). Click the menu bar icon for the menu:

- **Service status** — Backend, Frontend, MCP, Ollama (click URLs to open)
- **Control actions** — Start / Stop / Restart (all services or individual ones)
- **Quick links** — Open Bublex (window), Open in Browser, view Logs
- **Copy MCP** — Copy the "claude mcp add" command for Claude Code integration (includes the MCP token)
- **Preferences** — Project path, ports, app address, check interval, notifications, open window at launch, stop services when quitting

## How It Works

The app drives `scripts/bublex.sh` (the same script used in the terminal), ensuring terminal and menu app always agree. It:

- Runs `bublex.sh start/stop/restart/status --json` to manage services
- Monitors backend (`http://localhost:8000/health`) and frontend (`http://localhost:5173`) health
- Updates the menu display every ~5 seconds
- Creates and manages `backend/venv` and installs dependencies on first run
- Handles port conflicts gracefully

## Project Path Detection

The app auto-detects your project in `~/GitHub/bublex`, `~/GitHub/bulblex`, `~/Documents/bublex`, `~/Projects/bublex` (or the older `ibmas-horizon-notes-assistant` folder names). If your clone is elsewhere, set it in **Preferences…**.

## Troubleshooting

**Services won't start?**
- Run `./scripts/bublex.sh setup` to create `backend/venv` and install dependencies
- Verify `frontend/node_modules` exists; if not, run `cd frontend && npm install`
- Check that ports 8000 and 5173 are free: `lsof -i:8000` and `lsof -i:5173`

**Status incorrect after starting/stopping?**
- The app updates every ~5 seconds; wait a moment and check again
- Restart the menu bar app if it persists

**Can't connect to Ollama?**
- Ensure the Ollama app is running and reachable at `http://localhost:11434`
- Check **Preferences** to verify the correct port is configured

## Development

The app is built in Swift with SwiftUI. Key files:

- **LegacyMigration.swift** — one-time import of the Synaptik preferences, support folder and login item
- **HorizonNotesMenuApp.swift** — Main app delegate, menu bar menu, start-up flow, actions
- **BublexWindow.swift** — Main window, splash (bubble mark and flowing bubbles), window controller
- **BublexWebView.swift** — The `WKWebView`: navigation rules, uploads, downloads, dialogs, microphone
- **StatusChecker.swift** — HTTP health checks for services
- **ProcessManager.swift** — Service lifecycle (start, stop, restart)
- **PreferencesView.swift** — Settings UI
- **Info.plist** — App metadata and deployment target (macOS 14)

To customize port or interval, edit these files in Xcode. The app reads the project path and ports from **Preferences** on startup, so most customizations don't require code changes.

## License

MIT License - Same as the main Bublex project

## Support

For issues or questions:
1. Check the main project documentation
2. Verify all prerequisites are installed
3. Check Terminal output for error messages
4. Review the troubleshooting section above