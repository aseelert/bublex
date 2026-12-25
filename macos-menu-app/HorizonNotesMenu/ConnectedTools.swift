import AppKit
import Contacts
import EventKit
import Foundation

/// The parts of Settings > Connected tools that need this Mac. Each one works only while its switch in Bublex is on;
/// the switches are read from Bublex when the menu opens. Data goes to your own Bublex only.
@MainActor
final class ConnectedTools {
    static let shared = ConnectedTools()

    /// Switches that are on (`GET /api/admin/features`). Empty until Bublex answered, so nothing is offered before.
    private(set) var flags: Set<String> = []
    private var lastFlagCheck = Date.distantPast
    private var flagsSignature = ""
    private var importing = false

    var onFlags: (() -> Void)?
    var onOpenRoute: ((String) -> Void)?

    func isOn(_ flag: String) -> Bool { flags.contains(flag) }

    /// At most every 10 seconds, and again at once after another server was chosen.
    func refreshFlags() async {
        let signature = ServerSettings.signature
        if signature != flagsSignature { flags = []; flagsSignature = signature; lastFlagCheck = .distantPast; onFlags?() }
        guard Date().timeIntervalSince(lastFlagCheck) >= 10 else { return }
        lastFlagCheck = Date()
        guard let list = await call("/api/admin/features", timeout: 6).json as? [[String: Any]], signature == ServerSettings.signature else { return }
        flags = Set(list.compactMap { ($0["enabled"] as? Bool) == true ? $0["key"] as? String : nil })
        onFlags?()
    }

    // MARK: - Contacts

    /// Menu action: ask, read the Contacts app, hand the contacts to Bublex and open the preview there.
    func importContacts() async {
        guard !importing else { return }
        importing = true
        defer { importing = false }
        guard ask("Send your contacts to Bublex?",
                  "Name, company, job title, e-mail addresses, phone numbers and addresses go to your own Bublex, where you choose which ones become customer contacts. Notes and pictures are not read. Bublex forgets the list after 30 minutes.",
                  button: "Continue") else { return }
        let store = CNContactStore()
        guard (try? await store.requestAccess(for: .contacts)) == true else {
            tell("Contacts access is off", "Allow Bublex under System Settings > Privacy & Security > Contacts.")
            return
        }
        do {
            let (text, count) = try await Task.detached { try VCard.all(from: store) }.value
            guard count > 0 else { tell("No contacts", "The Contacts app on this Mac has no contacts."); return }
            let answer = await upload("/api/contacts-import/inbox", text: text, filename: "contacts.vcf")
            guard answer.code == 201 else { tell("The contacts were not sent", answer.problem); return }
            onOpenRoute?("/settings?section=connections")
        } catch {
            tell("The contacts could not be read", error.localizedDescription)
        }
    }

    // MARK: - Reminders

    private let reminderStore = EKEventStore()
    private var syncing = false
    private var reminderProblem = ""

    /// Every five minutes and from the menu: Bublex decides what to do (`/api/task-sync/reminders/plan`), this Mac does
    /// it and reports each result. No reminder is ever deleted.
    func syncReminders(byHand: Bool = false) async {
        guard !syncing else { return }
        syncing = true
        defer { syncing = false }
        await refreshFlags()
        guard isOn("task_sync") else { return }
        let state = await call("/api/task-sync")
        guard let settings = state.json as? [String: Any], state.ok else { report(state.problem, byHand); return }
        guard settings["provider"] as? String == "reminders", settings["started"] as? Bool == true,
              let name = (settings["target"] as? [String: Any])?["name"] as? String else {
            if byHand { tell("The Reminders sync is not started", "Choose Apple Reminders in Bublex under Settings > Connected tools > Tasks, look at the preview and start the sync there.") }
            return
        }
        guard (try? await reminderStore.requestFullAccessToReminders()) == true else {
            report("Allow Bublex under System Settings > Privacy & Security > Reminders.", byHand)
            return
        }
        do {
            let list = try reminderList(name)
            let found = await reminders(in: list)
            let tasks = found.map { ["id": $0.key, "done": $0.value.isCompleted, "text": String(($0.value.notes ?? "").prefix(20_000))] as [String: Any] }
            let answer = await call("/api/task-sync/reminders/plan", method: "POST", json: ["tasks": tasks], timeout: 120)
            guard answer.ok, let plan = answer.json as? [String: Any] else { report(answer.problem, byHand); return }
            var results: [[String: Any]] = []
            var failed = 0
            for operation in plan["operations"] as? [[String: Any]] ?? [] {
                do {
                    if let id = try carryOut(operation, in: list, known: found) { results.append(["operation": operation, "task": id]) }
                } catch {
                    failed += 1
                    AppLog.write("Reminders: one reminder could not be saved: \(error.localizedDescription)")
                }
            }
            if !results.isEmpty {
                let done = await call("/api/task-sync/reminders/done", method: "POST", json: ["results": results])
                guard done.ok else { report(done.problem, byHand); return }  // found again by its marker next time
            }
            reminderProblem = ""
            if byHand { tell("Reminders are up to date", failed == 0 ? "\(results.count) changed in the list \(name)." : "\(results.count) changed, \(failed) could not be saved. See the app log.") }
        } catch {
            report(error.localizedDescription, byHand)
        }
    }

