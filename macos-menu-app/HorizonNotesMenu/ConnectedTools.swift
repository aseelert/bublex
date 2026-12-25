import AppKit
import Contacts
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
