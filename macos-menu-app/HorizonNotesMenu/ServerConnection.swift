import CryptoKit
import Foundation
import Security
import WebKit

/// Where Bublex runs: on this Mac (the app starts and stops it) or on another machine (a container, a NAS,
/// a server). The other machine is only an address; the rules for it live in `RemoteLogic`.
enum ServerSettings {
    static let modeKey = "serverMode"                 // "local" (default) or "remote"
    static let addressKey = "remoteURL"               // https://nas.lan:8000
    static let trustedOriginKey = "remoteCertOrigin"  // the server the trusted certificate belongs to
    static let trustedKeyHashKey = "remoteCertKeyHash"        // SHA-256 of its public key (survives a renewal)
    static let trustedFingerprintKey = "remoteCertFingerprint" // SHA-256 of the certificate, as shown to the user

    static var isRemote: Bool { UserDefaults.standard.string(forKey: modeKey) == "remote" }
    static var address: String { UserDefaults.standard.string(forKey: addressKey) ?? "" }

    /// The server's base address, when the app is set to another machine and the address is usable.
    static var remoteBase: URL? {
        guard isRemote, case .success(let url) = RemoteLogic.parseAddress(address) else { return nil }
        return url
    }

    /// Changes whenever the window has to load another place.
    static var signature: String {
        let defaults = UserDefaults.standard
        return [isRemote ? "remote" : "local", address,
                defaults.string(forKey: trustedOriginKey) ?? "", defaults.string(forKey: trustedKeyHashKey) ?? ""].joined(separator: "|")
    }

    /// The public key the user accepted for this server (a self-signed certificate), if any.
    static func trustedKeyHash(for base: URL) -> String? {
        let defaults = UserDefaults.standard
        guard defaults.string(forKey: trustedOriginKey) == RemoteLogic.origin(base),
              let hash = defaults.string(forKey: trustedKeyHashKey), !hash.isEmpty else { return nil }
        return hash
    }

    static func trust(_ seen: ServerTrust.Seen, for base: URL) {
        let defaults = UserDefaults.standard
        defaults.set(RemoteLogic.origin(base), forKey: trustedOriginKey)
        defaults.set(seen.keyHash, forKey: trustedKeyHashKey)
        defaults.set(seen.fingerprint, forKey: trustedFingerprintKey)
    }

    static func forgetTrust() {
        let defaults = UserDefaults.standard
        [trustedOriginKey, trustedKeyHashKey, trustedFingerprintKey].forEach { defaults.removeObject(forKey: $0) }
    }
}

extension Notification.Name {
    /// The window has to load again: signed in, or the server settings changed.
    static let bublexServerChanged = Notification.Name("BublexServerChanged")
    /// The token for the menu bar was read from the Keychain: look at the server again.
    static let bublexTokenLoaded = Notification.Name("BublexTokenLoaded")
}

// MARK: - Token in the Keychain

/// The token for the menu bar's own requests to another machine. It lives in the login Keychain, never in the
/// preferences file. One item per server address.
enum TokenStore {
    private static let lock = NSLock()
    private static var cache: [String: String] = [:]
    private static var asked: Set<String> = []   // asked the Keychain once per launch (a refused prompt must not repeat)

    static var service: String { (Bundle.main.bundleIdentifier ?? "com.bublex.app") + ".server-token" }

    private static func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    /// The token, or nil. The Keychain is asked once per launch and never on the main thread: after an update
    /// of the app macOS may ask the user whether Bublex may read the item, and the menu bar must not freeze
    /// behind that question. A call on the main thread before the answer is known returns nil and starts the
    /// question in the background; `bublexTokenLoaded` is posted when the token is there.
    static func read(_ account: String) -> String? {
        lock.lock()
        if asked.contains(account) {
            let known = cache[account]
            lock.unlock()
            return known
        }
        if Thread.isMainThread {
            lock.unlock()
            DispatchQueue.global(qos: .userInitiated).async {
                if read(account) != nil {
                    DispatchQueue.main.async { NotificationCenter.default.post(name: .bublexTokenLoaded, object: nil) }
                }
            }
            return nil
        }
        asked.insert(account)   // before the question: a second caller must not make macOS ask twice
        lock.unlock()

        var query = self.query(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data,
              let token = String(data: data, encoding: .utf8), !token.isEmpty else { return nil }
        lock.lock()
        cache[account] = token
        lock.unlock()
        return token
    }

    @discardableResult
    static func save(_ token: String, account: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        SecItemDelete(query(account) as CFDictionary)
        var item = query(account)
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrLabel as String] = "Bublex server token"
        item[kSecAttrComment as String] = "Lets the Bublex menu bar app send captures and read notifications at \(account)."
        let status = SecItemAdd(item as CFDictionary, nil)
        asked.insert(account)
        if status == errSecSuccess { cache[account] = token } else { cache[account] = nil }
        return status == errSecSuccess
    }

