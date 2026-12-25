# Bublex for macOS - Usage Guide

## Overview

Bublex for macOS shows Bublex in its own window and manages the local services from the menu bar. The
window replaces the browser; the backend (Python, SQLite, Milvus Lite, Ollama calls) and the frontend still
run as local processes, which the app starts and stops for you through `scripts/bublex.sh`. Older sections below describe the menu bar menu.

## Moving from Synaptik

The app is now **Bublex** (`Bublex.app`, bundle id `com.bublex.app`). On the first launch of the new app, once:

- your preferences (project path, ports, startup options) are copied from the old Synaptik app, only where the new app has no value yet;
- `~/Library/Application Support/Synaptik` is renamed to `Bublex`, and a symlink keeps the old path working;
- if Synaptik started at login, Bublex registers itself as a login item. macOS may ask you once to approve it in System Settings > General > Login Items; a small notice tells you so.

`./quick-build.sh --install` quits a running Synaptik or Bublex, installs `/Applications/Bublex.app`, and removes `/Applications/Synaptik.app` and `/Applications/HorizonNotesMenu.app`. Nothing in your data is deleted. The app calls `scripts/bublex.sh`, and falls back to `scripts/synaptik.sh` in an older checkout.

## The Bublex window

- **Launch:** the window opens with a splash ("Starting Bublex…"). If the services are not running the app starts them, then fades the app in when `/api/admin/version` answers. On failure you get the last lines of the output, **Show log** and **Try again**.
- **Close vs quit:** ⌘W (or the red button) hides the window; the app and the services keep running in the menu bar. Click the Dock icon, or choose **Open Bublex** in the menu bar menu (or Navigate → Open Bublex Window, ⌘0), to bring it back. **Quit** ends the app; switch on *Stop the services* in Settings to stop them as well.
- **Keys:** ⌘R reload, ⌘[ back, ⌘] forward, ⌘, Settings, ⇧⌘O open in the browser, ⌥⌘L logs, ⇧⌘L light / dark mode.
- **Unsaved changes:** Reload, Stop, Restart and a click on a notification ask first when the open page has changes that are not saved. After a restart the same page opens again.
- **Links and files:** links to other websites open in your default browser; file uploads use the macOS file chooser; downloads open a Save panel (Downloads is preselected) and a notification says where the file went; the microphone (dictation) asks for permission once.
- **Address:** by default `http://localhost:5173/` (frontend port from Settings). Set **Window address** in Settings to load another address.
- **Own storage:** the window keeps its own browser data, so things stored in the browser (chat history, layout choice) are separate from Safari or Chrome.
- **Stopping the services** from the menu shows "The services are stopped" in the window; **Try again** (or Open Bublex) starts them.

## Getting Started

### First Launch

