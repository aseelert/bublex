import AppKit
import Foundation
import os
import UserNotifications

/// Native desktop notifications from the Today digest.
///
/// While the app runs it asks Bublex (`GET /api/notifications`) for the active items every 15 minutes and
/// posts ONE grouped notification for the items it has not announced yet. The rules (dedupe, quiet hours,
/// grouping, routes, the texts of the last check) live in `NotificationLogic`.
/// Where the request goes and how it signs in is decided by `BublexServer`: the backend on this Mac (with
/// the helper token, needed only when "Require login" is on) or the server from Settings > Server (with
/// the token from the Keychain). The request carries no `Origin` header, like curl.
///
/// An item counts as announced only when macOS took the notification. When Bublex may not post (permission
/// not given, or macOS refused it), the items stay new and are announced on a later check. Every check writes
/// its time and result for Settings > General, and a failed check writes its reason into the app log.
final class NotificationPoller {
    static let interval: TimeInterval = 15 * 60
    static let seenKey = "desktopNotificationSeenKeys"
    static let routeKey = "route"
    static let lastCheckAtKey = "desktopLastCheckAt"
    static let lastCheckTextKey = "desktopLastCheckText"
    static let lastCheckOKKey = "desktopLastCheckOK"
    static let permissionKey = "desktopPermission"

    private var timer: Timer?
    private var running = false
    private let defaults = UserDefaults.standard

    /// Where a click goes (a path inside the app).
    var onOpen: ((String) -> Void)?
    /// Told after every check whether Bublex refused it for want of a login (the menu shows a line then).
    var onLoginRequired: ((Bool) -> Void)?

    var enabled: Bool {
        get { defaults.object(forKey: "desktopNotifications") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "desktopNotifications") }
    }
    private var quietStart: Int { defaults.object(forKey: "desktopQuietStart") as? Int ?? 22 }
    private var quietEnd: Int { defaults.object(forKey: "desktopQuietEnd") as? Int ?? 7 }
    private var maxLines: Int { max(1, min(10, defaults.object(forKey: "desktopMaxItems") as? Int ?? 5)) }

    func start() {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: Self.interval, repeats: true) { [weak self] _ in self?.poll() }
        // First look shortly after launch, once the backend has had time to answer.
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in self?.poll() }
        // Settings > General: "Check Now".
        NotificationCenter.default.addObserver(forName: .bublexCheckNotificationsNow, object: nil, queue: .main) { [weak self] _ in
            self?.poll(force: true)
        }
    }

    func requestAuthorization(then done: ((NotificationLogic.Permission) -> Void)? = nil) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, error in
            if let error = error {
                AppLog.write("Notifications: macOS did not give the permission: \(error.localizedDescription)")
            } else if !granted {
                AppLog.write("Notifications: not allowed for Bublex (System Settings > Notifications > Bublex).")
            }
            Self.refreshPermission { permission in done?(permission) }
        }
    }

    /// Reads the permission from macOS and keeps it for the settings. Calls back on the main thread.
    static func refreshPermission(_ done: ((NotificationLogic.Permission) -> Void)? = nil) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let permission: NotificationLogic.Permission
            switch settings.authorizationStatus {
            case .authorized: permission = .authorized
            case .denied: permission = .denied
            case .notDetermined: permission = .notDetermined
            case .provisional: permission = .provisional
            case .ephemeral: permission = .ephemeral
            @unknown default: permission = .unknown
            }
            DispatchQueue.main.async {
                UserDefaults.standard.set(permission.rawValue, forKey: permissionKey)
                done?(permission)
            }
        }
    }

    /// `force`: from "Check Now" in the settings, also in quiet hours.
    func poll(force: Bool = false) {
        guard !running else { return }
        guard enabled else { record(.switchedOff); return }
        let hour = Calendar.current.component(.hour, from: Date())
        if !force && NotificationLogic.isQuiet(hour: hour, start: quietStart, end: quietEnd) {
            record(.quietHours)
            return
        }
        guard let request = BublexServer.request("/api/notifications?status=active&limit=200") else {
            record(.failed(.unreachable(ServerSettings.isRemote ? "no server address yet (Settings > Server)" : "the backend address is not valid")))
            return
        }
        running = true
        BublexServer.session.dataTask(with: request) { [weak self] data, response, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if let error = error {
                    self.finish(.failed(.unreachable(error.localizedDescription)))
                    return
                }
                let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                let json = data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
                let digest = code == 200 ? data.flatMap { try? JSONDecoder().decode(DigestResponse.self, from: $0) } : nil
                if let problem = NotificationLogic.problem(statusCode: code, json: json, decoded: digest != nil) {
                    self.finish(.failed(problem))
                    return
                }
                self.handle(digest?.notifications ?? [])
            }
        }.resume()
    }

    private func handle(_ feed: [DigestItem]) {
        let seen = Set(defaults.stringArray(forKey: Self.seenKey) ?? [])
        let fresh = NotificationLogic.fresh(feed, seen: seen)
        guard let message = NotificationLogic.message(for: fresh, maxLines: maxLines) else {
            defaults.set(NotificationLogic.remembered(seen: seen, announced: [], feed: feed), forKey: Self.seenKey)
            finish(.nothingNew(feed.count))
            return
        }
        Self.refreshPermission { [weak self] permission in
            guard let self = self else { return }
            guard permission.canPost else {
                // Keep the items new: they are announced once Bublex may post.
                self.defaults.set(NotificationLogic.rememberedWithoutDelivery(seen: seen, feed: feed), forKey: Self.seenKey)
                if permission == .notDetermined { self.requestAuthorization() }
                self.finish(.notAllowed(permission))
                return
            }
            self.post(title: message.title, body: message.body, route: message.route) { error in
                if let error = error {
                    self.defaults.set(NotificationLogic.rememberedWithoutDelivery(seen: seen, feed: feed), forKey: Self.seenKey)
                    self.finish(.notDelivered(error.localizedDescription))
                } else {
                    self.defaults.set(NotificationLogic.remembered(seen: seen, announced: fresh, feed: feed), forKey: Self.seenKey)
                    self.finish(.announced(fresh.count))
                }
            }
        }
    }

    private func finish(_ outcome: NotificationLogic.Outcome) {
        running = false
        record(outcome)
    }

    /// Time and result of the check for Settings > General; the reason of a failure also goes to the app log.
    private func record(_ outcome: NotificationLogic.Outcome) {
        let text = outcome.text(remote: ServerSettings.isRemote)
        defaults.set(Date().timeIntervalSince1970, forKey: Self.lastCheckAtKey)
        defaults.set(text, forKey: Self.lastCheckTextKey)
        defaults.set(outcome.ok, forKey: Self.lastCheckOKKey)
        if !outcome.ok { AppLog.write("Notifications: \(text)") }
        if let signedIn = outcome.signedIn { onLoginRequired?(!signedIn) }
    }

    /// Hands one notification to macOS. `done` gets macOS's error, on the main thread.
    func post(title: String, body: String, route: String, done: ((Error?) -> Void)? = nil) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.userInfo = [Self.routeKey: route]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)) { error in
            if let error = error { AppLog.write("Notifications: macOS refused a notification: \(error.localizedDescription)") }
            DispatchQueue.main.async { done?(error) }
        }
    }

    /// Menu item "Test notification": works even in quiet hours or when switched off, so setup can be checked.
    func sendTest() {
        requestAuthorization { [weak self] permission in
            guard let self = self else { return }
            guard permission.canPost else {
                self.note("Test not sent: \(permission.text)", ok: false)
                AppLog.write("Notifications: test not sent: \(permission.text)")
                return
            }
            self.post(title: "Bublex notifications work", body: "Real ones open Today or the item they are about.", route: "/today") { error in
                if let error = error {
                    self.note("Test refused by macOS: \(error.localizedDescription)", ok: false)
                } else {
                    self.note("Test sent. No banner? A Focus may hold it back; it is in Notification Center.", ok: true)
                }
            }
        }
    }

    private func note(_ text: String, ok: Bool) {
        defaults.set(Date().timeIntervalSince1970, forKey: Self.lastCheckAtKey)
        defaults.set(text, forKey: Self.lastCheckTextKey)
        defaults.set(ok, forKey: Self.lastCheckOKKey)
    }

    // MARK: - System Settings

    /// System Settings > Notifications, at Bublex where macOS supports that.
    static func openNotificationSettings() {
        let id = Bundle.main.bundleIdentifier ?? "com.bublex.app"
        let candidates = ["x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(id)",
                          "x-apple.systempreferences:com.apple.preference.notifications"]
        for text in candidates {
            if let url = URL(string: text), NSWorkspace.shared.open(url) { return }
        }
    }

    /// System Settings > Focus: a Focus holds back the banners of apps it does not allow.
    static func openFocusSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.Focus-Settings.extension") { NSWorkspace.shared.open(url) }
    }
}