    static func delete(_ account: String) {
        lock.lock()
        defer { lock.unlock() }
        SecItemDelete(query(account) as CFDictionary)
        cache[account] = nil
        asked.insert(account)
    }
}

// MARK: - Certificates

/// Decides whether a server's certificate is accepted. The normal answer comes from macOS. A certificate
/// macOS does not know (self-signed) is accepted only for the one server in the settings, and only when its
/// public key is the one the user compared and trusted there.
///
/// Why Info.plist switches App Transport Security off (`NSAllowsArbitraryLoads`): with it on, macOS refuses a
/// certificate it does not know for every name that is not local (`nas.lan`, `nas.fritz.box`), whatever this
/// code answers, and the names of a user's own server cannot be listed in Info.plist. The rules it enforced
/// are kept here instead: another machine is reached over https only (`RemoteLogic.parseAddress`), with
/// TLS 1.2 or newer, and its certificate must be known to macOS or be the one the user trusted.
enum ServerTrust {
    struct Seen: Equatable {
        let fingerprint: String   // SHA-256 of the certificate, AB:CD:…
        let keyHash: String       // SHA-256 of the public key, hex
        let subject: String
    }

    static func leaf(_ trust: SecTrust) -> Seen? {
        guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate], let certificate = chain.first,
              let key = SecCertificateCopyKey(certificate),
              let raw = SecKeyCopyExternalRepresentation(key, nil) as Data? else { return nil }
        let der = SecCertificateCopyData(certificate) as Data
        return Seen(fingerprint: RemoteLogic.formatFingerprint(Array(SHA256.hash(data: der))),
                    keyHash: SHA256.hash(data: raw).map { String(format: "%02x", $0) }.joined(),
                    subject: (SecCertificateCopySubjectSummary(certificate) as String?) ?? "")
    }

    /// Call off the main thread: the system check can take a moment.
    static func decide(_ challenge: URLAuthenticationChallenge) -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = space.serverTrust else {
            return (.performDefaultHandling, nil)
        }
        let key = "\(space.host.lowercased()):\(space.port)"
        if SecTrustEvaluateWithError(trust, nil) {
            Untrusted.shared.clear(key)
            return (.performDefaultHandling, nil)
        }
        guard let seen = leaf(trust) else { return (.cancelAuthenticationChallenge, nil) }
        if let base = ServerSettings.remoteBase, RemoteLogic.isServer(host: space.host, port: space.port, base: base),
           RemoteLogic.trustsOwnMachine(base) || ServerSettings.trustedKeyHash(for: base) == seen.keyHash {
            Untrusted.shared.clear(key)
            return (.useCredential, URLCredential(trust: trust))
        }
        Untrusted.shared.note(key, seen)
        return (.cancelAuthenticationChallenge, nil)
    }

    /// The certificates that were refused, so the settings can show the fingerprint and offer to trust it.
    final class Untrusted {
        static let shared = Untrusted()
        private let lock = NSLock()
        private var seen: [String: Seen] = [:]

        func note(_ key: String, _ value: Seen) { lock.lock(); seen[key] = value; lock.unlock() }
        func clear(_ key: String) { lock.lock(); seen[key] = nil; lock.unlock() }
        func last(for base: URL) -> Seen? {
            lock.lock()
            defer { lock.unlock() }
            return seen["\((base.host ?? "").lowercased()):\(RemoteLogic.effectivePort(base))"]
        }
    }
}

final class TrustDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let (disposition, credential) = ServerTrust.decide(challenge)
        completionHandler(disposition, credential)
    }

    /// A redirect is followed only on the same server (for example the one that adds or removes a trailing
    /// slash). The token must never travel to another machine.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let from = task.originalRequest?.url, let to = request.url,
              from.scheme?.lowercased() == to.scheme?.lowercased(),
              RemoteLogic.isServer(host: to.host ?? "", port: RemoteLogic.effectivePort(to), base: from) else {
            completionHandler(nil)
            return
        }
        completionHandler(request)
    }
}

