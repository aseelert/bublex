import Foundation

/// Pure rules for the desktop notifications (no UI, no network), so they can be checked on their own:
/// `Tests/notification_logic_check.sh` compiles this file together with a small test program.
///
/// The app reads the same digest as the Today page (`GET /api/notifications`, active items only; the
/// server already hides dismissed and snoozed ones) and turns the items it has not announced yet into
/// ONE grouped notification. Only titles are used: the server keeps note content out of the digest, and
/// the title of an activity of a personal account is replaced here by "Private activity", as on the Today page.
struct DigestItem: Decodable, Equatable {
    let key: String
    let kind: String
    let severity: String
    let title: String
    let subtitle: String?
    let entityType: String?
    let entityId: Int?
    let accountId: Int?
    let state: String?
    let isPersonal: Bool?

    enum CodingKeys: String, CodingKey {
        case key, kind, severity, title, subtitle, state
        case entityType = "entity_type"
        case entityId = "entity_id"
        case accountId = "account_id"
        case isPersonal = "is_personal"
    }
}

struct DigestResponse: Decodable {
    let notifications: [DigestItem]
}

enum NotificationLogic {
    /// Kinds worth interrupting someone for. Index problems, update notices and "N new notes" stay in the bell.
    static let allowedKinds: Set<String> = [
        "activity_overdue", "activity_due_today", "activity_due_soon",
        "account_stale", "opportunity_stale", "backup_stale",
    ]

    static let maxStoredKeys = 500

    /// What the Today page shows instead of the title of an activity of a personal account.
    static let privateTitle = "Private activity"

    /// The line a notification shows for an item.
    static func displayTitle(_ item: DigestItem) -> String {
        item.isPersonal == true ? privateTitle : item.title
    }

    /// True when `hour` (0-23) lies in the quiet window. A window that wraps midnight (22 to 7) works;
    /// start == end means no quiet hours.
    static func isQuiet(hour: Int, start: Int, end: Int) -> Bool {
        if start == end { return false }
        if start < end { return hour >= start && hour < end }
        return hour >= start || hour < end
    }

    /// Items that may be announced: an allowed kind, still active, not announced before. Order is kept
    /// (the server sorts errors first), duplicates by key are dropped.
    static func fresh(_ items: [DigestItem], seen: Set<String>) -> [DigestItem] {
        var result: [DigestItem] = []
        var taken = Set<String>()
        for item in items where allowedKinds.contains(item.kind) && (item.state ?? "active") == "active" {
            if seen.contains(item.key) || taken.contains(item.key) { continue }
            taken.insert(item.key)
            result.append(item)
        }
        return result
    }

    /// Keys to remember after a run: what was just announced plus the keys still in the feed (so an item
    /// that is dismissed and later returns with a new key is announced again, and the list cannot grow
    /// without limit).
    static func remembered(seen: Set<String>, announced: [DigestItem], feed: [DigestItem]) -> [String] {
        let live = Set(feed.map { $0.key })
        var keep = seen.intersection(live)
        announced.forEach { keep.insert($0.key) }
        return Array(keep.sorted().prefix(maxStoredKeys))
    }

    struct Message: Equatable {
        let title: String
        let body: String
        /// Path inside the app to open on click.
        let route: String
        let shown: Int
        let total: Int
    }

    /// One grouped message: at most `maxLines` item titles, then "+ N more".
    static func message(for items: [DigestItem], maxLines: Int) -> Message? {
        guard !items.isEmpty else { return nil }
        let limit = max(1, maxLines)
        let shown = Array(items.prefix(limit))
        var lines = shown.map(displayTitle)
        if items.count > shown.count { lines.append("+ \(items.count - shown.count) more") }
        let title: String
        if items.count == 1 {
            title = items[0].kind.hasPrefix("activity_") ? "Activity needs attention" : "Bublex"
        } else {
            title = "\(items.count) things need attention"
        }
        return Message(title: title, body: lines.joined(separator: "\n"), route: route(for: items), shown: shown.count, total: items.count)
    }

    /// A single item opens its own page; several open Today.
    static func route(for items: [DigestItem]) -> String {
        guard items.count == 1, let item = items.first else { return "/today" }
        switch (item.entityType, item.entityId, item.accountId) {
        case ("account", let id?, _): return "/accounts/\(id)"
        case ("opportunity", let id?, _): return "/opportunities/\(id)"
        case (_, _, let account?): return "/accounts/\(account)"
        default: return "/today"
        }
    }

    /// Only a path inside the app may be opened from a notification click.
    static func safeRoute(_ route: String?) -> String {
        guard let route = route, route.hasPrefix("/"), !route.hasPrefix("//"), !route.contains("://") else { return "/today" }
        return route
    }

    // MARK: - Why nothing is shown

    /// macOS permission for Bublex notifications, as `UNAuthorizationStatus` reports it.
    enum Permission: String, Equatable {
        case notDetermined, denied, authorized, provisional, ephemeral, unknown

        /// True when macOS takes a notification from Bublex at all.
        var canPost: Bool { self == .authorized || self == .provisional || self == .ephemeral }

