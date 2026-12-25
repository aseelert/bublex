import Foundation

/// Pure rules for the window (no UI, no network): which page it opens and where the project is.
/// Checked by `Tests/window_logic_check.sh`.
enum WindowLogic {
    static func sameServer(_ a: URL, _ b: URL) -> Bool {
        a.scheme?.lowercased() == b.scheme?.lowercased() && a.host?.lowercased() == b.host?.lowercased() && a.port == b.port
    }

    /// The part of an address after the server: path, query and fragment. It stays valid when the server restarts.
    static func route(of url: URL) -> String {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return "/" }
        parts.scheme = nil
        parts.host = nil
        parts.port = nil
        let text = parts.string ?? "/"
        return text.hasPrefix("/") ? text : "/" + text
    }

    /// What to open once Bublex answers: the page that was asked for (a notification), else the page that was open
    /// on the same server, else the start page. Never an address of another server.
    static func target(base: URL, asked: String?, open: URL?) -> URL {
        let route = asked ?? open.flatMap { sameServer($0, base) ? self.route(of: $0) : nil }
        guard let route = route, let url = URL(string: route, relativeTo: base)?.absoluteURL, sameServer(url, base) else { return base }
        return url
    }

    /// The folder set in Settings, else the first usual place that has the script.
    static func projectFolder(custom: String?, home: String, hasScript: (String) -> Bool) -> String {
        if let custom = custom?.trimmingCharacters(in: .whitespaces), !custom.isEmpty {
            return (custom as NSString).expandingTildeInPath
        }
        let candidates = ["GitHub/bublex", "GitHub/bulblex", "Documents/bublex", "Projects/bublex"].map { "\(home)/\($0)" }
            + ["GitHub", "Documents", "Projects"].map { "\(home)/\($0)/ibmas-horizon-notes-assistant" }
        return candidates.first(where: hasScript) ?? candidates[0]
    }
}