extension Notification.Name {
    /// Settings > General asks for a check of the digest right now.
    static let bublexCheckNotificationsNow = Notification.Name("BublexCheckNotificationsNow")
}

/// The app's own log: `~/Library/Logs/Bublex/mac-app.log` (also when Bublex runs on another machine, whose
/// server logs are there). One line per event; nothing that looks like a token is written
/// (`NotificationLogic.logSafe`), and request headers are never logged.
enum AppLog {
    static let maxBytes = 1_000_000
    private static let queue = DispatchQueue(label: "com.bublex.app.log")
    private static let logger = Logger(subsystem: "com.bublex.app", category: "menu")

    static var folder: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Bublex", isDirectory: true)
    }
    static var file: URL { folder.appendingPathComponent("mac-app.log") }

    static func write(_ text: String) {
        let safe = NotificationLogic.logSafe(text)
        logger.notice("\(safe, privacy: .public)")
        let stamp = ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: [.withInternetDateTime])
        queue.async {
            let manager = FileManager.default
            try? manager.createDirectory(at: folder, withIntermediateDirectories: true)
            if let size = (try? manager.attributesOfItem(atPath: file.path))?[.size] as? Int, size > maxBytes {
                let old = folder.appendingPathComponent("mac-app.1.log")
                try? manager.removeItem(at: old)
                try? manager.moveItem(at: file, to: old)
            }
            let line = Data("\(stamp) \(safe)\n".utf8)
            if let handle = try? FileHandle(forWritingTo: file) {
                defer { try? handle.close() }
                _ = try? handle.seekToEnd()
                try? handle.write(contentsOf: line)
            } else {
                try? line.write(to: file, options: .atomic)
            }
        }
    }

    /// Shows the log in Finder.
    static func reveal() {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if FileManager.default.fileExists(atPath: file.path) {
            NSWorkspace.shared.activateFileViewerSelecting([file])
        } else {
            NSWorkspace.shared.open(folder)
        }
    }
}
