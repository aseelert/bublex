import Foundation

/// Rules for "Bublex runs on another machine": the server address, what may travel unencrypted, and the
/// texts the menu and the window show. Pure logic without AppKit or the network, so
/// `Tests/remote_logic_check.sh` can run it without the app.
enum RemoteLogic {

    // MARK: - Address

    enum AddressProblem: Error, Equatable {
        case empty
        case invalid
        case credentials
        case notEncrypted(String)

        var text: String {
            switch self {
            case .empty:
                return "Enter the address of your Bublex, for example https://nas.lan:8000."
            case .invalid:
                return "This is not an address Bublex can open. Example: https://nas.lan:8000"
            case .credentials:
                return "Leave user name and password out of the address. You sign in below."
            case .notEncrypted(let host):
                return "http:// to \(host) is not encrypted, so the password could be read on the network. Switch HTTPS on at the server and use https://."
            }
        }
    }

    /// localhost, 127.x.x.x and ::1: the only places plain HTTP is accepted for.
    static func isLoopback(_ host: String) -> Bool {
        let name = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if name == "localhost" || name == "::1" { return true }
        let parts = name.split(separator: ".", omittingEmptySubsequences: false)
        return parts.count == 4 && parts[0] == "127" && parts.allSatisfy { UInt8($0) != nil }
    }