// MARK: - Requests of the app itself

/// The menu bar's own requests (digest notifications, capture, status): where they go and how they prove
/// who they are. The window does not use this; it logs in like a browser.
enum BublexServer {
    static let userAgent = "Bublex Mac app"
    static let trustDelegate = TrustDelegate()

    static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.tlsMinimumSupportedProtocolVersion = .TLSv12
        return URLSession(configuration: configuration, delegate: trustDelegate, delegateQueue: nil)
    }()

    static var localBase: URL? {
        let port = ProcessManager.validPort(UserDefaults.standard.string(forKey: "backendPort")) ?? "8000"
        return URL(string: "http://localhost:\(port)/")
    }

    /// The API: the backend on this Mac, or the server.
    static var apiBase: URL? { ServerSettings.isRemote ? ServerSettings.remoteBase : localBase }

    /// On this Mac: the helper token Bublex writes for programs of this user (needed only when "Require
    /// login" is on). On another machine: the token from the Keychain.
    static func bearer(for base: URL? = nil) -> String? {
        if ServerSettings.isRemote {
            guard let server = base ?? ServerSettings.remoteBase else { return nil }
            return TokenStore.read(RemoteLogic.origin(server))
        }
        // ~/.bublex/local-api.token (or the old ~/.synaptik): written by Bublex when a login is set up. The token
        // is only put into the Authorization header; it is never logged or shown.
        for file in NotificationLogic.helperTokenFiles(home: FileManager.default.homeDirectoryForCurrentUser) {
            if let token = NotificationLogic.helperToken(try? String(contentsOf: file, encoding: .utf8)) { return token }
        }
        return nil
    }

    static func request(_ path: String, timeout: TimeInterval = 10, base: URL? = nil) -> URLRequest? {
        guard let server = base ?? apiBase, let url = RemoteLogic.url(server, path) else { return nil }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        if let token = bearer(for: server) { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return request
    }

    /// Text for a request that was refused because nobody is signed in.
    static var signInHint: String {
        NotificationLogic.Problem.loginRequired.text(remote: ServerSettings.isRemote)
    }
}

// MARK: - Talking to another machine

enum RemoteClient {
    /// Is the server there, is its certificate accepted, is the token accepted?
    static func check(_ base: URL) async -> RemoteLogic.State {
        guard let request = BublexServer.request("/api/auth/status", timeout: 6, base: base) else { return .noAddress }
        do {
            let (data, response) = try await BublexServer.session.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            return RemoteLogic.state(statusCode: code, json: json)
        } catch {
            // A refused certificate ends the request as "cancelled"; anything else (refused connection, timeout,
            // no route) means the server does not answer, even when its certificate was refused earlier.
            let refused = RemoteLogic.certificateWasRefused(errorCode: (error as NSError).code)
            if refused, ServerTrust.Untrusted.shared.last(for: base) != nil { return .certificateNotTrusted }
            return .unreachable(error.localizedDescription)
        }
    }

    enum SignInResult {
        case signedIn
        case needsCode(seconds: Int)    // the password was right; the server waits for the authenticator code
        case wrongCode(String)          // the code was refused; the same ticket may be tried again
        case passwordAgain(String)      // the ticket ended: start again with the password
        case failed(String)
    }

    /// The last part of a sign-in, after the server set the session cookie: a token for the menu bar (kept in the
    /// Keychain) and the session for the window. `POST /api/auth/tokens` asks for the password once more.
    static func finishSignIn(_ base: URL, password: String, session: URLSession) async -> SignInResult {
        let name = RemoteLogic.tokenName(computer: Host.current().localizedName)
        let made = await post(base, "/api/auth/tokens", ["password": password, "name": name], session: session)
        guard made.code == 201, let token = made.json?["token"] as? String, !token.isEmpty else {
            return .failed(RemoteLogic.signInProblem(statusCode: made.code, detail: made.json?["detail"] as? String))
        }

        let account = RemoteLogic.origin(base)
        let old = TokenStore.read(account)
        guard TokenStore.save(token, account: account) else {
            await revoke(token, at: base)
            return .failed("The Keychain did not take the token. Nothing was changed.")
        }
        if let old = old, old != token { await revoke(old, at: base) }

        // Hand the session to the window, so it does not ask for the password again.
        let cookies = (session.configuration.httpCookieStorage?.cookies(for: base) ?? []).filter { $0.name == "bublex_session" }
        await MainActor.run {
            let store = WKWebsiteDataStore.default().httpCookieStore
            cookies.forEach { store.setCookie($0) }
        }
        return .signedIn
    }

