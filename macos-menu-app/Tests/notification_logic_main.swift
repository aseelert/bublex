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

// personal accounts: the title is masked as on the Today page (#105)
let personal = try! JSONDecoder().decode(DigestItem.self, from: Data("""
{"key":"activity:9:overdue:2026-12-01","kind":"activity_overdue","severity":"error","title":"Dentist","subtitle":"Me","entity_type":"activity","entity_id":9,"account_id":2,"state":"active","is_personal":true}
""".utf8))
check(NotificationLogic.displayTitle(personal) == "Private activity", "personal activity title is masked")
check(NotificationLogic.message(for: [personal], maxLines: 5)!.body == "Private activity", "masked title in the message body")
check(NotificationLogic.displayTitle(item("p")) == "T p", "other titles are shown")

// the real digest answer decodes (fields as GET /api/notifications sends them, extra fields ignored)
let real = """
{"enabled":true,"generated_at":"2026-12-18T07:00:00","thresholds":{},"counts":{},"total":1,"truncated":false,
 "notifications":[{"key":"activity:75:due_today:2026-12-18","kind":"activity_due_today","severity":"warning","title":"Send the offer",
 "subtitle":"Acme Retail · due today","entity_type":"activity","entity_id":75,"account_id":4,"account_name":"Acme Retail",
 "timestamp":"2026-12-18T00:00:00","date":"2026-12-18","days":0,"can_complete":true,"is_personal":false,"state":"active",
 "snoozed_until":null,"dismissed_at":null}]}
"""
let decodedReal = try? JSONDecoder().decode(DigestResponse.self, from: Data(real.utf8))
check(decodedReal?.notifications.count == 1 && decodedReal?.notifications.first?.isPersonal == false, "real digest answer decodes")

// why a check gave nothing (#105, #104)
check(NotificationLogic.problem(statusCode: 200, json: [:], decoded: true) == nil, "200 with a digest is fine")
check(NotificationLogic.problem(statusCode: 200, json: [:], decoded: false) == .badAnswer, "200 without a digest is a bad answer")
check(NotificationLogic.problem(statusCode: 401, json: ["detail": "Login required.", "code": "login_required"], decoded: false) == .loginRequired, "401 login_required")
check(NotificationLogic.problem(statusCode: 403, json: ["detail": "The Today digest is switched off (Settings → Admin → Features)."], decoded: false) == .digestOff, "403 digest off")
check(NotificationLogic.problem(statusCode: 500, json: nil, decoded: false) == .answered(500, nil), "other status")
check(NotificationLogic.Problem.loginRequired.text(remote: false).contains("local-api.token"), "local login hint names the token file")
check(NotificationLogic.Problem.loginRequired.text(remote: true).contains("Settings > Server"), "remote login hint names Settings > Server")
check(!NotificationLogic.Outcome.failed(.loginRequired).ok && NotificationLogic.Outcome.nothingNew(3).ok, "outcome ok flags")
// only a real answer changes the menu's "Not signed in" line (#104)
check(NotificationLogic.Outcome.failed(.loginRequired).signedIn == false, "a refused token: not signed in")
check(NotificationLogic.Outcome.announced(1).signedIn == true && NotificationLogic.Outcome.nothingNew(0).signedIn == true, "an answer: signed in")
check(NotificationLogic.Outcome.failed(.digestOff).signedIn == true, "digest off answered without refusing the token")
check(NotificationLogic.Outcome.quietHours.signedIn == nil && NotificationLogic.Outcome.switchedOff.signedIn == nil, "no request: nothing known")
check(NotificationLogic.Outcome.failed(.unreachable("down")).signedIn == nil, "Bublex down: nothing known")
check(NotificationLogic.Outcome.notAllowed(.denied).text(remote: false).contains("System Settings > Notifications"), "denied permission says where to switch it on")
check(NotificationLogic.Permission.authorized.canPost && NotificationLogic.Permission.provisional.canPost, "authorized and provisional may post")
check(!NotificationLogic.Permission.denied.canPost && !NotificationLogic.Permission.notDetermined.canPost, "denied and not asked may not post")

// items stay new when macOS did not take the notification (#105)
let waiting = NotificationLogic.rememberedWithoutDelivery(seen: ["a", "gone"], feed: [item("a"), item("b")])
check(waiting == ["a"], "undelivered items are not remembered as announced")
check(NotificationLogic.fresh([item("a"), item("b")], seen: Set(waiting)).map { $0.key } == ["b"], "and are announced on the next check")

// helper token on this Mac (#104): read, validated, never logged
let home = URL(fileURLWithPath: "/Users/alex")
check(NotificationLogic.helperTokenFiles(home: home).map { $0.path } == ["/Users/alex/.bublex/local-api.token", "/Users/alex/.synaptik/local-api.token"], "token file places")
let good = "bbl_" + String(repeating: "x", count: 43)
check(NotificationLogic.helperToken(good + "\n") == good, "token read, newline trimmed")
check(NotificationLogic.helperToken("bbl_short") == nil, "too short is refused")
check(NotificationLogic.helperToken("bbx_" + String(repeating: "x", count: 43)) == nil, "a script token in the file is not taken")
check(NotificationLogic.helperToken(nil) == nil && NotificationLogic.helperToken("bbl_" + String(repeating: "x", count: 20) + " " + String(repeating: "y", count: 20)) == nil, "missing or broken file")
let line = NotificationLogic.logSafe("Authorization: Bearer \(good) and bbx_ABCdef-123_x")
check(!line.contains(good) && !line.contains("bbx_ABC") && line.contains("[token]"), "tokens never reach the log")
check(NotificationLogic.logSafe("Capture: /api/x answered 401") == "Capture: /api/x answered 401", "plain lines unchanged")

if failures > 0 { print("\(failures) check(s) failed"); exit(1) }
print("all checks passed")
