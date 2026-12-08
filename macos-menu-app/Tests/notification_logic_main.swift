import Foundation

var failures = 0
func check(_ ok: Bool, _ what: String) {
    if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failures += 1 }
}

func item(_ key: String, _ kind: String = "activity_overdue", state: String = "active", entity: String? = "activity", id: Int? = 1, account: Int? = 7) -> DigestItem {
    let json = """
    {"key":"\(key)","kind":"\(kind)","severity":"error","title":"T \(key)","subtitle":null,"entity_type":\(entity.map { "\"\($0)\"" } ?? "null"),"entity_id":\(id.map(String.init) ?? "null"),"account_id":\(account.map(String.init) ?? "null"),"state":"\(state)"}
    """
    return try! JSONDecoder().decode(DigestItem.self, from: Data(json.utf8))
}

// quiet hours
check(NotificationLogic.isQuiet(hour: 23, start: 22, end: 7), "23h is quiet (wraps midnight)")
check(NotificationLogic.isQuiet(hour: 3, start: 22, end: 7), "3h is quiet (wraps midnight)")
check(!NotificationLogic.isQuiet(hour: 7, start: 22, end: 7), "7h is not quiet (end is exclusive)")
check(!NotificationLogic.isQuiet(hour: 12, start: 22, end: 7), "noon is not quiet")
check(NotificationLogic.isQuiet(hour: 13, start: 12, end: 14), "same-day window")
check(!NotificationLogic.isQuiet(hour: 5, start: 8, end: 8), "start == end means off")

// dedupe and filters
let feed = [item("a"), item("b"), item("c", "index_failed"), item("d", state: "snoozed"), item("a")]
check(NotificationLogic.fresh(feed, seen: []).map { $0.key } == ["a", "b"], "only allowed, active, unique items")
check(NotificationLogic.fresh(feed, seen: ["a"]).map { $0.key } == ["b"], "seen keys are skipped")
check(NotificationLogic.fresh(feed, seen: ["a", "b"]).isEmpty, "nothing new, nothing announced")
check(NotificationLogic.fresh([item("x", "backup_stale", entity: nil, id: nil, account: nil)], seen: []).count == 1, "backup_stale is allowed")

// remembered keys: announced + still in feed, vanished keys are forgotten
let kept = NotificationLogic.remembered(seen: ["a", "gone"], announced: [item("b")], feed: [item("a"), item("b")])
check(kept == ["a", "b"], "forgets keys that left the feed, keeps the rest")

// grouping
let many = (1...8).map { item("k\($0)") }
let msg = NotificationLogic.message(for: many, maxLines: 5)!
check(msg.shown == 5 && msg.total == 8, "max lines respected")
check(msg.body.split(separator: "\n").count == 6 && msg.body.hasSuffix("+ 3 more"), "'+ N more' line")
check(msg.title == "8 things need attention" && msg.route == "/today", "group title and Today route")
check(NotificationLogic.message(for: [], maxLines: 5) == nil, "no items, no message")

// routes
check(NotificationLogic.route(for: [item("o", "opportunity_stale", entity: "opportunity", id: 12)]) == "/opportunities/12", "opportunity route")
check(NotificationLogic.route(for: [item("c", "account_stale", entity: "account", id: 4)]) == "/accounts/4", "account route")
check(NotificationLogic.route(for: [item("n", entity: "activity", id: 9, account: 7)]) == "/accounts/7", "activity opens its account")
check(NotificationLogic.safeRoute("https://evil.example/x") == "/today", "absolute URL refused")
check(NotificationLogic.safeRoute("//evil.example") == "/today", "protocol-relative refused")
check(NotificationLogic.safeRoute("/accounts/3") == "/accounts/3", "app path accepted")

if failures > 0 { print("\(failures) check(s) failed"); exit(1) }
print("all checks passed")