    /// A JSON POST of the sign-in on its own session (its cookie jar carries the login to the next step).
    static func post(_ base: URL, _ path: String, _ body: [String: String], session: URLSession) async -> (code: Int, json: [String: Any]?) {
        guard let url = RemoteLogic.url(base, path) else { return (0, nil) }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(BublexServer.userAgent, forHTTPHeaderField: "User-Agent")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, response) = try? await session.data(for: request) else { return (0, nil) }
        return ((response as? HTTPURLResponse)?.statusCode ?? 0, (try? JSONSerialization.jsonObject(with: data)) as? [String: Any])
    }

    /// Ends a token at the server (`POST /api/auth/logout` with the token as bearer).
    static func revoke(_ token: String, at base: URL) async {
        guard let url = RemoteLogic.url(base, "/api/auth/logout") else { return }
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(BublexServer.userAgent, forHTTPHeaderField: "User-Agent")
        _ = try? await BublexServer.session.data(for: request)
    }

    static func signOut(_ base: URL) async {
        let account = RemoteLogic.origin(base)
        if let token = TokenStore.read(account) { await revoke(token, at: base) }
        TokenStore.delete(account)
    }

    /// The MCP token of the server, for the command that connects an AI client. Needs the menu bar to be signed in.
    static func mcpToken(_ base: URL) async -> String? {
        guard let request = BublexServer.request("/api/mcp-settings", timeout: 8, base: base),
              let (data, response) = try? await BublexServer.session.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        if json["token_required"] as? Bool == false { return nil }
        return json["token"] as? String
    }
}

/// One sign-in, from the password to the token, on its own cookie jar in memory. With the code from an
/// authenticator app switched on at the server, the password is answered with a short-lived ticket and the flow
/// waits for the code (`POST /api/auth/login/code` on the same session). Until then it holds the password in
/// memory, because the token request asks for it once more; it is never written anywhere, and `end()` (or the
/// end of the sign-in) drops it. The code is sent once and not kept.
@MainActor
final class SignInFlow {
    let base: URL
    private let session: URLSession
    private var password: String?
    private var ticket: String?

    init(base: URL, password: String) {
        self.base = base
        self.password = password
        let configuration = URLSessionConfiguration.ephemeral   // its own cookie jar, in memory only
        configuration.tlsMinimumSupportedProtocolVersion = .TLSv12
        session = URLSession(configuration: configuration, delegate: BublexServer.trustDelegate, delegateQueue: nil)
    }

    deinit { session.finishTasksAndInvalidate() }

    var waitingForCode: Bool { ticket != nil && password != nil }

    func end() {
        password = nil
        ticket = nil
        session.finishTasksAndInvalidate()
    }

    /// Step 1: the password.
    func start() async -> RemoteClient.SignInResult {
        guard let password = password else { return .passwordAgain(RemoteLogic.ticketEndedText) }
        let login = await RemoteClient.post(base, "/api/auth/login", ["password": password], session: session)
        switch RemoteLogic.loginAnswer(statusCode: login.code, json: login.json, step: .password) {
        case .signedIn:
            return await finish(password)
        case .needsCode(let ticket, let seconds):
            self.ticket = ticket
            return .needsCode(seconds: seconds)
        case .passwordAgain(let text), .refused(let text):
            end()
            return .failed(text)
        }
    }

    /// Step 2, only with the authenticator code on: the code with the ticket from step 1.
    func submit(code: String) async -> RemoteClient.SignInResult {
        guard let ticket = ticket, let password = password else {
            end()
            return .passwordAgain(RemoteLogic.ticketEndedText)
        }
        let answer = await RemoteClient.post(base, "/api/auth/login/code", ["login_ticket": ticket, "code": code], session: session)
        switch RemoteLogic.loginAnswer(statusCode: answer.code, json: answer.json, step: .code) {
        case .signedIn:
            self.ticket = nil
            return await finish(password)
        case .passwordAgain(let text):
            end()
            return .passwordAgain(text)
        case .refused(let text):
            return .wrongCode(text)
        case .needsCode:   // never at this step; the ticket stays and the code may be typed again
            return .wrongCode(RemoteLogic.signInProblem(statusCode: 401, detail: nil, step: .code))
        }
    }

