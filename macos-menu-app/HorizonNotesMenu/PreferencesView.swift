import AppKit
import SwiftUI

/// Bublex preferences: two tabs in the standard macOS grouped-form style.
/// General = what most people change; Server = where Bublex runs: on this Mac (the app starts and stops the
/// services) or on another machine (a container, a NAS, a server), which the app only connects to.
struct PreferencesView: View {
    @AppStorage("projectPath") private var projectPath = ""
    @AppStorage("backendPort") private var backendPort = "8000"
    @AppStorage("frontendPort") private var frontendPort = "5173"
    @AppStorage("statusCheckInterval") private var statusCheckInterval = 5.0
    @AppStorage("showNotifications") private var showNotifications = true
    @AppStorage("autoStartServices") private var autoStartServices = false
    @AppStorage("appURL") private var appURL = ""
    @AppStorage("showWindowAtLaunch") private var showWindowAtLaunch = true
    @AppStorage("stopServicesOnQuit") private var stopServicesOnQuit = false
    @AppStorage("showInDock") private var showInDock = true
    @AppStorage("desktopNotifications") private var desktopNotifications = true
    @AppStorage("desktopQuietStart") private var desktopQuietStart = 22
    @AppStorage("desktopQuietEnd") private var desktopQuietEnd = 7
    @AppStorage("desktopMaxItems") private var desktopMaxItems = 5
    @AppStorage(NotificationPoller.lastCheckAtKey) private var lastCheckAt = 0.0
    @AppStorage(NotificationPoller.lastCheckTextKey) private var lastCheckText = ""
    @AppStorage(NotificationPoller.lastCheckOKKey) private var lastCheckOK = true
    @AppStorage(NotificationPoller.permissionKey) private var permissionRaw = NotificationLogic.Permission.unknown.rawValue
    @AppStorage(ServerSettings.modeKey) private var serverMode = "local"
    @AppStorage("preferencesTab") private var tab = "general"

    @State private var showingPathPicker = false
    @StateObject private var remote = ServerPrefsModel()

    var body: some View {
        TabView(selection: $tab) {
            general
                .tabItem { Label("General", systemImage: "gearshape") }
                .tag("general")
            server
                .tabItem { Label("Server", systemImage: "server.rack") }
                .tag("server")
        }
        .frame(width: 520, height: 640)
        .fileImporter(isPresented: $showingPathPicker, allowedContentTypes: [.folder], allowsMultipleSelection: false) { result in
            if case .success(let urls) = result, let url = urls.first { projectPath = url.path }
        }
    }

    // MARK: General

    private var general: some View {
        Form {
            Section("When Bublex opens") {
                Toggle("Open the Bublex window", isOn: $showWindowAtLaunch)
                Toggle("Start the services in the background", isOn: $autoStartServices)
                    .disabled(showWindowAtLaunch || serverMode == "remote")
                    .help("The window starts the services itself. This only matters when Bublex opens into the menu bar.")
            }
            Section("When Bublex quits") {
                Toggle("Stop the services", isOn: $stopServicesOnQuit)
                    .disabled(serverMode == "remote")
                    .help("Off: your notes stay reachable for MCP clients after you quit the app.")
            }
            Section {
                Toggle("Desktop notifications", isOn: $desktopNotifications)
                Stepper("Quiet from \(desktopQuietStart):00", value: $desktopQuietStart, in: 0...23)
                    .disabled(!desktopNotifications)
                Stepper("Quiet until \(desktopQuietEnd):00", value: $desktopQuietEnd, in: 0...23)
                    .disabled(!desktopNotifications)
                Stepper("At most \(desktopMaxItems) titles per notification", value: $desktopMaxItems, in: 1...10)
                    .disabled(!desktopNotifications)
                notificationStatus
            } header: {
                Text("Today digest")
            } footer: {
                Text("Overdue and due activities, quiet accounts and stale opportunities, checked every 15 minutes. Same start and end hour turns quiet hours off. No banner although macOS allows it? A Focus (Do Not Disturb, Work, …) holds back the banners of apps it does not allow; they still land in Notification Center. Add Bublex to the Focus's allowed apps.")
                    .foregroundStyle(.secondary)
            }
            Section("Appearance") {
                Toggle("Show in Dock", isOn: $showInDock)
                    .help("Bublex always stays in the menu bar.")
                Toggle("Notify when services start or stop", isOn: $showNotifications)
            }
        }
        .formStyle(.grouped)
    }

