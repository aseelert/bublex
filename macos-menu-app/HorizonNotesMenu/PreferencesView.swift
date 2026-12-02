import SwiftUI

/// Bublex preferences: two tabs in the standard macOS grouped-form style.
/// General = what most people change; Server = where the app finds and runs the local services.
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

    @State private var showingPathPicker = false

    var body: some View {
        TabView {
            general
                .tabItem { Label("General", systemImage: "gearshape") }
            server
                .tabItem { Label("Server", systemImage: "server.rack") }
        }
        .frame(width: 520, height: 420)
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
                    .disabled(showWindowAtLaunch)
                    .help("The window starts the services itself. This only matters when Bublex opens into the menu bar.")
            }
            Section("When Bublex quits") {
                Toggle("Stop the services", isOn: $stopServicesOnQuit)
                    .help("Off: your notes stay reachable for MCP clients after you quit the app.")
            }
            Section("Appearance") {
                Toggle("Show in Dock", isOn: $showInDock)
                    .help("Bublex always stays in the menu bar.")
                Toggle("Notify when services start or stop", isOn: $showNotifications)
            }
        }
        .formStyle(.grouped)
    }

    // MARK: Server

    private var server: some View {
        Form {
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
                Text("Ports apply at the next restart. Leave the window address on Automatic unless you run Bublex elsewhere.")
                    .foregroundStyle(.secondary)
            }
            Section("Monitoring") {
                LabeledContent("Check status every") {
                    HStack {
                        Slider(value: $statusCheckInterval, in: 1...30, step: 1).frame(width: 180)
                        Text("\(Int(statusCheckInterval)) s").monospacedDigit().frame(width: 36, alignment: .trailing)
                    }
                }
            }
            Section {
                HStack {
                    Spacer()
                    Button("Restore Defaults", action: resetToDefaults)
                }
            }
        }
        .formStyle(.grouped)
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
    }
}

struct PreferencesView_Previews: PreviewProvider {
    static var previews: some View {
        PreferencesView()
    }
}
