import Foundation
import UserNotifications

/// Native desktop notifications from the Today digest.
///
/// While the app runs it asks the local backend (`GET /api/notifications`, loopback only) for the
/// active items every 15 minutes and posts ONE grouped notification for the items it has not announced
/// yet. The rules (dedupe, quiet hours, grouping, routes) live in `NotificationLogic`.
/// The digest endpoint needs no token (only `/mcp` does); the request carries no `Origin` header, like curl.
/// Only titles are shown; the server already masks sensitive notes and personal accounts.
final class NotificationPoller {
    static let interval: TimeInterval = 15 * 60
    static let seenKey = "desktopNotificationSeenKeys"
    static let routeKey = "route"

    private var timer: Timer?
    private var running = false
    private let defaults = UserDefaults.standard

    /// Where a click goes (a path inside the app).
    var onOpen: ((String) -> Void)?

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
    }

    func requestAuthorization() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    private func digestURL() -> URL? {
        let port = ProcessManager.validPort(defaults.string(forKey: "backendPort")) ?? "8000"
        return URL(string: "http://localhost:\(port)/api/notifications?status=active&limit=200")
    }

    func poll() {
        guard enabled, !running, let url = digestURL() else { return }
        let hour = Calendar.current.component(.hour, from: Date())
        if NotificationLogic.isQuiet(hour: hour, start: quietStart, end: quietEnd) { return }
        running = true
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.running = false
                guard let data = data, (response as? HTTPURLResponse)?.statusCode == 200,
                      let digest = try? JSONDecoder().decode(DigestResponse.self, from: data) else { return }  // backend down or digest switched off: stay silent
                self.handle(digest.notifications)
            }
        }.resume()
    }

    private func handle(_ feed: [DigestItem]) {
        let seen = Set(defaults.stringArray(forKey: Self.seenKey) ?? [])
        let fresh = NotificationLogic.fresh(feed, seen: seen)
        defaults.set(NotificationLogic.remembered(seen: seen, announced: fresh, feed: feed), forKey: Self.seenKey)
        guard let message = NotificationLogic.message(for: fresh, maxLines: maxLines) else { return }
        post(title: message.title, body: message.body, route: message.route)
    }

    func post(title: String, body: String, route: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.userInfo = [Self.routeKey: route]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }

    /// Menu item "Test notification": works even in quiet hours or when switched off, so setup can be checked.
    func sendTest() {
        requestAuthorization()
        post(title: "Bublex notifications work", body: "Real ones open Today or the item they are about.", route: "/today")
    }
}