    /// Why a notification shows or not: the macOS permission and the last look at the digest.
    @ViewBuilder private var notificationStatus: some View {
        let permission = NotificationLogic.Permission(rawValue: permissionRaw) ?? .unknown
        LabeledContent("macOS permission") {
            Label(permission.text, systemImage: permission.canPost ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                .foregroundStyle(permission.canPost ? Color.green : Color.orange)
                .fixedSize(horizontal: false, vertical: true)
        }
        LabeledContent("Last check") {
            if lastCheckAt > 0 {
                VStack(alignment: .trailing, spacing: 2) {
                    Text(Date(timeIntervalSince1970: lastCheckAt), format: .dateTime.day().month().hour().minute())
                        .monospacedDigit()
                    Text(lastCheckText)
                        .foregroundStyle(lastCheckOK ? Color.secondary : Color.orange)
                        .multilineTextAlignment(.trailing)
                        .fixedSize(horizontal: false, vertical: true)
                }
            } else {
                Text("Not yet (the first check runs 20 seconds after the app starts)").foregroundStyle(.secondary)
            }
        }
        HStack {
            Button("Check Now") { NotificationCenter.default.post(name: .bublexCheckNotificationsNow, object: nil) }
                .disabled(!desktopNotifications)
                .help("Reads the digest now, also in quiet hours.")
            Spacer()
            Button("Notification Settings…") { NotificationPoller.openNotificationSettings() }
            Button("Focus…") { NotificationPoller.openFocusSettings() }
                .help("System Settings > Focus: allow Bublex in a Focus so its banners show.")
        }
        .onAppear { NotificationPoller.refreshPermission() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            NotificationPoller.refreshPermission()
        }
    }

    // MARK: Server

    private var server: some View {
        Form {
            Section {
                Picker("Bublex runs", selection: $serverMode) {
                    Text("On this Mac").tag("local")
                    Text("On another machine").tag("remote")
                }
                .pickerStyle(.segmented)
            } footer: {
                Text(serverMode == "remote"
                     ? "The app only connects: a container, a NAS or a server runs Bublex and keeps the notes. Starting, stopping and logs happen there."
                     : "The app starts and stops Bublex on this Mac.")
                    .foregroundStyle(.secondary)
            }
            if serverMode == "remote" {
                remoteSections
            } else {
                localSections
            }
            Section("Monitoring") {
                LabeledContent("Check status every") {
                    HStack {
                        Slider(value: $statusCheckInterval, in: 1...30, step: 1).frame(width: 180)
                        Text("\(Int(statusCheckInterval)) s").monospacedDigit().frame(width: 36, alignment: .trailing)
                    }
                }
                .disabled(serverMode == "remote")
                .help("Another machine is asked every 30 seconds and whenever you open the menu.")
            }
            Section {
                HStack {
                    Spacer()
                    Button("Restore Defaults", action: resetToDefaults)
                }
            }
        }
        .formStyle(.grouped)
        .task(id: serverMode) { if serverMode == "remote" { await remote.check() } }
    }

    @ViewBuilder private var localSections: some View {
        Section("Project") {
            LabeledContent("Folder") {
                HStack(spacing: 6) {
                    TextField("", text: $projectPath, prompt: Text("~/GitHub/bublex"))
                        .labelsHidden()
                    Button("Choose…") { showingPathPicker = true }
                }
            }
        }
        Section {
            LabeledContent("Backend port") {
                TextField("", text: $backendPort, prompt: Text("8000")).labelsHidden().frame(width: 80)
            }
            LabeledContent("Frontend port") {
                TextField("", text: $frontendPort, prompt: Text("5173")).labelsHidden().frame(width: 80)
            }
            LabeledContent("Window address") {
                TextField("", text: $appURL, prompt: Text("Automatic")).labelsHidden()
            }
        } header: {
            Text("Addresses")
        } footer: {
            Text("Ports apply at the next restart. Leave the window address on Automatic.")
                .foregroundStyle(.secondary)
        }
    }

    // MARK: Server on another machine

    @ViewBuilder private var remoteSections: some View {
        Section {
            LabeledContent("Address") {
                HStack(spacing: 6) {
                    TextField("", text: $remote.draft, prompt: Text("https://nas.lan:8000"))
                        .labelsHidden()
                        .autocorrectionDisabled()
                        .onSubmit { Task { await remote.apply() } }
                    Button("Connect") { Task { await remote.apply() } }
                        .disabled(remote.busy)
                }
            }
            if let problem = remote.problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
            } else if remote.busy {
                HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Asking the server…").foregroundStyle(.secondary) }
            } else {
                serverLine
            }
            if let seen = remote.untrusted {
                VStack(alignment: .leading, spacing: 6) {
                    Text(remote.certificateChanged
                         ? "The certificate of this server is not the one you trusted before. Trust it only if you set the server up again yourself."
                         : "This Mac does not know the certificate of this server (it is self-signed). Compare this SHA-256 fingerprint with the one in the server's log, then trust it.")
                        .fixedSize(horizontal: false, vertical: true)
                    Text(seen.fingerprint)
                        .font(.system(size: 11, design: .monospaced))
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("On the server: docker compose logs bublex | grep fingerprint")
                        .font(.system(size: 11)).foregroundStyle(.secondary).textSelection(.enabled)
                    Button("Trust This Certificate") { Task { await remote.trust() } }
                }
            }
        } header: {
            Text("Server")
        } footer: {
            Text("Use https://. For a Bublex on this Mac (localhost) plain http:// works too, and its certificate is accepted without asking.")
                .foregroundStyle(.secondary)
        }
        if remote.state.answers {
            Section {
                switch remote.state {
                case .connected(.signedIn):
                    HStack {
                        Label("Signed in. The token is in your Keychain.", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                        Spacer()
                        Button("Sign Out") { Task { await remote.signOut() } }.disabled(remote.busy)
                    }
                case .connected(.notNeeded):
                    Label("This Bublex asks for no login.", systemImage: "info.circle").foregroundStyle(.secondary)
                case .setupNeeded:
                    Label("This Bublex has no password yet. Open the Bublex window and set one with the setup code from the server's log, then sign in here.",
                          systemImage: "key.fill").foregroundStyle(.orange)
                default:
                    if remote.askingCode {
                        // The password was right; the server asks for the code from the authenticator app (#109).
                        LabeledContent("Code") {
                            HStack(spacing: 6) {
                                TextField("", text: $remote.code, prompt: Text("6 digits"))
                                    .labelsHidden()
                                    .font(.system(.body, design: .monospaced))
                                    .textContentType(.oneTimeCode)
                                    .autocorrectionDisabled()
                                    .onChange(of: remote.code) { _, typed in
                                        let digits = RemoteLogic.codeDigits(typed)
                                        if digits != typed { remote.code = digits }
                                    }
                                    .onSubmit { Task { await remote.submitCode() } }
                                Button("Sign In") { Task { await remote.submitCode() } }
                                    .disabled(remote.busy || !RemoteLogic.codeComplete(remote.code))
                                Button("Cancel") { remote.cancelSignIn() }
                                    .disabled(remote.busy)
                            }
                        }
                        Text(RemoteLogic.codePrompt).foregroundStyle(.secondary)
                    } else {
                        LabeledContent("Password") {
                            HStack(spacing: 6) {
                                SecureField("", text: $remote.password, prompt: Text("Your Bublex password"))
                                    .labelsHidden()
                                    .onSubmit { Task { await remote.signIn() } }
                                Button("Sign In") { Task { await remote.signIn() } }
                                    .disabled(remote.busy || remote.password.isEmpty)
                            }
                        }
                    }
                    if let message = remote.signInMessage {
                        Label(message, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                    }
                }
            } header: {
                Text("Menu bar: notifications and capture")
            } footer: {
                Text("Signing in once logs the window in and lets the menu bar show notifications, capture notes and copy the MCP command. With the code from an authenticator app on, the code is asked after the password. The password and the code are not stored. The Mac keeps a token in your Keychain; you can end it here or in Bublex under Settings > Security.")
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder private var serverLine: some View {
        let host = remote.base.map(RemoteLogic.hostLabel) ?? ""
        switch remote.state {
        case .noAddress:
            Text("Enter the address and press Connect.").foregroundStyle(.secondary)
        case .unknown:
            EmptyView()
        case .unreachable(let why):
            Label("\(host) does not answer: \(why)", systemImage: "xmark.circle.fill").foregroundStyle(.red)
        case .certificateNotTrusted:
            Label("\(host) answers, but its certificate is not trusted yet.", systemImage: "lock.trianglebadge.exclamationmark").foregroundStyle(.orange)
        case .notBublex(let code):
            Label("\(host) answers (status \(code)), but not as Bublex.", systemImage: "xmark.circle.fill").foregroundStyle(.red)
        case .setupNeeded, .connected:
            Label("Connected to \(host)", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        }
    }

    private func resetToDefaults() {
        let homeDir = FileManager.default.homeDirectoryForCurrentUser.path
        projectPath = "\(homeDir)/GitHub/bublex"
        backendPort = "8000"
        frontendPort = "5173"
        statusCheckInterval = 5.0
        showNotifications = true
        autoStartServices = false
        appURL = ""
        showWindowAtLaunch = true
        stopServicesOnQuit = false
        showInDock = true
        desktopNotifications = true
        desktopQuietStart = 22
        desktopQuietEnd = 7
        desktopMaxItems = 5
        // Where Bublex runs, the server address and the sign-in stay as they are: Restore Defaults must not cut the connection.
    }
}

struct PreferencesView_Previews: PreviewProvider {
    static var previews: some View {
        PreferencesView()
    }
}
