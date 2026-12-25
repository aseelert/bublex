# Changelog

## Unreleased

### Added
- **Reminders sync** (#276): while *Task sync* is on and set to Apple Reminders, the app keeps one list in the Reminders app in step every five minutes (menu → *Capture → Sync Reminders Now*). It carries out what `/api/task-sync/reminders/plan` answers and never deletes a reminder. New permission text for Reminders.
- **Shortcuts and Siri** (#277): the actions *New Note*, *New Activity* and *What Is Due Today* (App Intents, `ShortcutActions.swift`). They call `/api/shortcuts/...` of your own Bublex and answer that they are switched off while *Shortcuts and Siri* is off there.
- **Import from Contacts…** (menu → *Capture*, #279): shown only while *Contacts import* is on in Bublex. Asks first, reads name, company, title, e-mail, phone and address (no notes, no pictures), sends them to your own Bublex and opens the preview. New file `ConnectedTools.swift`, new permission text for Contacts.
- **Sign In asks for the authenticator code (2.3, #109)**: when the server answers the password with `401 second_factor_required` and a `login_ticket`, Settings → Server shows a 6-digit **Code** field and sends `POST /api/auth/login/code {login_ticket, code}` on the same in-memory session, then creates the token as before. A wrong code shows *Wrong code.* (429 text passed through); an ended ticket (`login_ticket_expired`, 5 minutes, five wrong codes, a restart) asks for the password again. The password is held in memory only while the code is asked (the token request needs it once more); password and code are never stored. A server without the code behaves as before. Rules: `RemoteLogic.loginAnswer`, `RemoteLogic.signInProblem(step: .code)`; flow: `SignInFlow` in `ServerConnection.swift`.
- **Bublex on another machine (2.1)**: Settings → Server → *On another machine*. The app connects to a container, NAS or server (https; plain http only for this Mac), accepts a self-signed certificate only after the fingerprint was compared and trusted (this Mac itself: without asking), and pins its public key. *Sign In* stores a script token in the Keychain (service `<bundle id>.server-token`) and logs the window in; *Sign Out* ends it on the server. Menu, splash and logs follow the mode. Rules: `RemoteLogic.swift` (check with `./Tests/remote_logic_check.sh`); network, Keychain and trust: `ServerConnection.swift`.

### Fixed
- **Unsaved changes were lost (#286)**: a web view does not ask before it reloads or leaves a page, as a browser does. Reload, Stop, Restart, a notification and a link that opens another page now ask first (`BublexModel.askToLeave`). A page that does not answer within two seconds is asked about too.
- **A notification at the start opened the start page (#287)**, and **a restart lost the open page (#296)**: the window keeps what was asked for or was open and loads it once Bublex answers (`WindowLogic.target`; never a page of another server).
- **Print did nothing (#285)**: `window.print()` opens the print window of macOS.
- **A new project folder counted only after a restart of the app (#288)**: it is used at once. *Reset to Defaults* leaves the folder empty, so the app looks for it itself.
- **⇧⌘L opened the logs instead of switching light and dark (#289)**: View Logs in the *Navigate* menu is now ⌥⌘L.
- **Desktop notifications (2.2, #105)**: an item counted as announced even when macOS did not show it (no permission, or macOS refused it), so it was never announced again; it now waits for the next check. Settings → General shows the macOS permission, the time and result of the last check, **Check Now**, **Notification Settings…** and **Focus…**. A failed check writes its reason to `~/Library/Logs/Bublex/mac-app.log` (`AppLog`, tokens are cut). Activities of a personal account show as *Private activity*. Menu: **Desktop Notifications → Status and Settings…, Show App Log**.
- **Build**: `CaptureService.swift` shared its project ids with `NotificationLogic.swift`; the project did not build.
- **Require login on this Mac**: notifications and capture send the local helper token (`~/.bublex/local-api.token`, or the old `~/.synaptik`). The menu shows **Not signed in: notifications and capture are paused** when Bublex refuses it (found by a notification check, a capture, or `GET /api/auth/status` when the menu opens, at most every 30 s); the line explains what to do. Tokens never reach the app log (#104).

### Changed
- **App Transport Security is off** (`NSAllowsArbitraryLoads`), because it refuses a self-signed certificate under every non-local name whatever the app answers. The app enforces instead: https for other machines, TLS 1.2+, certificate known to macOS or trusted by the user.
- **Renamed to Bublex**: `Bublex.app`, bundle id `com.bublex.app`. First launch migrates the Synaptik preferences, the Application Support folder and the login item; `quick-build.sh` removes the old apps. No database change.
- **MCP token (BL-001)**: *Copy "claude mcp add" Command* now includes the `Authorization: Bearer` header with the MCP token (read from `synaptik.sh status --json`). The notification no longer shows the copied command.

## Version 1.1 - Integration with synaptik.sh (2026-02-26)

### Changed
- **Integrated with [`scripts/synaptik.sh`](../scripts/synaptik.sh)**: The menu bar app now uses the project's existing service management script instead of custom process management
- **Improved Reliability**: Services are now managed with proper PID file tracking, log capture, and graceful shutdown
- **Background Execution**: Services run in the background with logs captured to `.run/logs/` instead of opening Terminal windows

### Benefits
1. **Consistency**: Same service management across all tools (CLI and menu bar app)
2. **Better Process Tracking**: PID files in `.run/` directory track running services
3. **Log Management**: Service output captured in `.run/logs/backend.log` and `.run/logs/frontend.log`
4. **Python Cache Clearing**: Automatically clears `__pycache__` on backend restart
5. **Port Conflict Resolution**: Detects and resolves port conflicts automatically
6. **Graceful Shutdown**: Proper SIGTERM → SIGKILL sequence for clean shutdowns

### Technical Changes

#### ProcessManager.swift
- Removed custom Terminal.app integration
- Now executes `synaptik.sh start|stop|restart|status`
- Status checking uses `synaptik.sh status` output
- Simplified from 180 lines to ~100 lines

#### Service Management
**Before:**
```swift
// Custom uvicorn and npm commands
// Terminal windows for each service
// pkill for stopping processes
```

**After:**
```swift
// Uses synaptik.sh for all operations
executeScript("./scripts/synaptik.sh start")
executeScript("./scripts/synaptik.sh stop")
executeScript("./scripts/synaptik.sh restart")
```

### Migration Notes

**For Users:**
- No action required - the app works the same way
- Services now run in background (no Terminal windows)
- View logs using "View Logs" menu item or check `.run/logs/`

**For Developers:**
- The app now depends on `scripts/synaptik.sh` being present
- Service management logic is centralized in synaptik.sh
- Easier to maintain and debug

### Known Behavior Changes

1. **No Terminal Windows**: Services run in background instead of opening Terminal windows
   - **Benefit**: Cleaner desktop, no window management needed
   - **Workaround**: Use "View Logs" to monitor output

2. **Both Services Managed Together**: Individual service controls (Backend/Frontend submenus) restart both services
   - **Reason**: synaptik.sh manages services as a unit for proper startup order
   - **Benefit**: Ensures consistent state between backend and frontend

3. **Log Files**: Service output goes to `.run/logs/` instead of Terminal
   - **Benefit**: Persistent logs, easier to review past output
   - **Access**: Click "View Logs" in menu or use `tail -f .run/logs/*.log`

## Version 1.0 - Initial Release

### Features
- Menu bar application for macOS
- Real-time service status monitoring
- Start/stop/restart controls
- Quick access to frontend and backend URLs
- Preferences for customization
- System notifications
- Auto-detection of project location