    /// What the user typed -> the server's base address (`scheme://host[:port]/`).
    /// No scheme means https. A path, query or fragment is dropped: Bublex is served at the root.
    static func parseAddress(_ text: String) -> Result<URL, AddressProblem> {
        var raw = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return .failure(.empty) }
        if raw.range(of: "://") == nil { raw = "https://" + raw }
        guard var parts = URLComponents(string: raw), let scheme = parts.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = parts.host?.lowercased(), !host.isEmpty, !host.contains(" ") else { return .failure(.invalid) }
        if parts.user != nil || parts.password != nil { return .failure(.credentials) }
        if let port = parts.port, !(1...65535).contains(port) { return .failure(.invalid) }
        if scheme == "http" && !isLoopback(host) { return .failure(.notEncrypted(host)) }
        parts.scheme = scheme
        parts.host = host
        if (scheme == "https" && parts.port == 443) || (scheme == "http" && parts.port == 80) { parts.port = nil }
        parts.path = "/"
        parts.query = nil
        parts.fragment = nil
        guard let url = parts.url else { return .failure(.invalid) }
        return .success(url)
    }

    /// `https://nas.lan:8000`, without the trailing slash: the name a token and a trusted certificate are kept under.
    static func origin(_ base: URL) -> String {
        var text = base.absoluteString
        while text.hasSuffix("/") { text.removeLast() }
        return text
    }

    /// `nas.lan:8000` for menu texts.
    static func hostLabel(_ base: URL) -> String {
        let host = base.host ?? base.absoluteString
        return base.port.map { "\(host):\($0)" } ?? host
    }

    /// An address on the server. Only a path is accepted, so nothing can point the app at another machine.
    static func url(_ base: URL, _ path: String) -> URL? {
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("://") else { return nil }
        return URL(string: path, relativeTo: base)?.absoluteURL
    }

    static func effectivePort(_ url: URL) -> Int {
        url.port ?? (url.scheme?.lowercased() == "http" ? 80 : 443)
    }

    /// Does a connection to `host:port` go to the server at `base`? (A trusted certificate counts only there.)
    static func isServer(host: String, port: Int, base: URL) -> Bool {
        let wanted = (base.host ?? "").lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        let given = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        return !wanted.isEmpty && wanted == given && port == effectivePort(base)
    }

    // MARK: - Certificates

    /// A Bublex on this Mac itself (localhost): its self-signed certificate is accepted without asking. The
    /// connection never leaves the Mac, and plain http:// is accepted there as well, so comparing a
    /// fingerprint would protect nothing. Every other machine needs the fingerprint check.
    static func trustsOwnMachine(_ base: URL) -> Bool { isLoopback(base.host ?? "") }

    /// `AB:CD:…`, the way the server's log and a browser show a SHA-256 fingerprint.
    static func formatFingerprint(_ bytes: [UInt8]) -> String {
        bytes.map { String(format: "%02X", $0) }.joined(separator: ":")
    }

    /// Two fingerprints are the same whatever the case, colons or spaces.
    static func sameFingerprint(_ a: String, _ b: String) -> Bool {
        func clean(_ text: String) -> String { text.uppercased().filter { $0.isHexDigit } }
        let left = clean(a)
        return !left.isEmpty && left == clean(b)
    }

    // MARK: - State

    enum Login: Equatable {
        case notNeeded     // this Bublex asks nobody for a password
        case signedIn      // the token in the Keychain is accepted
        case signedOut     // no token, or the server no longer accepts it
    }

    enum State: Equatable {
        case noAddress
        case unknown
        case unreachable(String)
        case certificateNotTrusted
        case notBublex(Int)
        case setupNeeded
        case connected(Login)

        var answers: Bool {
            switch self {
            case .setupNeeded, .connected: return true
            default: return false
            }
        }
    }

    /// What `GET /api/auth/status` said -> the state. `hadToken`: a token was sent with the request.
    static func state(statusCode: Int, json: [String: Any]?) -> State {
        guard statusCode == 200, let json = json, let required = json["login_required"] as? Bool else { return .notBublex(statusCode) }
        if json["setup_needed"] as? Bool ?? false { return .setupNeeded }
        if !required { return .connected(.notNeeded) }
        return .connected((json["authenticated"] as? Bool ?? false) ? .signedIn : .signedOut)
    }

    /// The first line of the menu.
    static func headline(_ state: State, host: String) -> String {
        switch state {
        case .noAddress: return "No server address yet"
        case .unknown: return "Checking \(host)…"
        case .unreachable: return "\(host) does not answer"
        case .certificateNotTrusted: return "\(host): certificate not trusted yet"
        case .notBublex: return "\(host) answers, but not as Bublex"
        case .setupNeeded: return "\(host) needs its first password"
        case .connected(.signedOut): return "Connected to \(host), not signed in"
        case .connected: return "Connected to \(host)"
        }
    }

    /// Whether a failed request ended because the certificate was refused (the app cancels the request then),
    /// and not because the server does not answer. The codes are those of NSURLErrorDomain.
    static func certificateWasRefused(errorCode: Int) -> Bool {
        [-999, -1200, -1202, -1203].contains(errorCode)   // cancelled, secure connection failed, untrusted, unknown root
    }

    /// What the window shows when it cannot open the server.
    static func explain(_ state: State, base: URL) -> String {
        let address = origin(base)
        switch state {
        case .noAddress:
            return "No server address yet. Open Settings > Server and enter the address of your Bublex."
        case .unreachable(let why):
            let why = why.hasSuffix(".") ? String(why.dropLast()) : why
            return "Bublex at \(address) does not answer (\(why)). Check that the machine is on and that you are in the same network or VPN."
        case .certificateNotTrusted:
            return "This Mac does not know the certificate of \(address). Open Settings > Server, compare the fingerprint and trust it."
        case .notBublex(let code):
            return "\(address) answers (status \(code)), but not as Bublex. Check the address and the port."
        case .unknown, .setupNeeded, .connected:
            return ""
        }
    }

    // MARK: - Signing in

    /// The name the token gets in Bublex (Settings > Security), so the owner sees which Mac it belongs to.
    static func tokenName(computer: String?) -> String {
        let name = (computer ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let full = name.isEmpty ? "Mac app" : "Mac app (\(name))"
        return String(full.prefix(80))
    }

    /// The two steps of a sign-in: the password, then (with the authenticator code on at the server) the code.
    enum SignInStep: Equatable {
        case password
        case code
    }

    /// What the server answered to the password (`POST /api/auth/login`) or the code (`POST /api/auth/login/code`).
    enum LoginAnswer: Equatable {
        case signedIn                              // 200: the session cookie is set
        case needsCode(ticket: String, seconds: Int) // the password was right; now the code from the authenticator app
        case passwordAgain(String)                 // the ticket ended (too slow, five wrong codes, a restart)
        case refused(String)                       // wrong password or code, slowed down, no answer
    }

    static let codeLength = 6
    static let codePrompt = "Open your authenticator app and enter the 6-digit code for Bublex."
    static let ticketEndedText = "The code was not entered in time. Enter the password again."

    /// What the user typed into the code field: digits only, at most six (spaces and dashes are dropped).
    static func codeDigits(_ text: String) -> String {
        String(text.filter { ("0"..."9").contains($0) }.prefix(codeLength))
    }

    static func codeComplete(_ text: String) -> Bool {
        text.count == codeLength && codeDigits(text) == text
    }

    /// The server's answer to a step of the sign-in. A server without the authenticator code never sends
    /// `second_factor_required`, so it signs in after the password as before.
    static func loginAnswer(statusCode: Int, json: [String: Any]?, step: SignInStep) -> LoginAnswer {
        if statusCode == 200 { return .signedIn }
        let code = json?["code"] as? String
        let detail = json?["detail"] as? String
        if statusCode == 401, code == "login_ticket_expired" {
            let said = (detail ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return .passwordAgain(said.isEmpty ? ticketEndedText : said)
        }
        if statusCode == 401, step == .password, code == "second_factor_required",
           let ticket = json?["login_ticket"] as? String, !ticket.isEmpty, ticket.count <= 200 {
            let seconds = (json?["ticket_seconds"] as? Int).map { min(max($0, 30), 3600) } ?? 300
            return .needsCode(ticket: ticket, seconds: seconds)
        }
        return .refused(signInProblem(statusCode: statusCode, detail: detail, step: step))
    }

    /// A readable line for a refused sign-in.
    static func signInProblem(statusCode: Int, detail: String?, step: SignInStep = .password) -> String {
        let said = (detail ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        switch statusCode {
        case 401 where step == .code: return said.isEmpty || said == "Login required." ? "Wrong code." : said
        case 401: return said.isEmpty || said == "Login required." ? "Wrong password." : said
        case 429: return said.isEmpty ? "Too many wrong tries. Wait a moment and try again." : said
        case 400, 422: return said.isEmpty ? "The server did not accept this request." : said
        case 0: return "The server did not answer."
        default: return said.isEmpty ? "The server answered \(statusCode)." : said
        }
    }

    // MARK: - MCP

    static func mcpAddress(_ base: URL) -> String { origin(base) + "/mcp" }

    /// The command that registers the MCP server with Claude Code. Without a token the header is left out.
    static func claudeCommand(mcpAddress: String, token: String?) -> String {
        var command = "claude mcp add --transport http --scope user bublex \(mcpAddress)"
        if let token = token, !token.isEmpty { command += " --header \"Authorization: Bearer \(token)\"" }
        return command
    }
}
