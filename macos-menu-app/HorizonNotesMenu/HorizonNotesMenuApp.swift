import SwiftUI
import UserNotifications

@main
struct BublexApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        // The window is an AppKit window (BublexWindowController); this scene only supplies the menu bar commands.
        Settings {
            EmptyView()
        }
        .commands {
            CommandGroup(replacing: .appSettings) {
                Button("Settings…") { appDelegate.openPreferences() }
                    .keyboardShortcut(",")
            }
            CommandGroup(replacing: .appInfo) {
                Button("About Bublex") { appDelegate.showAbout() }
            }
            CommandMenu("Navigate") {
                Button("Reload") { appDelegate.reloadPage() }
                    .keyboardShortcut("r")
                Button("Back") { appDelegate.windowController?.goBack() }
                    .keyboardShortcut("[")
                Button("Forward") { appDelegate.windowController?.goForward() }
                    .keyboardShortcut("]")
                Divider()
                Button("Open Bublex Window") { appDelegate.openBublexWindow() }
                    .keyboardShortcut("0")
                Button("Open in Browser") { appDelegate.openFrontendURL() }
                    .keyboardShortcut("o", modifiers: [.command, .shift])
                Button("View Logs") { appDelegate.openLogs() }
                    .keyboardShortcut("l", modifiers: [.command, .option])   // ⇧⌘L is light / dark mode on the page
            }
        }
    }
}

/// One status line in the menu: a coloured dot + headline, and an indented URL line underneath.
private struct StatusRow {
    let headline = NSMenuItem()
    let detail = NSMenuItem()

    init(headlineAction: Selector, detailAction: Selector, target: AnyObject) {
        headline.action = headlineAction
        headline.target = target
        detail.action = detailAction
        detail.target = target
        detail.indentationLevel = 1
    }
}

class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, UNUserNotificationCenterDelegate {
    let notificationPoller = NotificationPoller()
    private var notificationsItem = NSMenuItem()
    var statusItem: NSStatusItem?
    var menu: NSMenu?
    var processManager: ProcessManager?
    var preferencesWindow: NSWindow?
    var statusTimer: Timer?
    var windowController: BublexWindowController?
    private var flowRunning = false

    private var status: ServiceStatus?
    private var statusError: String?
    private var busyLabel: String?
    private var fetching = false
    private var didAutoStart = false
    private var timerInterval: Double = 0

    private var headerItem = NSMenuItem()
    /// "Not signed in": the menu bar's own requests (notifications, capture) are refused for want of a login.
    private var signInItem = NSMenuItem()
    private var menuSignedOut = false
    private var lastLocalAccessCheck = Date.distantPast
    private var backendRow: StatusRow!
    private var frontendRow: StatusRow!
    private var mcpRow: StatusRow!
    private var ollamaRow: StatusRow!
    private var pythonItem = NSMenuItem()

    private var startAllItem = NSMenuItem()
    private var stopAllItem = NSMenuItem()
    private var restartAllItem = NSMenuItem()
    private var startBackendItem = NSMenuItem()
    private var stopBackendItem = NSMenuItem()
    private var restartBackendItem = NSMenuItem()
    private var startFrontendItem = NSMenuItem()
    private var stopFrontendItem = NSMenuItem()
    private var restartFrontendItem = NSMenuItem()
    private var openUIItem = NSMenuItem()
    private var openBrowserItem = NSMenuItem()
    /// Shown only while the switch of the feature is on in Bublex (ConnectedTools).
    private var contactsItem = NSMenuItem()
    private var remindersItem = NSMenuItem()
    private var remindersTimer: Timer?
    private var copyMCPItem = NSMenuItem()
    private var copyClaudeItem = NSMenuItem()
    private var troubleshootingItem = NSMenuItem()
    private var actionsSeparator = NSMenuItem.separator()

    // Bublex on another machine (Settings > Server): the app only connects.
    private var remoteState: RemoteLogic.State = .unknown
    private var lastRemoteCheck = Date.distantPast
    private var serverSignature = ServerSettings.signature
    static let remoteCheckInterval: TimeInterval = 30

    // MARK: - Lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        LegacyMigration.runIfNeeded()  // Synaptik -> Bublex: preferences, support folder, login item (once)
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        // Keep the menu bar item: it cannot be dragged out with ⌘-drag, and is re-shown on launch/reopen.
        statusItem?.behavior = []
        statusItem?.isVisible = true
        CaptureService.shared.registerHotKey()  // Control-Option-Command-B: clipboard as note
        applyDockPreference()
        setIcon(.stopped)

        processManager = ProcessManager(projectPath: findProjectPath())

        let controller = BublexWindowController()
        controller.onVisibilityChange = { [weak self] in self?.applyDockPreference() }
        controller.model.onRetry = { [weak self] in self?.startFlow() }
        controller.model.probe = { [weak self, weak controller] in
            if ServerSettings.isRemote {
                // Another machine: one question tells whether it answers, and why not (the text follows the reason).
                guard let base = ServerSettings.remoteBase else { return (false, false) }
                let state = await RemoteClient.check(base)
                await MainActor.run {
                    self?.remoteState = state
                    self?.updateMenu()
                    if !state.answers, let model = controller?.model, case .failed(let shown) = model.phase {
                        let text = RemoteLogic.explain(state, base: base)
                        if !text.isEmpty && text != shown { model.fail(text) }
                    }
                }
                return (state.answers, state.answers)
            }
            guard let self = self, let appURL = self.appURL(), let healthURL = self.backendHealthURL() else { return (false, false) }
            async let backend = Self.isUp(healthURL)
            async let app = Self.isUp(appURL)
            return await (backend, app)
        }
        controller.model.onShowLog = { [weak self] in self?.openLogs() }
        controller.model.onShowSettings = { [weak self] in self?.openPreferences(tab: "server") }
        windowController = controller

