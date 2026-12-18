import AppKit
import Carbon.HIToolbox
import EventKit
import Foundation
import UserNotifications

/// Send-to-Bublex and calendar capture for the menu bar app.
///
/// Privacy: calendar events are read on this Mac with EventKit and only sent to your own Bublex
/// (`POST /api/calendar/import`): the backend on this Mac, or the server set in Settings > Server.
/// Nothing is stored by the app; the only result is the note.
@MainActor
final class CaptureService {
    static let shared = CaptureService()

    private let store = EKEventStore()
    private var hotKeyRef: EventHotKeyRef?
    private var hotKeyHandler: EventHandlerRef?

    /// Opens a page of Bublex in the app's window (set by the app). Used for a Bublex on another machine,
    /// where the browser is not signed in.
    var onOpenRoute: ((String) -> Void)?
    /// Bublex refused a capture for want of a login (the menu shows "Not signed in" then).
    var onLoginRequired: (() -> Void)?

    private var frontendPort: String {
        ProcessManager.validPort(UserDefaults.standard.string(forKey: "frontendPort")) ?? "5173"
    }

    // MARK: - Calendar (EventKit)

    struct Upcoming { let event: EKEvent; let label: String }

    /// Asks for calendar read access once; returns whether it was granted.
    func requestCalendarAccess() async -> Bool {
        let status = EKEventStore.authorizationStatus(for: .event)
        if #available(macOS 14.0, *) {
            if status == .fullAccess { return true }
            if status == .denied || status == .restricted || status == .writeOnly { return false }
            return (try? await store.requestFullAccessToEvents()) ?? false
        } else {
            if status == .authorized { return true }
            if status == .denied || status == .restricted { return false }
            return (try? await store.requestAccess(to: .event)) ?? false
        }
    }

    /// Events from now until the end of tomorrow, not all-day, soonest first.
    func upcomingEvents() -> [EKEvent] {
        let cal = Calendar.current
        let now = Date()
        guard let end = cal.date(byAdding: .day, value: 2, to: cal.startOfDay(for: now)) else { return [] }
        let predicate = store.predicateForEvents(withStart: now.addingTimeInterval(-15 * 60), end: end, calendars: nil)
        return store.events(matching: predicate)
            .filter { !$0.isAllDay && $0.endDate > now && $0.status != .canceled }
            .sorted { $0.startDate < $1.startDate }
    }

    func label(for event: EKEvent) -> String {
        let f = DateFormatter()
        f.locale = Locale.current
        let cal = Calendar.current
        f.dateFormat = cal.isDateInToday(event.startDate) ? "'Today' HH:mm" : "'Tomorrow' HH:mm"
        return "\(f.string(from: event.startDate))  \(event.title ?? "(no title)")"
    }

    /// Builds a small .ics text with one event: title, start/end (UTC), place, organizer and attendees.
    func icsText(for event: EKEvent) -> String {
        func esc(_ s: String) -> String {
            s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: ";", with: "\\;")
                .replacingOccurrences(of: ",", with: "\\,").replacingOccurrences(of: "\r\n", with: "\\n")
                .replacingOccurrences(of: "\n", with: "\\n")
        }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        let uid = event.calendarItemExternalIdentifier ?? UUID().uuidString
        var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Bublex//Mac app//EN", "BEGIN:VEVENT",
                     "UID:\(esc(uid))@eventkit.bublex",
                     "DTSTAMP:\(f.string(from: Date()))",
                     "DTSTART:\(f.string(from: event.startDate))", "DTEND:\(f.string(from: event.endDate))",
                     "SUMMARY:\(esc(event.title ?? "Meeting"))"]
        if let place = event.location, !place.isEmpty { lines.append("LOCATION:\(esc(place))") }
        if let notes = event.notes, !notes.isEmpty { lines.append("DESCRIPTION:\(esc(String(notes.prefix(4000))))") }
        func mail(_ p: EKParticipant) -> String? {
            let s = p.url.absoluteString
            return s.lowercased().hasPrefix("mailto:") ? String(s.dropFirst(7)) : nil
        }
        if let org = event.organizer, let address = mail(org) {
            lines.append("ORGANIZER;CN=\(esc(org.name ?? address)):mailto:\(address)")
        }
        for a in event.attendees ?? [] {
            if let address = mail(a) { lines.append("ATTENDEE;CN=\(esc(a.name ?? address)):mailto:\(address)") }
        }
        lines += ["END:VEVENT", "END:VCALENDAR"]
        return lines.joined(separator: "\r\n") + "\r\n"
    }

    /// Menu action: create a meeting note from the next event that has not ended.
    func createNoteFromNextEvent() async {
        guard await requestCalendarAccess() else {
            notify("Calendar access is off", "Allow Bublex under System Settings > Privacy & Security > Calendars.")
            return
        }
        guard let event = upcomingEvents().first else {
            notify("No upcoming event", "Nothing left in your calendar for today or tomorrow.")
            return
        }
        await createNote(from: event)
    }

    func createNote(from event: EKEvent) async {
        let result = await post(path: "/api/calendar/import", text: icsText(for: event), filename: "event.ics")
        report(result, fallbackTitle: event.title ?? "Meeting")
    }

    // MARK: - Clipboard

    /// Menu action and global hotkey: send the clipboard text (mail or calendar invitation) as a note.
    func captureClipboard() async {
        guard let text = NSPasteboard.general.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
            notify("Clipboard is empty", "Copy a mail (or its text) first.")
            return
        }
        let isICS = text.range(of: "BEGIN:VCALENDAR", options: .caseInsensitive) != nil
        let result = await post(path: isICS ? "/api/calendar/import" : "/api/email-capture/import", text: text, filename: "clipboard.txt")
        report(result, fallbackTitle: "Clipboard")
    }

    // MARK: - Backend call (this Mac, or the server from Settings > Server)

    private struct Outcome { let ok: Bool; let message: String; let noteId: Int?; let duplicate: Bool }

    private func post(path: String, text: String, filename: String) async -> Outcome {
        guard var request = BublexServer.request(path, timeout: 60) else {
            return Outcome(ok: false, message: ServerSettings.isRemote ? "No server address yet. Set it under Settings > Server." : "Bad address", noteId: nil, duplicate: false)
        }
        let boundary = "bublex-\(UUID().uuidString)"
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".data(using: .utf8)!)
        }
        field("raw_text", text)
        // Account: the app's own setting when set, otherwise the backend default (E-mail capture settings).
        if let account = UserDefaults.standard.string(forKey: "captureAccountId"), Int(account) != nil { field("account_id", account) }
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        do {
            let (data, response) = try await BublexServer.session.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            if (200..<300).contains(code), let note = json?["note"] as? [String: Any] {
                return Outcome(ok: true, message: (note["title"] as? String) ?? "", noteId: note["note_id"] as? Int, duplicate: (json?["duplicate"] as? Bool) ?? false)
            }
            if code == 401, json?["code"] as? String == "login_required" {
                onLoginRequired?()
                AppLog.write("Capture: refused, Bublex asks for a login (\(path)).")
                return Outcome(ok: false, message: BublexServer.signInHint, noteId: nil, duplicate: false)
            }
            let message = (json?["detail"] as? String) ?? "Bublex answered \(code)"
            AppLog.write("Capture: \(path) answered \(code): \(message)")
            return Outcome(ok: false, message: message, noteId: nil, duplicate: false)
        } catch {
            AppLog.write("Capture: \(path) failed: \(error.localizedDescription)")
            let hint = ServerSettings.isRemote ? "Bublex is not reachable. Check the server and Settings > Server." : "Bublex is not reachable. Start it from the menu first."
            return Outcome(ok: false, message: hint, noteId: nil, duplicate: false)
        }
    }

    private func report(_ outcome: Outcome, fallbackTitle: String) {
        if outcome.ok {
            notify(outcome.duplicate ? "Already in Bublex" : "Note created", outcome.message.isEmpty ? fallbackTitle : outcome.message)
            guard let id = outcome.noteId else { return }
            if ServerSettings.isRemote {
                onOpenRoute?("/notes/\(id)")   // the window is signed in; the browser may not be
            } else if let url = URL(string: "http://localhost:\(frontendPort)/notes/\(id)") {
                NSWorkspace.shared.open(url)
            }
        } else {
            notify("Could not create the note", outcome.message)
        }
    }

    // MARK: - Global hotkey (Control + Option + Command + B)

    func registerHotKey() {
        guard hotKeyRef == nil else { return }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in
            Task { @MainActor in await CaptureService.shared.captureClipboard() }
            return noErr
        }, 1, &spec, nil, &hotKeyHandler)
        let id = EventHotKeyID(signature: OSType(0x424C5831), id: 1)  // 'BLX1'
        RegisterEventHotKey(UInt32(kVK_ANSI_B), UInt32(controlKey | optionKey | cmdKey), id, GetApplicationEventTarget(), 0, &hotKeyRef)
    }

    func unregisterHotKey() {
        if let ref = hotKeyRef { UnregisterEventHotKey(ref); hotKeyRef = nil }
    }

    private func notify(_ title: String, _ body: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }
}
