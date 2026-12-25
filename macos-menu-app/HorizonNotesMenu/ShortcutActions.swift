import AppIntents
import Foundation

/// Bublex in Apple Shortcuts, Spotlight and Siri (#277). The actions only talk to your own Bublex
/// (`/api/shortcuts/...`). While *Shortcuts and Siri* is off there, they answer that and create nothing.
struct ShortcutProblem: Error, CustomLocalizedStringResourceConvertible {
    let text: String
    var localizedStringResource: LocalizedStringResource { "\(text)" }
}

@MainActor
private enum ShortcutClient {
    static func call(_ path: String, method: String = "GET", json: [String: Any]? = nil) async throws -> Any {
        let answer = await ConnectedTools.shared.call(path, method: method, json: json)
        guard answer.ok, let body = answer.json else { throw ShortcutProblem(text: answer.problem) }
        return body
    }

    static func create(_ path: String, _ json: [String: Any?]) async throws -> String {
        let body = try await call(path, method: "POST", json: json.compactMapValues { $0 }) as? [String: Any]
        return body?["spoken"] as? String ?? "Saved in Bublex."
    }

    static func accounts(_ query: String = "") async throws -> [AccountEntity] {
        var parts = URLComponents()
        parts.queryItems = [URLQueryItem(name: "q", value: query)]
        // "+" is a space in a query string, so an account called "A+B" needs it escaped
        let encoded = (parts.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        let rows = try await call("/api/shortcuts/accounts?\(encoded)") as? [[String: Any]] ?? []
        return rows.compactMap { row in
            guard let id = row["id"] as? Int, let name = row["name"] as? String else { return nil }
            return AccountEntity(id: id, name: name)
        }
    }
}

struct AccountEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Account"
    static var defaultQuery = AccountQuery()
    let id: Int
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct AccountQuery: EntityStringQuery {
    func entities(for identifiers: [Int]) async throws -> [AccountEntity] {
        try await ShortcutClient.accounts().filter { identifiers.contains($0.id) }
    }

    /// A spoken name that fits several accounts makes Siri and Shortcuts ask which one is meant.
    func entities(matching string: String) async throws -> [AccountEntity] { try await ShortcutClient.accounts(string) }
    func suggestedEntities() async throws -> [AccountEntity] { try await ShortcutClient.accounts() }
}

struct NewNoteIntent: AppIntent {
    static var title: LocalizedStringResource = "New Note"
    static var description = IntentDescription("Saves a note in Bublex.")

    @Parameter(title: "Text", inputOptions: String.IntentInputOptions(multiline: true), requestValueDialog: "What should the note say?")
    var text: String
    @Parameter(title: "Account", description: "Without an account the note goes to your default account.")
    var account: AccountEntity?
    @Parameter(title: "Title", description: "Without a title the first words of the text are used.")
    var noteTitle: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Save \(\.$text) as a note for \(\.$account)") { \.$noteTitle }
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let spoken = try await ShortcutClient.create("/api/shortcuts/note", ["text": text, "title": noteTitle, "account_id": account?.id])
        return .result(value: spoken, dialog: "\(spoken)")
    }
}

struct NewActivityIntent: AppIntent {
    static var title: LocalizedStringResource = "New Activity"
    static var description = IntentDescription("Saves an open activity in Bublex.")

    @Parameter(title: "Activity", requestValueDialog: "What needs to be done?")
    var activity: String
    @Parameter(title: "Account", description: "Without an account the activity goes to your default account.")
    var account: AccountEntity?
    @Parameter(title: "Due", kind: .date)
    var due: Date?

    static var parameterSummary: some ParameterSummary {
        Summary("Add the activity \(\.$activity) for \(\.$account)") { \.$due }
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let day = due.map { date -> String in
            let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
            return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
        }
        let spoken = try await ShortcutClient.create("/api/shortcuts/activity", ["title": activity, "due_date": day, "account_id": account?.id])
        return .result(value: spoken, dialog: "\(spoken)")
    }
}

struct DueTodayIntent: AppIntent {
    static var title: LocalizedStringResource = "What Is Due Today"
    static var description = IntentDescription("Reads the activities that are due today. Personal accounts are left out.")

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let body = try await ShortcutClient.call("/api/shortcuts/today") as? [String: Any]
        let spoken = body?["spoken"] as? String ?? "Nothing is due today."
        return .result(value: spoken, dialog: "\(spoken)")
    }
}

struct BublexShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: NewNoteIntent(), phrases: ["New note in \(.applicationName)", "New \(.applicationName) note"],
                    shortTitle: "New Note", systemImageName: "square.and.pencil")
        AppShortcut(intent: NewActivityIntent(), phrases: ["New activity in \(.applicationName)", "New \(.applicationName) activity"],
                    shortTitle: "New Activity", systemImageName: "checklist")
        AppShortcut(intent: DueTodayIntent(), phrases: ["What is due today in \(.applicationName)", "What is due in \(.applicationName)"],
                    shortTitle: "Due Today", systemImageName: "calendar")
    }
}