        setupMenu()
        updateMenu()

        if UserDefaults.standard.object(forKey: "showNotifications") == nil || UserDefaults.standard.bool(forKey: "showNotifications") {
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }

        UNUserNotificationCenter.current().delegate = self
        notificationPoller.onOpen = { [weak self] route in self?.openRoute(route) }
        CaptureService.shared.onOpenRoute = { [weak self] route in self?.openRoute(route) }
        ConnectedTools.shared.onOpenRoute = { [weak self] route in self?.openRoute(route) }
        ConnectedTools.shared.onFlags = { [weak self] in
            self?.contactsItem.isHidden = !ConnectedTools.shared.isOn("contacts_import")
            self?.remindersItem.isHidden = !ConnectedTools.shared.isOn("task_sync")
        }
        remindersTimer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { _ in
            Task { await ConnectedTools.shared.syncReminders() }
        }
        notificationPoller.onLoginRequired = { [weak self] refused in self?.setMenuSignedOut(refused) }
        CaptureService.shared.onLoginRequired = { [weak self] in self?.setMenuSignedOut(true) }
        if notificationPoller.enabled { notificationPoller.requestAuthorization() } else { NotificationPoller.refreshPermission() }
        notificationPoller.start()

        scheduleTimer()
        NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { [weak self] _ in
            self?.scheduleTimer()
            self?.applyDockPreference()
            self?.projectFolderMayHaveChanged()
            self?.serverSettingsMayHaveChanged()
        }
        NotificationCenter.default.addObserver(forName: .bublexServerChanged, object: nil, queue: .main) { [weak self] _ in
            self?.reconnect()
        }
        NotificationCenter.default.addObserver(forName: .bublexTokenLoaded, object: nil, queue: .main) { [weak self] _ in
            self?.refresh(force: true)
        }

        refresh()