        var text: String {
            switch self {
            case .authorized: return "Allowed"
            case .provisional: return "Allowed, delivered quietly to Notification Center"
            case .ephemeral: return "Allowed for now"
            case .denied: return "Not allowed. Switch Bublex on under System Settings > Notifications."
            case .notDetermined: return "Not asked yet. Send a test notification and allow it when macOS asks."
            case .unknown: return "Unknown"
            }
        }
    }

    /// Why a look at the digest did not give a list.
    enum Problem: Equatable {
        case loginRequired
        case digestOff
        case unreachable(String)
        case badAnswer
        case answered(Int, String?)

        /// `remote`: the app is set to a Bublex on another machine (Settings > Server).
        func text(remote: Bool) -> String {
            switch self {
            case .loginRequired:
                return remote
                    ? "Not signed in. Sign in under Settings > Server."
                    : "Not signed in: Bublex asks for a login and did not take the helper token. Restart Bublex once, so it writes ~/.bublex/local-api.token again."
            case .digestOff:
                return "The Today digest is switched off in Bublex (Settings > Admin > Features)."
            case .unreachable(let why):
                return why.isEmpty ? "Bublex did not answer." : "Bublex did not answer: \(why)"
            case .badAnswer:
                return "Bublex answered, but not with the Today digest. The app and Bublex may not fit together; update both."
            case .answered(let code, let detail):
                if let detail = detail, !detail.isEmpty { return "Bublex answered \(code): \(detail)" }
                return "Bublex answered \(code)."
            }
        }
    }

    /// The answer to `GET /api/notifications` -> nil when it can be used, else the reason.
    static func problem(statusCode: Int, json: [String: Any]?, decoded: Bool) -> Problem? {
        let detail = json?["detail"] as? String
        switch statusCode {
        case 200: return decoded ? nil : .badAnswer
        case 401 where json?["code"] as? String == "login_required": return .loginRequired
        case 403 where (detail ?? "").localizedCaseInsensitiveContains("Today digest"): return .digestOff
        default: return .answered(statusCode, detail)
        }
    }

    /// The last look at the digest, as the preferences show it.
    enum Outcome: Equatable {
        case announced(Int)
        case nothingNew(Int)
        case quietHours
        case switchedOff
        case notAllowed(Permission)
        case notDelivered(String)
        case failed(Problem)

        var ok: Bool {
            switch self {
            case .announced, .nothingNew, .quietHours, .switchedOff: return true
            default: return false
            }
        }

        /// What this check says about the menu bar's login: false = Bublex refused the token, true = Bublex
        /// answered without refusing it, nil = nothing was asked (quiet hours, switched off) or Bublex did not
        /// answer. Only a real answer may change the menu's "Not signed in" line.
        var signedIn: Bool? {
            switch self {
            case .failed(.loginRequired): return false
            case .quietHours, .switchedOff, .failed(.unreachable): return nil
            default: return true
            }
        }

        func text(remote: Bool) -> String {
            switch self {
            case .announced(let count): return count == 1 ? "1 new item announced." : "\(count) new items announced."
            case .nothingNew(let count):
                return count == 0 ? "Nothing in the digest to announce." : "Nothing new: the \(count) item(s) in the digest were announced before."
            case .quietHours: return "Quiet hours: nothing was checked."
            case .switchedOff: return "Desktop notifications are switched off in the app."
            case .notAllowed(let permission): return "Items waiting, but macOS does not take notifications from Bublex: \(permission.text)"
            case .notDelivered(let why): return "macOS refused the notification: \(why)"
            case .failed(let problem): return problem.text(remote: remote)
            }
        }
    }

    /// Keys to remember after a run in which macOS did NOT take the notification: only what was known before
    /// and is still in the feed. The waiting items stay new, so they are announced once notifications work.
    static func rememberedWithoutDelivery(seen: Set<String>, feed: [DigestItem]) -> [String] {
        remembered(seen: seen, announced: [], feed: feed)
    }

    // MARK: - The helper token on this Mac

    /// Where Bublex on this Mac writes the token for helpers (`scripts/bublex.sh`, this app): its data folder,
    /// `~/.bublex`, or the old `~/.synaptik` when only that exists (`branding.data_dir()` in the backend).
    static func helperTokenFiles(home: URL) -> [URL] {
        [home.appendingPathComponent(".bublex/local-api.token"), home.appendingPathComponent(".synaptik/local-api.token")]
    }

    /// The token in the file's text, or nil when it is not one Bublex wrote (`bbl_` and at least 40 characters).
    static func helperToken(_ text: String?) -> String? {
        guard let token = text?.trimmingCharacters(in: .whitespacesAndNewlines), token.hasPrefix("bbl_"), token.count >= 40,
              !token.contains(where: { $0.isWhitespace }) else { return nil }
        return token
    }

    /// A line for the app log that never carries a token: anything that looks like one is cut.
    static func logSafe(_ text: String) -> String {
        let pattern = "(?i)(bearer\\s+)?\\b(bbl|bbx)_[A-Za-z0-9_\\-]+"
        return text.replacingOccurrences(of: pattern, with: "[token]", options: .regularExpression)
    }
}
