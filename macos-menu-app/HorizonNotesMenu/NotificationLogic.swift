import Foundation

/// Pure rules for the desktop notifications (no UI, no network), so they can be checked on their own:
/// `Tests/notification_logic_check.sh` compiles this file together with a small test program.
///
/// The app reads the same digest as the Today page (`GET /api/notifications`, active items only; the
/// server already hides dismissed and snoozed ones) and turns the items it has not announced yet into
/// ONE grouped notification. Only titles are used, which the server already masks for sensitive notes
/// and personal accounts.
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

    enum CodingKeys: String, CodingKey {
        case key, kind, severity, title, subtitle, state
        case entityType = "entity_type"
        case entityId = "entity_id"
        case accountId = "account_id"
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
        var lines = shown.map { $0.title }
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
}