    private func finish(_ password: String) async -> RemoteClient.SignInResult {
        let result = await RemoteClient.finishSignIn(base, password: password, session: session)
        end()
        return result
    }
}

// MARK: - Settings model

/// State of Settings > Server for another machine.
@MainActor
final class ServerPrefsModel: ObservableObject {
    @Published var draft = ServerSettings.address
    @Published var problem: String?
    @Published var state: RemoteLogic.State = .unknown
    @Published var untrusted: ServerTrust.Seen?
    @Published var certificateChanged = false
    @Published var busy = false
    @Published var password = ""
    @Published var code = ""
    @Published private(set) var askingCode = false
    @Published var signInMessage: String?
    private var flow: SignInFlow?          // a sign-in that waits for the code from the authenticator app
    private var flowTimeout: Task<Void, Never>?

    var base: URL? { ServerSettings.remoteBase }

    /// Takes over the typed address, then looks at the server.
    func apply() async {
        switch RemoteLogic.parseAddress(draft) {
        case .failure(let why):
            problem = why.text
            state = .unknown
            untrusted = nil
        case .success(let url):
            problem = nil
            let clean = RemoteLogic.origin(url)
            draft = clean
            if ServerSettings.address != clean {
                cancelSignIn()
                UserDefaults.standard.set(clean, forKey: ServerSettings.addressKey)
            }
            await check()
        }
    }

    func check() async {
        guard let base = base else { state = draft.isEmpty ? .noAddress : .unknown; return }
        busy = true
        let result = await RemoteClient.check(base)
        busy = false
        guard base == self.base else { return }
        state = result
        if let flow = flow, flow.base != base || result != .connected(.signedOut) { cancelSignIn() }
        untrusted = result == .certificateNotTrusted ? ServerTrust.Untrusted.shared.last(for: base) : nil
        certificateChanged = untrusted != nil && ServerSettings.trustedKeyHash(for: base) != nil
    }

    func trust() async {
        guard let base = base, let seen = untrusted else { return }
        ServerSettings.trust(seen, for: base)
        await check()
    }

    /// Step 1: the password. With the code from an authenticator app on at the server, the code field follows.
    func signIn() async {
        guard let base = base, !password.isEmpty, !busy else { return }
        cancelSignIn()
        let flow = SignInFlow(base: base, password: password)
        self.flow = flow
        password = ""
        busy = true
        let result = await flow.start()
        busy = false
        await handle(result, from: flow)
    }

    /// Step 2: the 6-digit code, sent with the ticket of step 1 on the same session.
    func submitCode() async {
        guard let flow = flow, flow.waitingForCode, RemoteLogic.codeComplete(code), !busy else { return }
        let typed = code
        code = ""
        busy = true
        let result = await flow.submit(code: typed)
        busy = false
        await handle(result, from: flow)
    }

    /// Back to the password; the password held for the code step is dropped.
    func cancelSignIn() {
        flowTimeout?.cancel()
        flowTimeout = nil
        flow?.end()
        flow = nil
        askingCode = false
        code = ""
    }

    private func handle(_ result: RemoteClient.SignInResult, from flow: SignInFlow) async {
        let current = flow === self.flow
        switch result {
        case .needsCode(let seconds):
            guard current else { flow.end(); return }
            askingCode = true
            signInMessage = nil
            flowTimeout?.cancel()
            // The server forgets the ticket after these seconds; the password is not kept longer either.
            flowTimeout = Task { [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(seconds) * 1_000_000_000)
                guard !Task.isCancelled, let self = self, self.flow === flow, !self.busy else { return }
                self.cancelSignIn()
                self.signInMessage = RemoteLogic.ticketEndedText
            }
        case .wrongCode(let text):
            if current { signInMessage = text }
        case .passwordAgain(let text), .failed(let text):
            if current { cancelSignIn(); signInMessage = text }
        case .signedIn:
            if current { cancelSignIn() }
            signInMessage = nil
            await check()
            NotificationCenter.default.post(name: .bublexServerChanged, object: nil)
        }
        if case .failed = result, current { await check() }
    }

    func signOut() async {
        guard let base = base else { return }
        cancelSignIn()
        busy = true
        await RemoteClient.signOut(base)
        busy = false
        signInMessage = nil
        await check()
    }
}