        // The window is the app: open it and bring the services up behind the splash.
        if UserDefaults.standard.object(forKey: "showWindowAtLaunch") as? Bool ?? true {
            openBublexWindow()
        }
    }

    // MARK: - Dock + menu bar

    /// Bublex lives in the menu bar always, and in the Dock while its window is open or "Show in Dock" is on.
    private func applyDockPreference() {
        let showInDock = UserDefaults.standard.object(forKey: "showInDock") as? Bool ?? true
        let windowOpen = windowController?.isVisible ?? false
        let wanted: NSApplication.ActivationPolicy = (showInDock || windowOpen) ? .regular : .accessory
        if NSApp.activationPolicy() != wanted {
            NSApp.setActivationPolicy(wanted)
            if showInDock || windowOpen { NSApp.activate(ignoringOtherApps: true) }
        }
        statusItem?.isVisible = true
    }

    /// Clicking the Dock icon brings the Bublex window back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        statusItem?.isVisible = true
        if !(windowController?.isVisible ?? false) { openBublexWindow() }
        return false
    }

    /// Quit can also stop the services (Preferences → Startup); by default they keep running.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !ServerSettings.isRemote, UserDefaults.standard.bool(forKey: "stopServicesOnQuit"),
              let manager = processManager, manager.scriptExists else { return .terminateNow }
        manager.perform(.stop, .all) { _ in NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    /// Closing the preferences window must not quit the app: it keeps managing the services.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func findProjectPath() -> String {
        WindowLogic.projectFolder(custom: UserDefaults.standard.string(forKey: "projectPath"),
                                  home: FileManager.default.homeDirectoryForCurrentUser.path) { ProcessManager(projectPath: $0).scriptExists }
    }

    /// Settings > Server > Folder changed: use the new folder at once, and start Bublex from it if the window waits for that.
    private func projectFolderMayHaveChanged() {
        let path = findProjectPath()
        guard path != processManager?.projectPath else { return }
        let manager = ProcessManager(projectPath: path)
        processManager = manager
        status = nil
        statusError = nil
        updateMenu()
        guard manager.scriptExists, !ServerSettings.isRemote else { return }
        refresh(force: true)
        if let controller = windowController, controller.isVisible, case .failed = controller.model.phase { startFlow() }
    }

    private func scheduleTimer() {
        let stored = UserDefaults.standard.double(forKey: "statusCheckInterval")
        let interval = stored > 0 ? stored : 5.0
        guard interval != timerInterval else { return }
        timerInterval = interval
        statusTimer?.invalidate()
        statusTimer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] _ in
            self?.refresh()
        }
    }

    // MARK: - Menu construction

    func setupMenu() {
        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        self.menu = menu

        // A short menu for daily use: status, open, restart. Details and per-service controls live in submenus.
        headerItem.isEnabled = false
        menu.addItem(headerItem)
        signInItem = item("Not signed in: notifications and capture are paused", #selector(showSignInHelp))
        signInItem.image = dot(.systemOrange)
        signInItem.isHidden = true
        menu.addItem(signInItem)
        menu.addItem(.separator())

        openUIItem = item("Open Bublex", #selector(openBublexWindow), "o")
        openBrowserItem = item("Open in Browser", #selector(openFrontendURL))
        menu.addItem(openUIItem)
        menu.addItem(openBrowserItem)
        menu.addItem(.separator())

        // Restart always restarts backend and frontend together.
        restartAllItem = item("Restart Bublex", #selector(restartAll), "r")
        startAllItem = item("Start Bublex", #selector(startAll), "s")
        stopAllItem = item("Stop Bublex", #selector(stopAll), "x")
        [restartAllItem, startAllItem, stopAllItem].forEach { menu.addItem($0) }
        menu.addItem(actionsSeparator)

        backendRow = StatusRow(headlineAction: #selector(openBackendDocs), detailAction: #selector(openBackendURL), target: self)
        frontendRow = StatusRow(headlineAction: #selector(openFrontendURL), detailAction: #selector(openFrontendURL), target: self)
        mcpRow = StatusRow(headlineAction: #selector(copyMCPURL), detailAction: #selector(copyMCPURL), target: self)
        ollamaRow = StatusRow(headlineAction: #selector(openOllamaURL), detailAction: #selector(openOllamaURL), target: self)
        pythonItem.isEnabled = false
        var statusChildren: [NSMenuItem] = []
        for row in [backendRow!, frontendRow!, mcpRow!, ollamaRow!] { statusChildren += [row.headline, row.detail] }
        statusChildren.append(pythonItem)
        menu.addItem(submenuItem("Service Status", statusChildren))

        copyMCPItem = item("Copy MCP Address", #selector(copyMCPURL))
        copyClaudeItem = item("Copy Claude Code Command", #selector(copyClaudeCommand))
        menu.addItem(submenuItem("Connect AI Clients", [copyMCPItem, copyClaudeItem]))
        contactsItem = item("Import from Contacts…", #selector(importContactsFromMenu))
        remindersItem = item("Sync Reminders Now", #selector(syncRemindersFromMenu))
        contactsItem.isHidden = true
        remindersItem.isHidden = true
        menu.addItem(submenuItem("Capture", [
            item("Capture Clipboard as Note", #selector(captureClipboardFromMenu)),
            item("Create Meeting Note from Next Event", #selector(createNoteFromNextEventFromMenu)),
            contactsItem, remindersItem,
        ]))

        notificationsItem = item("Notifications: on", #selector(toggleNotifications))
        let testItem = item("Test notification", #selector(testNotification))
        let prefsItem = item("Status and Settings…", #selector(openNotificationPreferences))
        let logItem = item("Show App Log", #selector(showAppLog))
        menu.addItem(submenuItem("Desktop Notifications", [notificationsItem, testItem, .separator(), prefsItem, logItem]))
        refreshNotificationsItem()

        // Per-service controls are kept for troubleshooting, out of the way.
        startBackendItem = item("Start Backend", #selector(startBackend))
        stopBackendItem = item("Stop Backend", #selector(stopBackend))
        restartBackendItem = item("Restart Backend", #selector(restartBackend))
        startFrontendItem = item("Start Frontend", #selector(startFrontend))
        stopFrontendItem = item("Stop Frontend", #selector(stopFrontend))
        restartFrontendItem = item("Restart Frontend", #selector(restartFrontend))
        let logsItem = item("View Logs", #selector(openLogsFromMenu), "l")
        // Only the two single-service restarts are offered; start/stop always act on both (main menu).
        restartBackendItem.title = "Restart Backend Only"
        restartFrontendItem.title = "Restart Frontend Only"
        troubleshootingItem = submenuItem("Troubleshooting", [logsItem, .separator(), restartBackendItem, restartFrontendItem])
        menu.addItem(troubleshootingItem)
        menu.addItem(.separator())

        menu.addItem(item("Settings…", #selector(openPreferencesFromMenu), ","))
        menu.addItem(item("Quit Bublex", #selector(quit), "q"))

        statusItem?.menu = menu
    }

    private func item(_ title: String, _ action: Selector, _ key: String = "") -> NSMenuItem {
        let menuItem = NSMenuItem(title: title, action: action, keyEquivalent: key)
        menuItem.target = self
        return menuItem
    }

    private func submenuItem(_ title: String, _ children: [NSMenuItem]) -> NSMenuItem {
        let submenu = NSMenu()
        submenu.autoenablesItems = false
        children.forEach { submenu.addItem($0) }
        let parent = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        parent.submenu = submenu
        return parent
    }

    // MARK: - Menu content

    private func dot(_ color: NSColor) -> NSImage {
        let image = NSImage(size: NSSize(width: 10, height: 10), flipped: false) { rect in
            color.setFill()
            NSBezierPath(ovalIn: rect.insetBy(dx: 1, dy: 1)).fill()
            return true
        }
        image.isTemplate = false
        return image
    }

    private func detailTitle(_ text: String) -> NSAttributedString {
        NSAttributedString(string: text, attributes: [
            .font: NSFont.menuFont(ofSize: 11),
            .foregroundColor: NSColor.secondaryLabelColor,
        ])
    }

    private func set(_ row: StatusRow, up: Bool, warn: Bool = false, headline: String, detail: String) {
        row.headline.title = headline
        row.headline.image = dot(up ? .systemGreen : (warn ? .systemOrange : .systemRed))
        row.detail.attributedTitle = detailTitle(detail)
    }

    func updateMenu() {
        // Starting, stopping, logs and the local services only exist when Bublex runs on this Mac.
        let remote = ServerSettings.isRemote
        signInItem.isHidden = !(remote ? remoteState == .connected(.signedOut) : menuSignedOut)
        [restartAllItem, startAllItem, stopAllItem, actionsSeparator, troubleshootingItem, pythonItem,
         frontendRow.headline, frontendRow.detail, ollamaRow.headline, ollamaRow.detail].forEach { $0.isHidden = remote }
        if remote {
            updateRemoteMenu()
            return
        }

        let busy = busyLabel != nil
        let hasScript = processManager?.scriptExists ?? false

        guard let status = status else {
            headerItem.title = busy ? busyLabel! : (statusError ?? "Checking…")
            for (row, name) in [(backendRow!, "Backend"), (frontendRow!, "Frontend"), (mcpRow!, "MCP"), (ollamaRow!, "Ollama")] {
                set(row, up: false, warn: true, headline: "\(name)  —", detail: "unknown")
            }
            pythonItem.isHidden = true
            [startAllItem, stopAllItem, restartAllItem, startBackendItem, stopBackendItem, restartBackendItem,
             startFrontendItem, stopFrontendItem, restartFrontendItem].forEach { $0.isEnabled = hasScript && !busy }
            openUIItem.isEnabled = hasScript
            [openBrowserItem, copyMCPItem, copyClaudeItem].forEach { $0.isEnabled = false }
            return
        }

        if let label = busyLabel {
            headerItem.title = label
            headerItem.image = dot(.systemOrange)
        } else if status.allRunning {
            headerItem.title = "Bublex is running"
            headerItem.image = dot(.systemGreen)
        } else if status.anyRunning {
            headerItem.title = "Bublex is partly running"
            headerItem.image = dot(.systemOrange)
        } else {
            headerItem.title = "Bublex is stopped"
            headerItem.image = dot(.systemRed)
        }

        set(backendRow, up: status.backend.running,
            headline: "Backend  \(status.backend.running ? "Running" : "Stopped")",
            detail: status.backend.url)
        set(frontendRow, up: status.frontend.running,
            headline: "Frontend  \(status.frontend.running ? "Running" : "Stopped")",
            detail: status.frontend.url)

        if status.mcp.available {
            let tools = status.mcp.tools.map { "\($0) tools" } ?? "available"
            set(mcpRow, up: true, headline: "MCP  \(tools)", detail: "\(status.mcp.url)  ·  click to copy")
        } else {
            set(mcpRow, up: false, headline: "MCP  Unavailable", detail: "\(status.mcp.url)  ·  needs the backend")
        }

        if status.ollama.connected {
            let model = status.ollama.chatModel.map { "  ·  \($0)" } ?? ""
            set(ollamaRow, up: true, headline: "Ollama  Connected (\(status.ollama.models) models)", detail: "\(status.ollama.url)\(model)")
        } else {
            set(ollamaRow, up: false, headline: "Ollama  Not reachable", detail: "\(status.ollama.url)  ·  start it with “ollama serve”")
        }

        pythonItem.isHidden = false
        if let version = status.python.version {
            pythonItem.title = status.python.ok ? "Python \(version)  ·  backend/venv" : "Python \(version), expected \(status.python.expected)  ·  backend/venv"
        } else {
            pythonItem.title = "Python environment missing  ·  Start Bublex creates it"
        }

        // Actions: only offer what makes sense, and nothing while a command is running.
        let backend = status.backend.running, frontend = status.frontend.running
        startAllItem.isEnabled = hasScript && !busy && !status.allRunning
        stopAllItem.isEnabled = hasScript && !busy && status.anyRunning
        // Show Start only when something is stopped, Stop only when something runs.
        startAllItem.isHidden = status.allRunning
        stopAllItem.isHidden = !status.anyRunning
        restartAllItem.isEnabled = hasScript && !busy
        startBackendItem.isEnabled = hasScript && !busy && !backend
        stopBackendItem.isEnabled = hasScript && !busy && backend
        restartBackendItem.isEnabled = hasScript && !busy
        startFrontendItem.isEnabled = hasScript && !busy && !frontend
        stopFrontendItem.isEnabled = hasScript && !busy && frontend
        restartFrontendItem.isEnabled = hasScript && !busy
        openUIItem.isEnabled = hasScript
        openBrowserItem.isEnabled = frontend
        copyMCPItem.isEnabled = true
        copyClaudeItem.isEnabled = true

        updateIcon()
    }

    /// The menu for a Bublex on another machine: is it there, and may the menu bar talk to it.
    private func updateRemoteMenu() {
        let base = ServerSettings.remoteBase
        let host = base.map(RemoteLogic.hostLabel) ?? "Bublex"
        let state: RemoteLogic.State = base == nil ? .noAddress : remoteState
        headerItem.title = RemoteLogic.headline(state, host: host)
        switch state {
        case .connected(.signedOut), .setupNeeded, .certificateNotTrusted, .unknown: headerItem.image = dot(.systemOrange)
        case .connected: headerItem.image = dot(.systemGreen)
        default: headerItem.image = dot(.systemRed)
        }

        let address = base.map(RemoteLogic.origin) ?? "Set the address in Settings > Server"
        set(backendRow, up: state.answers, warn: state == .unknown || state == .certificateNotTrusted,
            headline: "Server  \(state.answers ? "Reachable" : "Not reachable")", detail: address)
        if let base = base {
            set(mcpRow, up: state.answers, headline: "MCP", detail: "\(RemoteLogic.mcpAddress(base))  ·  click to copy")
        } else {
            set(mcpRow, up: false, warn: true, headline: "MCP  —", detail: "needs the server address")
        }

        openUIItem.isEnabled = true
        openBrowserItem.isEnabled = base != nil
        copyMCPItem.isEnabled = base != nil
        copyClaudeItem.isEnabled = base != nil
        updateIcon()
    }

    // MARK: - Menu bar icon

    private enum IconState { case running, partial, stopped, busy }

    /// The Bublex bubble mark as a one-colour template image (adapts to light and dark menu bars).
    /// A small badge shows when Bublex is not fully running: hollow = partly, slash = stopped, ring = working.
    private func bubbleIcon(_ state: IconState) -> NSImage {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
            NSColor.black.setFill()
            NSColor.black.setStroke()
            // big bubble, small bubble, spark (mark proportions scaled from the 40pt artwork)
            let big = NSBezierPath(ovalIn: NSRect(x: 1.2, y: 3.6, width: 12.6, height: 12.6))
            let small = NSBezierPath(ovalIn: NSRect(x: 10.6, y: 1.4, width: 5.8, height: 5.8))
            let spark = NSBezierPath(ovalIn: NSRect(x: 14.6, y: 8.4, width: 2.2, height: 2.2))
            switch state {
            case .running:
                big.fill(); small.fill(); spark.fill()
                // the highlight in the big bubble is cut out
                NSGraphicsContext.current?.compositingOperation = .clear
                NSBezierPath(ovalIn: NSRect(x: 4.2, y: 6.8, width: 2.8, height: 2.8)).fill()
            case .partial:
                big.fill(); small.lineWidth = 1.2; small.stroke()
            case .stopped:
                big.lineWidth = 1.4; big.stroke(); small.lineWidth = 1.2; small.stroke()
            case .busy:
                big.lineWidth = 1.4; big.stroke(); small.fill(); spark.fill()
            }
            return true
        }
        image.isTemplate = true
        return image
    }

    private func setIcon(_ state: IconState) {
        guard let button = statusItem?.button else { return }
        button.image = bubbleIcon(state)
        button.image?.accessibilityDescription = {
            switch state {
            case .running: return "Bublex is running"
            case .partial: return "Bublex is partly running"
            case .stopped: return "Bublex is stopped"
            case .busy: return "Bublex is working"
            }
        }()
    }

    private func updateIcon() {
        if ServerSettings.isRemote {
            switch remoteState {
            case .connected(.signedOut), .setupNeeded: setIcon(.partial)
            case .connected: setIcon(.running)
            case .unknown: setIcon(.busy)
            default: setIcon(.stopped)
            }
            statusItem?.button?.toolTip = headerItem.title
        } else if busyLabel != nil {
            setIcon(.busy)
        } else if let status = status {
            setIcon(status.allRunning ? .running : (status.anyRunning ? .partial : .stopped))
            statusItem?.button?.toolTip = headerItem.title
        } else {
            setIcon(.stopped)
        }
    }

    // MARK: - Status polling

    func menuWillOpen(_ menu: NSMenu) {
        Task { await ConnectedTools.shared.refreshFlags() }
        refresh(force: true)
    }

    func refresh(force: Bool = false) {
        if ServerSettings.isRemote {
            refreshRemote(force: force)
            return
        }
        checkLocalAccess(force: force)
        guard !fetching, let manager = processManager else { return }
        fetching = true
        manager.fetchStatus { [weak self] status, error in
            guard let self = self else { return }
            self.fetching = false
            self.status = status
            self.statusError = error
            self.updateMenu()
            if status == nil { self.updateIcon() }

            // Optional: bring everything up when the app launches.
            if !self.didAutoStart, !ServerSettings.isRemote {
                self.didAutoStart = true
                if let status = status, !status.allRunning, UserDefaults.standard.bool(forKey: "autoStartServices") {
                    self.run(.start, .all, label: "Starting services…", done: "Services started")
                }
            }
        }
    }

    /// Bublex on this Mac with "Require login" on: does it take the app's helper token? Asked when the menu
    /// opens, at most every 30 seconds. Says only "signed in or not"; the token itself is never shown or logged.
    private func checkLocalAccess(force: Bool) {
        guard force, Date().timeIntervalSince(lastLocalAccessCheck) >= Self.remoteCheckInterval,
              let base = BublexServer.localBase else { return }
        lastLocalAccessCheck = Date()
        Task { @MainActor [weak self] in
            let state = await RemoteClient.check(base)
            guard let self = self, !ServerSettings.isRemote else { return }
            switch state {
            case .connected(.signedOut): self.setMenuSignedOut(true)
            case .connected: self.setMenuSignedOut(false)
            default: break   // backend stopped or still starting: keep what is known
            }
        }
    }

    private func setMenuSignedOut(_ signedOut: Bool) {
        if signedOut && !menuSignedOut { AppLog.write("Menu bar: Bublex asks for a login and did not accept the app's token.") }
        guard signedOut != menuSignedOut else { return }
        menuSignedOut = signedOut
        updateMenu()
    }

    /// The "Not signed in" line: what to do.
    @objc func showSignInHelp() {
        if ServerSettings.isRemote {
            openPreferences(tab: "server")
            return
        }
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = "The menu bar is not signed in"
        alert.informativeText = BublexServer.signInHint
            + "\n\nThe Bublex window logs in like a browser and is not affected. Desktop notifications and capture from the menu bar wait until Bublex accepts the app again."
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Show App Log")
        if alert.runModal() == .alertSecondButtonReturn { AppLog.reveal() }
    }

    /// Asks the server on the other machine how it is: at most every 30 seconds, and whenever the menu opens.
    private func refreshRemote(force: Bool) {
        guard let base = ServerSettings.remoteBase else {
            remoteState = .noAddress
            updateMenu()
            return
        }
        guard !fetching, force || Date().timeIntervalSince(lastRemoteCheck) >= Self.remoteCheckInterval else { return }
        fetching = true
        lastRemoteCheck = Date()
        Task { @MainActor [weak self] in
            let state = await RemoteClient.check(base)
            guard let self = self else { return }
            self.fetching = false
            guard ServerSettings.remoteBase == base else { return }
            self.remoteState = state
            self.updateMenu()
        }
    }

    /// Settings > Server changed (this Mac or another machine, the address, a trusted certificate): the
    /// menu and the window follow.
    private func serverSettingsMayHaveChanged() {
        let now = ServerSettings.signature
        guard now != serverSignature else { return }
        serverSignature = now
        reconnect()
    }

    /// Forget what was known about the server and load the window again.
    private func reconnect() {
        menuSignedOut = false
        lastLocalAccessCheck = .distantPast
        status = nil
        statusError = nil
        remoteState = .unknown
        fetching = false
        lastRemoteCheck = .distantPast
        updateMenu()
        refresh(force: true)
        guard let controller = windowController, !flowRunning else { return }
        if controller.isVisible || controller.model.phase == .ready {
            controller.model.setStarting(ServerSettings.isRemote ? "Connecting…" : "Checking Bublex…")
            startFlow()
        }
    }

    // MARK: - Actions

    private func run(_ action: ProcessManager.Action, _ service: ProcessManager.Service, label: String, done: String) {
        guard !ServerSettings.isRemote, busyLabel == nil else { return }
        // The open page loads again once the services are back: ask before, while it can still be saved.
        if action != .start, let model = windowController?.model {
            model.askToLeave(action == .stop ? "Stop Anyway" : "Restart Anyway") { [weak self] in self?.perform(action, service, label: label, done: done) }
        } else {
            perform(action, service, label: label, done: done)
        }
    }

    private func perform(_ action: ProcessManager.Action, _ service: ProcessManager.Service, label: String, done: String) {
        guard busyLabel == nil, let manager = processManager else { return }
        busyLabel = label
        updateMenu()
        manager.perform(action, service) { [weak self] outcome in
            guard let self = self else { return }
            self.busyLabel = nil
            if outcome.success {
                self.notify(title: done, body: "")
                self.windowAfter(action, service)
            } else {
                let lastLine = outcome.output.split(separator: "\n").last.map(String.init) ?? "See View Logs for details."
                self.notify(title: "\(label.replacingOccurrences(of: "…", with: "")) failed", body: lastLine)
            }
            self.refresh()
        }
    }

    @objc func startAll() { run(.start, .all, label: "Starting services…", done: "Backend and frontend are running") }
    @objc func stopAll() { run(.stop, .all, label: "Stopping services…", done: "Backend and frontend stopped") }
    @objc func restartAll() { run(.restart, .all, label: "Restarting services…", done: "Backend and frontend restarted") }
    @objc func startBackend() { run(.start, .backend, label: "Starting backend…", done: "Backend is running") }
    @objc func stopBackend() { run(.stop, .backend, label: "Stopping backend…", done: "Backend stopped") }
    @objc func restartBackend() { run(.restart, .backend, label: "Restarting backend…", done: "Backend restarted") }
    @objc func startFrontend() { run(.start, .frontend, label: "Starting frontend…", done: "Frontend is running") }
    @objc func stopFrontend() { run(.stop, .frontend, label: "Stopping frontend…", done: "Frontend stopped") }
    @objc func restartFrontend() { run(.restart, .frontend, label: "Restarting frontend…", done: "Frontend restarted") }

    // MARK: - Bublex window and start-up flow

    /// Where the app is served: the address from Preferences, else the frontend port (dev server or built copy).
    func appURL() -> URL? {
        if ServerSettings.isRemote { return ServerSettings.remoteBase }
        let defaults = UserDefaults.standard
        if let custom = defaults.string(forKey: "appURL")?.trimmingCharacters(in: .whitespaces), !custom.isEmpty,
           let url = URL(string: custom), url.scheme != nil, url.host != nil {
            return url
        }
        let port = ProcessManager.validPort(defaults.string(forKey: "frontendPort")) ?? "5173"
        return URL(string: "http://localhost:\(port)/")
    }

    private func backendHealthURL() -> URL? {
        if ServerSettings.isRemote { return ServerSettings.remoteBase.flatMap { RemoteLogic.url($0, "/health") } }
        let port = ProcessManager.validPort(UserDefaults.standard.string(forKey: "backendPort")) ?? "8000"
        return URL(string: "http://localhost:\(port)/api/admin/version")
    }

    @objc func openBublexWindow() {
        windowController?.show()
        if let controller = windowController, controller.model.phase != .ready { startFlow() }
    }

    func reloadPage() { windowController?.reload() }

    private static func isUp(_ url: URL) async -> Bool {
        var request = URLRequest(url: url, timeoutInterval: 2)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        // The app's own session: it also accepts the certificate the user trusted for the server.
        guard let (_, response) = try? await BublexServer.session.data(for: request),
              let http = response as? HTTPURLResponse else { return false }
        return http.statusCode < 500
    }

    /// Bublex on another machine: nothing to start, only look whether it answers, then load it.
    private func startRemoteFlow() {
        guard !flowRunning, let controller = windowController else { return }
        let model = controller.model
        model.remoteName = ServerSettings.remoteBase.map(RemoteLogic.hostLabel) ?? "the server"
        guard let base = ServerSettings.remoteBase else {
            if case .failure(let why) = RemoteLogic.parseAddress(ServerSettings.address), why != .empty {
                model.fail(why.text)
            } else {
                model.fail(RemoteLogic.explain(.noAddress, base: URL(string: "https://bublex.invalid/")!))
            }
            return
        }
        flowRunning = true
        model.setStarting("Connecting to \(RemoteLogic.hostLabel(base))…")
        Task { @MainActor [weak self] in
            guard let self = self else { return }
            defer { self.flowRunning = false }
            let state = await RemoteClient.check(base)
            guard ServerSettings.remoteBase == base else { return }
            self.remoteState = state
            self.lastRemoteCheck = Date()
            self.updateMenu()
            if state.answers {
                model.openApp(at: base)
            } else {
                model.fail(RemoteLogic.explain(state, base: base))
            }
        }
    }

    /// Starts the services if they are not running, waits until the backend answers, then loads the app.
    func startFlow() {
        if ServerSettings.isRemote {
            startRemoteFlow()
            return
        }
        windowController?.model.remoteName = nil
        guard !flowRunning, let controller = windowController, let manager = processManager else { return }
        let model = controller.model
        guard manager.scriptExists else {
            model.fail("Script not found: \(manager.scriptPath)\nSet the project folder in Preferences.")
            return
        }
        guard let appURL = appURL(), let healthURL = backendHealthURL() else {
            model.fail("The app address in Preferences is not a valid URL.")
            return
        }
        flowRunning = true
        model.setStarting("Checking Bublex…")

        Task { @MainActor [weak self] in
            guard let self = self else { return }
            defer { self.flowRunning = false }

            let backendUp = await Self.isUp(healthURL)
            let appUp = await Self.isUp(appURL)
            if !(backendUp && appUp) {
                model.message = "Starting services…"
                self.busyLabel = "Starting services…"
                self.updateMenu()
                let outcome = await withCheckedContinuation { continuation in
                    manager.perform(.start, .all) { continuation.resume(returning: $0) }
                }
                self.busyLabel = nil
                self.refresh()
                if !outcome.success {
                    let lines = outcome.output.split(separator: "\n").suffix(8).joined(separator: "\n")
                    model.fail(lines.isEmpty ? "The start script failed. See the log for details." : lines)
                    return
                }
            }

            await self.waitThenLoad(model, appURL: appURL, healthURL: healthURL)
        }
    }

    /// Waits until the backend and the app answer, gives the dev server a moment to finish
    /// preparing its scripts, then loads the app (an early load shows only the grey canvas).
    @MainActor
    private func waitThenLoad(_ model: BublexModel, appURL: URL, healthURL: URL) async {
        model.message = "Waiting for Bublex…"
        let deadline = Date().addingTimeInterval(90)
        var ready = false
        while Date() < deadline {
            let backend = await Self.isUp(healthURL)
            let app = await Self.isUp(appURL)
            if backend && app { ready = true; break }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        guard ready else {
            model.fail("Bublex did not answer at \(appURL.absoluteString) within 90 seconds. Open the log to see why.")
            return
        }
        // The app's entry script answering means the dev server is serving modules, not only the HTML.
        if let entry = URL(string: "/src/main.tsx", relativeTo: appURL) {
            let until = Date().addingTimeInterval(20)
            while Date() < until, !(await Self.isUp(entry)) { try? await Task.sleep(nanoseconds: 500_000_000) }
        }
        model.openApp(at: appURL)
    }

    /// After a restart from the menu the open page must not be reloaded while the servers are still
    /// coming up (that left a grey window): show the splash, wait, then load the app again.
    private func reloadWhenUp() {
        guard !flowRunning, let controller = windowController,
              let appURL = appURL(), let healthURL = backendHealthURL() else { return }
        flowRunning = true
        controller.model.setStarting("Restarting Bublex…")
        Task { @MainActor [weak self] in
            guard let self = self else { return }
            defer { self.flowRunning = false }
            await self.waitThenLoad(controller.model, appURL: appURL, healthURL: healthURL)
        }
    }

    /// After a start/stop/restart from the menu: keep the window in step with the services.
    private func windowAfter(_ action: ProcessManager.Action, _ service: ProcessManager.Service) {
        guard let controller = windowController else { return }
        if action == .stop {
            if service == .all || service == .backend {
                controller.model.fail("The services are stopped. Press Try again to start them.")
            }
        } else if controller.model.phase == .ready {
            reloadWhenUp()
        } else if controller.isVisible {
            startFlow()
        }
    }

    // MARK: - Links and clipboard

    private func open(_ urlString: String?) {
        if let urlString = urlString, let url = URL(string: urlString) {
            NSWorkspace.shared.open(url)
        }
    }

    private func copy(_ text: String, what: String, showText: Bool = true) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        notify(title: "\(what) copied", body: showText ? text : "")
    }

    @objc func openFrontendURL() { open(appURL()?.absoluteString ?? status?.frontend.url ?? "http://localhost:5173") }
    @objc func openBackendURL() {
        if ServerSettings.isRemote { openFrontendURL(); return }
        open(status?.backend.url ?? "http://localhost:8000")
    }
    @objc func openBackendDocs() {
        if ServerSettings.isRemote { openFrontendURL(); return }
        open(status?.backend.docsUrl ?? "http://localhost:8000/docs")
    }
    @objc func openOllamaURL() { open(status?.ollama.url ?? "http://localhost:11434") }

    @objc func copyMCPURL() {
        if ServerSettings.isRemote {
            if let base = ServerSettings.remoteBase { copy(RemoteLogic.mcpAddress(base), what: "MCP URL") }
            return
        }
        copy(status?.mcp.url ?? "http://localhost:8000/mcp", what: "MCP URL")
    }

    @objc func copyClaudeCommand() {
        if ServerSettings.isRemote {
            guard let base = ServerSettings.remoteBase else { return }
            Task { @MainActor [weak self] in
                // The MCP token is read from the server; that needs the menu bar to be signed in.
                let token = await RemoteClient.mcpToken(base)
                let command = RemoteLogic.claudeCommand(mcpAddress: RemoteLogic.mcpAddress(base), token: token)
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(command, forType: .string)
                self?.notify(title: "Claude command copied",
                             body: token == nil ? "Without the MCP token: sign in under Settings > Server, or add the token from Bublex > Settings > MCP." : "")
            }
            return
        }
        let url = status?.mcp.url ?? "http://localhost:8000/mcp"
        // Includes the Authorization header with the MCP token (BL-001) while the backend runs.
        copy(status?.claudeCommand ?? "claude mcp add --transport http --scope user bublex \(url)", what: "Claude command", showText: false)  // the command contains the MCP token
    }

    @objc func syncRemindersFromMenu() { Task { await ConnectedTools.shared.syncReminders(byHand: true) } }
    @objc func importContactsFromMenu() { Task { await ConnectedTools.shared.importContacts() } }
    @objc func captureClipboardFromMenu() { Task { await CaptureService.shared.captureClipboard() } }
    @objc func createNoteFromNextEventFromMenu() { Task { await CaptureService.shared.createNoteFromNextEvent() } }

    @objc func openLogsFromMenu() { openLogs() }

    func openLogs() {
        if ServerSettings.isRemote {
            // The logs are on the other machine; the settings say where Bublex runs.
            openPreferences(tab: "server")
            return
        }
        guard let path = processManager?.logsPath else { return }
        try? FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
        NSWorkspace.shared.selectFile(nil, inFileViewerRootedAtPath: path)
    }

    func openPreferences(tab: String? = nil) {
        if let tab = tab { UserDefaults.standard.set(tab, forKey: "preferencesTab") }
        if preferencesWindow == nil {
            let hostingController = NSHostingController(rootView: PreferencesView())
            preferencesWindow = NSWindow(contentViewController: hostingController)
            preferencesWindow?.title = "Bublex Settings"
            preferencesWindow?.styleMask = [.titled, .closable]
            preferencesWindow?.center()
        }
        preferencesWindow?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc func openPreferencesFromMenu() { openPreferences() }

    func showAbout() {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.orderFrontStandardAboutPanel(options: [
            .applicationName: "Bublex",
            .credits: NSAttributedString(string: ServerSettings.isRemote
                                         ? "Where notes become answers.\nThe window shows your Bublex at \(ServerSettings.remoteBase.map(RemoteLogic.hostLabel) ?? "another machine")."
                                         : "Where notes become answers.\nBublex runs on your Mac: the window shows the local app.",
                                         attributes: [.font: NSFont.systemFont(ofSize: 11)]),
        ])
    }

    @objc func quit() {
        NSApplication.shared.terminate(nil)
    }

    // MARK: - Notifications

    private func refreshNotificationsItem() {
        notificationsItem.title = notificationPoller.enabled ? "Notifications: on" : "Notifications: off"
        notificationsItem.state = notificationPoller.enabled ? .on : .off
    }

    @objc func toggleNotifications() {
        notificationPoller.enabled.toggle()
        if notificationPoller.enabled { notificationPoller.requestAuthorization() }
        refreshNotificationsItem()
    }

    @objc func testNotification() { notificationPoller.sendTest() }
    @objc func openNotificationPreferences() { openPreferences(tab: "general") }
    @objc func showAppLog() { AppLog.reveal() }

    /// Opens the window at a path inside the app (a notification click).
    func openRoute(_ route: String) {
        let path = NotificationLogic.safeRoute(route)
        windowController?.model.open(route: path)
        openBublexWindow()
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        if let route = response.notification.request.content.userInfo[NotificationPoller.routeKey] as? String { openRoute(route) }
        completionHandler()
    }

    /// Show banners while Bublex is the active app too.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    private func notify(title: String, body: String) {
        let defaults = UserDefaults.standard
        guard defaults.object(forKey: "showNotifications") == nil || defaults.bool(forKey: "showNotifications") else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }
}

// Made with Bob