1. **Build and Launch** the app (see [README.md](README.md#installation))
2. Look for the **note icon** in your menu bar (top-right of screen)
3. Click the icon to open the menu
4. The app will automatically detect your project location

### Initial Setup

If the app can't find your project automatically:

1. Click the menu bar icon
2. Select **Settings…** (⌘,)
3. On the **Server** tab, click **Choose…** next to **Folder** and pick your checkout
4. Close the window; settings are saved as you change them

## Menu

The menu bar icon is a bubble. The first line of the menu shows the state with a dot: *Bublex is running*,
*Bublex is partly running* or *Bublex is stopped*.

| Item | What it does |
|------|--------------|
| **Open Bublex** (⌘O) | Shows Bublex in its own window |
| **Open in Browser** | Opens the same address in your default browser |
| **Restart Bublex** (⌘R) | Always restarts the backend **and** the frontend |
| **Start Bublex** (⌘S) / **Stop Bublex** (⌘X) | Only the one that fits the current state is shown; both act on all services |
| **Service Status** | Backend, frontend, MCP and Ollama, each with its address |
| **Connect AI Clients** | Copy the MCP address or the `claude mcp add` command (with your token) |
| **Troubleshooting** | View Logs (⌘L), *Restart Backend Only*, *Restart Frontend Only* |
| **Settings…** (⌘,) | Opens the settings window |
| **Quit Bublex** (⌘Q) | Quits the app; the services keep running unless *Stop the services* is on in Settings |

## Settings

Open with **Settings…** or **⌘,**. Two tabs:

**General**

- **When Bublex opens:** *Open the Bublex window* (this also starts the services); when that is off,
  *Start the services in the background*
- **When Bublex quits:** *Stop the services* (off by default, so MCP clients can still reach your notes)
- **Appearance:** *Show in Dock*, *Notify when services start or stop*

**Server**

- **Bublex runs:** *On this Mac* (the app starts and stops Bublex) or *On another machine* (the app only
  connects). On another machine: **Address** (`https://nas.lan:8000`) and **Connect**; with a self-signed
  certificate compare the fingerprint with the server's log and click **Trust This Certificate**; under
  **Menu bar: notifications and capture** enter the password once and **Sign In** (the password is not kept,
  a token goes to the Keychain). With the code from an authenticator app on at the server, a **Code** field
  follows: type the 6-digit code and **Sign In** again; **Cancel** goes back to the password. Start, Stop, Restart and logs are hidden in this mode.
- **Folder:** your checkout, default `~/GitHub/ibmas-horizon-notes-assistant`
- **Backend port / Frontend port:** 8000 and 5173 by default; they apply at the next restart
- **Window address:** Automatic; set it only to load another address
- **Check status every:** 1 to 30 seconds, default 5
- **Restore Defaults**

## Common Workflows

- **Start your day:** open Bublex; the window starts the services.
- **After a code change:** **Restart Bublex** (⌘R). The frontend dev server reloads by itself, the backend reloads on
  most changes, and a restart covers the rest.
- **Something looks wrong:** **Troubleshooting → View Logs**, then **Restart Bublex**.
- **End of the day:** **Stop Bublex**, or quit with *Stop the services* switched on.

## Service Management

The app uses the project's [`scripts/bublex.sh`](../scripts/bublex.sh) script for service management. This provides:

- **PID File Tracking**: Services tracked in `.run/backend.pid` and `.run/frontend.pid`
- **Log Files**: Output captured in `.run/logs/backend.log` and `.run/logs/frontend.log`
- **Python Cache Clearing**: Automatically clears `__pycache__` on backend restart
- **Port Conflict Resolution**: Detects and stops processes using required ports
- **Graceful Shutdown**: Tries SIGTERM first, then SIGKILL if needed

### Viewing Logs

Since services run in the background, view logs using:
1. Click **View Logs** in the menu (opens `.run/logs/` directory)
2. Or use Terminal:
   ```bash
   tail -f .run/logs/backend.log
   tail -f .run/logs/frontend.log
   ```

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| ⌘O | Open Bublex |
| ⌘R | Restart Bublex (when menu open) |
| ⌘S / ⌘X | Start / Stop Bublex (when menu open) |
| ⌘L | View Logs (when menu open) |
| ⌘, | Settings |
| ⌘Q | Quit Bublex |

## Status Checking Details

The app checks service status using two methods:

1. **HTTP Health Check**
   - Pings the service URL
   - Confirms service is responding
   - Fast and reliable

2. **Process Check**
   - Verifies process is running
   - Uses `pgrep` to find processes
   - Backup verification method

Both checks must pass for ✅ status.

## Notifications

System notifications appear for:
- ✅ Service started successfully
- ❌ Service stopped
- ⚠️ Service failed to start (check Terminal)

Notifications can be disabled in Settings.

## Tips and Best Practices

### Performance
- Set status check interval to 10s if CPU usage is a concern
- Close Terminal windows you're not actively monitoring
- Stop services when not working on the project

### Reliability
- Always use "Stop Bublex" before closing your Mac
- Restart services after major code changes
- Check logs if services won't start

### Productivity
- Add app to Login Items for auto-start
- Keep "Open the Bublex window" on in Settings, or switch on "Start the services in the background"
- Use keyboard shortcuts for common actions
- Keep Terminal windows visible for log monitoring

### Troubleshooting
- If status shows incorrect state, wait 5 seconds
- Use "Restart Bublex" instead of stop/start separately
- Check Terminal output for error messages
- View logs for detailed debugging information

## Advanced Usage

### Custom Project Location

If your project is in a non-standard location:

1. Open Settings
2. Set Project Path to your location
3. Restart the app for changes to take effect

### Custom Ports

If you need to use different ports:

1. Update your backend/frontend configuration
2. Open Settings in the menu bar app
3. Update Backend Port and Frontend Port
4. Restart services

### Multiple Projects

To manage multiple projects:

1. Build separate copies of the app
2. Customize each with different project paths
3. Rename apps to distinguish them
4. Run multiple instances simultaneously

## Troubleshooting

### "Services won't start"

**Check:**
- Project path is correct (Settings → Server)
- Python venv exists: `backend/venv`
- Node modules exist: `frontend/node_modules`
- Ports 8000 and 5173 are available
- Terminal output for error messages

**Fix:**
```bash
# Reinstall backend
cd backend
python3.11 -m venv venv
source venv/bin/activate
pip install -r requirements.txt

# Reinstall frontend
cd frontend
npm install
```

### "Status shows wrong state"

**Check:**
- Wait 5-10 seconds for status update
- Check if services are actually running in Terminal
- Verify ports in Settings match actual ports

**Fix:**
- Restart the menu bar app
- Use "Restart Bublex"

### "Terminal windows don't open"

**Check:**
- Terminal.app has necessary permissions
- System Settings > Privacy & Security > Automation

**Fix:**
- Grant Terminal permissions when prompted
- Restart the menu bar app

### "Notifications don't appear"

**Check:**
- Notifications enabled in Settings
- System notifications enabled for the app
- System Settings > Notifications

**Fix:**
- Enable in Settings
- Enable in System Settings

## Getting Help

1. Check this usage guide
2. Review [README.md](README.md) for features
3. Check [README.md](README.md#installation) for setup
4. View Terminal output for errors
5. Check backend logs in `backend/logs/`

## Feedback and Contributions

This is an open-source tool. Contributions welcome!

- Report issues
- Suggest features
- Submit improvements
- Share your workflows