    /// In the background a problem is written to the app log once, not every five minutes.
    private func report(_ problem: String, _ byHand: Bool) {
        if byHand { tell("Reminders were not synced", problem) }
        if problem != reminderProblem { AppLog.write("Reminders: \(problem)") }
        reminderProblem = problem
    }

    private func reminderList(_ name: String) throws -> EKCalendar {
        if let list = reminderStore.calendars(for: .reminder).first(where: { $0.title == name && $0.allowsContentModifications }) { return list }
        let list = EKCalendar(for: .reminder, eventStore: reminderStore)
        list.title = name
        guard let source = reminderStore.defaultCalendarForNewReminders()?.source ?? reminderStore.sources.first(where: { $0.sourceType == .local }) else {
            throw ShortcutProblem(text: "Open the Reminders app once, then try again.")
        }
        list.source = source
        try reminderStore.saveCalendar(list, commit: true)
        return list
    }

    private func reminders(in list: EKCalendar) async -> [String: EKReminder] {
        let all: [EKReminder] = await withCheckedContinuation { next in
            reminderStore.fetchReminders(matching: reminderStore.predicateForReminders(in: [list])) { next.resume(returning: $0 ?? []) }
        }
        return Dictionary(all.map { ($0.calendarItemIdentifier, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// Returns the reminder's id, or nil when it is gone meanwhile.
    private func carryOut(_ operation: [String: Any], in list: EKCalendar, known: [String: EKReminder]) throws -> String? {
        let kind = operation["kind"] as? String ?? ""
        let reminder: EKReminder
        if kind == "create" {
            reminder = EKReminder(eventStore: reminderStore)
            reminder.calendar = list
            reminder.notes = operation["notes"] as? String
        } else {
            guard let found = known[operation["task"] as? String ?? ""] else { return nil }
            reminder = found
        }
        switch kind {
        case "create", "update":
            reminder.title = operation["title"] as? String ?? ""
            let day = (operation["due"] as? String ?? "").split(separator: "-").compactMap { Int($0) }
            reminder.dueDateComponents = day.count == 3 ? DateComponents(calendar: Calendar(identifier: .gregorian), year: day[0], month: day[1], day: day[2]) : nil
        case "close": reminder.isCompleted = true
        case "reopen": reminder.isCompleted = false
        default: return nil
        }
        try reminderStore.save(reminder, commit: true)
        return reminder.calendarItemIdentifier
    }

    // MARK: - Talking to Bublex

    struct Answer {
        let code: Int
        let json: Any?
        let problem: String
        var ok: Bool { (200..<300).contains(code) }
    }

    func call(_ path: String, method: String = "GET", json: Any? = nil, timeout: TimeInterval = 30) async -> Answer {
        guard var request = BublexServer.request(path, timeout: timeout) else { return Answer(code: 0, json: nil, problem: "No server address yet. Set it under Settings > Server.") }
        request.httpMethod = method
        if let json {
            request.httpBody = try? JSONSerialization.data(withJSONObject: json)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return await send(request)
    }

    private func upload(_ path: String, text: String, filename: String) async -> Answer {
        guard var request = BublexServer.request(path, timeout: 120) else { return Answer(code: 0, json: nil, problem: "No server address yet. Set it under Settings > Server.") }
        let boundary = "bublex-\(UUID().uuidString)"
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\nContent-Type: text/vcard\r\n\r\n\(text)\r\n--\(boundary)--\r\n".utf8)
        return await send(request)
    }

    private func send(_ request: URLRequest) async -> Answer {
        let path = request.url?.path ?? ""
        do {
            let (data, response) = try await BublexServer.session.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let json = try? JSONSerialization.jsonObject(with: data)
            if (200..<300).contains(code) { return Answer(code: code, json: json, problem: "") }
            let object = json as? [String: Any]
            let problem = code == 401 ? BublexServer.signInHint : (object?["detail"] as? String ?? "Bublex answered \(code).")
            AppLog.write("Connected tools: \(path) answered \(code).")
            return Answer(code: code, json: json, problem: problem)
        } catch {
            AppLog.write("Connected tools: \(path) failed: \(error.localizedDescription)")
            return Answer(code: 0, json: nil, problem: "Bublex is not reachable.")
        }
    }

    private func ask(_ title: String, _ text: String, button: String) -> Bool {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.addButton(withTitle: button)
        alert.addButton(withTitle: "Cancel")
        return alert.runModal() == .alertFirstButtonReturn
    }

    private func tell(_ title: String, _ text: String) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.runModal()
    }
}

/// Contacts as vCard text with the fields Bublex uses and nothing else (no notes, no pictures, no birthdays).
enum VCard {
    static func all(from store: CNContactStore) throws -> (String, Int) {
        let keys = [CNContactFormatter.descriptorForRequiredKeys(for: .fullName), CNContactOrganizationNameKey, CNContactJobTitleKey,
                    CNContactEmailAddressesKey, CNContactPhoneNumbersKey, CNContactPostalAddressesKey, CNContactTypeKey] as! [CNKeyDescriptor]
        var cards: [String] = []
        try store.enumerateContacts(with: CNContactFetchRequest(keysToFetch: keys)) { contact, _ in
            if let card = text(for: contact) { cards.append(card) }
        }
        return (cards.joined(), cards.count)
    }

    static func text(for contact: CNContact) -> String? {
        guard contact.contactType == .person, let name = CNContactFormatter.string(from: contact, style: .fullName), !name.isEmpty else { return nil }
        var lines = ["BEGIN:VCARD", "VERSION:3.0", "FN:\(escape(name))"]
        if !contact.organizationName.isEmpty { lines.append("ORG:\(escape(contact.organizationName))") }
        if !contact.jobTitle.isEmpty { lines.append("TITLE:\(escape(contact.jobTitle))") }
        for mail in contact.emailAddresses { lines.append("EMAIL\(type(mail.label)):\(escape(mail.value as String))") }
        for phone in contact.phoneNumbers { lines.append("TEL\(type(phone.label)):\(escape(phone.value.stringValue))") }
        for place in contact.postalAddresses {
            let a = place.value
            lines.append("ADR\(type(place.label)):;;" + [a.street, a.city, a.state, a.postalCode, a.country].map(escape).joined(separator: ";"))
        }
        return (lines + ["END:VCARD"]).joined(separator: "\r\n") + "\r\n"
    }

    private static func type(_ label: String?) -> String {
        switch label {
        case CNLabelWork: return ";TYPE=WORK"
        case CNLabelHome: return ";TYPE=HOME"
        case CNLabelPhoneNumberWorkFax, CNLabelPhoneNumberHomeFax, CNLabelPhoneNumberOtherFax: return ";TYPE=FAX"
        default: return ""
        }
    }

    private static func escape(_ value: String) -> String {
        value.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: ";", with: "\\;").replacingOccurrences(of: ",", with: "\\,")
            .components(separatedBy: .newlines).filter { !$0.isEmpty }.joined(separator: "\\n")
    }
}
