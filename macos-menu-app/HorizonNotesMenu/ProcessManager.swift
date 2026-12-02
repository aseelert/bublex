import Foundation

/// Runs `scripts/bublex.sh` (or `synaptik.sh` in older checkouts), the one script that sets up, starts, stops and inspects Bublex.
/// Everything here is asynchronous: the script can take several seconds (it waits until a service
/// answers), and the menu bar must never freeze while it runs.
final class ProcessManager {
    enum Action: String { case start, stop, restart }
    enum Service: String { case all, backend, frontend }

    struct Outcome {
        let success: Bool
        let output: String
    }

    let projectPath: String
    private let actionQueue = DispatchQueue(label: "bublex.actions", qos: .userInitiated)
    private let statusQueue = DispatchQueue(label: "bublex.status", qos: .utility)

    init(projectPath: String) {
        self.projectPath = projectPath
    }

    /// `scripts/bublex.sh`; older checkouts only have `scripts/synaptik.sh`.
    var scriptPath: String {
        let new = "\(projectPath)/scripts/bublex.sh"
        return FileManager.default.isExecutableFile(atPath: new) ? new : "\(projectPath)/scripts/synaptik.sh"
    }
    var scriptExists: Bool { FileManager.default.isExecutableFile(atPath: scriptPath) }
    var logsPath: String { "\(projectPath)/.run/logs" }

    // MARK: - Public API

    func perform(_ action: Action, _ service: Service = .all, completion: @escaping (Outcome) -> Void) {
        actionQueue.async {
            // Starting can include a first-time dependency install, so allow plenty of time.
            let result = self.runScript([action.rawValue, service.rawValue], timeout: 300)
            DispatchQueue.main.async { completion(Outcome(success: result.status == 0, output: result.output)) }
        }
    }

    func fetchStatus(completion: @escaping (ServiceStatus?, String?) -> Void) {
        statusQueue.async {
            guard self.scriptExists else {
                DispatchQueue.main.async { completion(nil, "Script not found: \(self.scriptPath)") }
                return
            }
            let result = self.runScript(["status", "--json"], timeout: 20)
            let status = StatusChecker.parse(Data(result.output.utf8))
            DispatchQueue.main.async {
                completion(status, status == nil ? "Could not read status from the script" : nil)
            }
        }
    }

    // MARK: - Script execution

    /// Ports come from Preferences so the app and the script always talk about the same services.
    private func environment() -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        // GUI apps start with a minimal PATH; the script needs Homebrew's python3.11, node and npm.
        let extra = "/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        env["PATH"] = extra + ":" + (env["PATH"] ?? "")
        env["NO_COLOR"] = "1"

        let defaults = UserDefaults.standard
        if let port = Self.validPort(defaults.string(forKey: "backendPort")) { env["BACKEND_PORT"] = port }
        if let port = Self.validPort(defaults.string(forKey: "frontendPort")) { env["FRONTEND_PORT"] = port }
        return env
    }

    static func validPort(_ value: String?) -> String? {
        guard let value = value?.trimmingCharacters(in: .whitespaces), let number = Int(value), (1...65535).contains(number) else {
            return nil
        }
        return String(number)
    }

    private func runScript(_ arguments: [String], timeout: TimeInterval) -> (status: Int32, output: String) {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/bash")
        task.arguments = [scriptPath] + arguments
        task.currentDirectoryURL = URL(fileURLWithPath: projectPath)
        task.environment = environment()

        let pipe = Pipe()
        task.standardOutput = pipe
        task.standardError = pipe

        do {
            try task.run()
        } catch {
            return (127, "Could not run \(scriptPath): \(error.localizedDescription)")
        }

        // Kill a hung script rather than leaving the menu in "busy" forever.
        let watchdog = DispatchWorkItem { if task.isRunning { task.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: watchdog)

        // The script's background services write to log files, so the pipe closes when the script exits.
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        task.waitUntilExit()
        watchdog.cancel()

        return (task.terminationStatus, String(data: data, encoding: .utf8) ?? "")
    }
}

// Made with Bob
