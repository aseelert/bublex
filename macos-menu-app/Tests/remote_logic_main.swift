import Foundation

var failures = 0
func check(_ condition: @autoclosure () -> Bool, _ what: String, line: Int = #line) {
    if !condition() { failures += 1; print("FAIL (line \(line)): \(what)") }
}

func address(_ text: String) -> String? {
    if case .success(let url) = RemoteLogic.parseAddress(text) { return url.absoluteString }
    return nil
}
func problem(_ text: String) -> RemoteLogic.AddressProblem? {
    if case .failure(let why) = RemoteLogic.parseAddress(text) { return why }
    return nil
}

// Address: https is the default, the path is dropped, the default port is left out
check(address("nas.lan:8000") == "https://nas.lan:8000/", "no scheme means https")
check(address("  https://NAS.lan:8000/today?x=1#top ") == "https://nas.lan:8000/", "path, query and case are cleaned")
check(address("https://notes.example.com:443") == "https://notes.example.com/", "default port is left out")
check(address("https://192.168.1.20:8000/") == "https://192.168.1.20:8000/", "an address works")
check(address("http://localhost:8000") == "http://localhost:8000/", "plain http on this Mac is fine")
check(address("http://127.0.0.1:8211/") == "http://127.0.0.1:8211/", "plain http on 127.0.0.1 is fine")
check(address("http://[::1]:8000") != nil, "plain http on ::1 is fine")

// Plain http to another machine is refused
check(problem("http://nas.lan:8000") == .notEncrypted("nas.lan"), "http to another machine is refused")
check(problem("http://192.168.1.20:8000") == .notEncrypted("192.168.1.20"), "http to an address in the network is refused")
check(problem("http://127.0.0.1.example.com") == .notEncrypted("127.0.0.1.example.com"), "a name that only starts like localhost is refused")
check(problem("http://localhost.example.com") != nil, "localhost as part of another name is refused")
check(problem("") == .empty && problem("   ") == .empty, "empty")
check(problem("ftp://nas.lan") == .invalid && problem("https://") == .invalid && problem("https://nas lan") == .invalid, "not an address")
check(problem("https://nas.lan:99999") == .invalid, "port out of range")
check(problem("https://owner:secret@nas") == .credentials, "no password in the address")
check(RemoteLogic.AddressProblem.notEncrypted("nas.lan").text.contains("https://"), "the text says what to do")
check(!RemoteLogic.isLoopback("127.0.0.1.nip.io") && !RemoteLogic.isLoopback("128.0.0.1") && RemoteLogic.isLoopback("127.8.9.1"), "loopback")

// Names and addresses on the server
let base = URL(string: "https://nas.lan:8000/")!
let plain = URL(string: "https://notes.example.com/")!
check(RemoteLogic.origin(base) == "https://nas.lan:8000" && RemoteLogic.origin(plain) == "https://notes.example.com", "origin")
check(RemoteLogic.hostLabel(base) == "nas.lan:8000" && RemoteLogic.hostLabel(plain) == "notes.example.com", "host label")
check(RemoteLogic.url(base, "/api/auth/status")?.absoluteString == "https://nas.lan:8000/api/auth/status", "a path on the server")
check(RemoteLogic.url(base, "/api/notifications?status=active&limit=200")?.query == "status=active&limit=200", "the query is kept")
check(RemoteLogic.url(base, "//evil.example/x") == nil && RemoteLogic.url(base, "https://evil.example/x") == nil && RemoteLogic.url(base, "notes") == nil, "only a path, never another machine")
check(RemoteLogic.url(base, "/next?to=https://evil.example") == nil, "no address inside the path")
check(RemoteLogic.effectivePort(base) == 8000 && RemoteLogic.effectivePort(plain) == 443 && RemoteLogic.effectivePort(URL(string: "http://localhost/")!) == 80, "port")
check(RemoteLogic.isServer(host: "NAS.lan", port: 8000, base: base), "same server")
check(!RemoteLogic.isServer(host: "nas.lan", port: 443, base: base) && !RemoteLogic.isServer(host: "other.lan", port: 8000, base: base), "another port or name is another server")
check(RemoteLogic.isServer(host: "notes.example.com", port: 443, base: plain) && !RemoteLogic.isServer(host: "", port: 443, base: plain), "default port")

// Certificate fingerprints
check(RemoteLogic.formatFingerprint([0xAB, 0x01, 0xff]) == "AB:01:FF", "fingerprint format")
check(RemoteLogic.sameFingerprint("AB:01:FF", "ab 01 ff") && RemoteLogic.sameFingerprint("ab01ff", "AB:01:FF"), "same fingerprint, other writing")
check(!RemoteLogic.sameFingerprint("AB:01:FF", "AB:01:FE") && !RemoteLogic.sameFingerprint("", "") && !RemoteLogic.sameFingerprint("::", " "), "different or empty")

// A Bublex on this Mac itself needs no fingerprint check; every other machine does
check(RemoteLogic.trustsOwnMachine(URL(string: "https://localhost:8000/")!) && RemoteLogic.trustsOwnMachine(URL(string: "https://127.0.0.1:8443/")!) && RemoteLogic.trustsOwnMachine(URL(string: "https://[::1]:8000/")!), "this Mac is trusted")
check(!RemoteLogic.trustsOwnMachine(base) && !RemoteLogic.trustsOwnMachine(URL(string: "https://192.168.1.20:8000/")!) && !RemoteLogic.trustsOwnMachine(URL(string: "https://localhost.example.com/")!), "another machine is not")

// A refused certificate is not "does not answer"
check(RemoteLogic.certificateWasRefused(errorCode: -999) && RemoteLogic.certificateWasRefused(errorCode: -1202), "refused certificate")
check(!RemoteLogic.certificateWasRefused(errorCode: -1004) && !RemoteLogic.certificateWasRefused(errorCode: -1001), "connection refused or timeout is not a certificate problem")
check(!RemoteLogic.explain(.unreachable("Could not connect to the server."), base: base).contains(".)"), "no doubled full stop")

// What the server said -> state
func state(_ code: Int, _ json: [String: Any]?) -> RemoteLogic.State { RemoteLogic.state(statusCode: code, json: json) }
check(state(200, ["login_required": true, "setup_needed": true, "authenticated": false]) == .setupNeeded, "no password yet")
check(state(200, ["login_required": true, "setup_needed": false, "authenticated": true]) == .connected(.signedIn), "token accepted")
check(state(200, ["login_required": true, "setup_needed": false, "authenticated": false]) == .connected(.signedOut), "no or old token")
check(state(200, ["login_required": false, "authenticated": false]) == .connected(.notNeeded), "no login on this Bublex")
check(state(200, ["hello": "world"]) == .notBublex(200) && state(200, nil) == .notBublex(200) && state(404, nil) == .notBublex(404), "something else answers")
check(RemoteLogic.State.connected(.signedOut).answers && RemoteLogic.State.setupNeeded.answers, "answers")
check(!RemoteLogic.State.unreachable("x").answers && !RemoteLogic.State.certificateNotTrusted.answers && !RemoteLogic.State.notBublex(404).answers && !RemoteLogic.State.unknown.answers, "does not answer")

// Texts
check(RemoteLogic.headline(.connected(.signedIn), host: "nas.lan:8000") == "Connected to nas.lan:8000", "headline connected")
check(RemoteLogic.headline(.connected(.signedOut), host: "nas.lan").contains("not signed in"), "headline signed out")
check(RemoteLogic.headline(.unreachable("timeout"), host: "nas.lan") == "nas.lan does not answer", "headline down")
check(RemoteLogic.explain(.unreachable("The request timed out."), base: base).contains("https://nas.lan:8000") && RemoteLogic.explain(.unreachable("x"), base: base).contains("VPN"), "explain down")
check(RemoteLogic.explain(.certificateNotTrusted, base: base).contains("fingerprint"), "explain certificate")
check(RemoteLogic.explain(.noAddress, base: base).contains("Settings > Server") && RemoteLogic.explain(.connected(.signedIn), base: base).isEmpty, "explain")

// Signing in
check(RemoteLogic.tokenName(computer: "Work MacBook") == "Mac app (Work MacBook)" && RemoteLogic.tokenName(computer: nil) == "Mac app" && RemoteLogic.tokenName(computer: "  ") == "Mac app", "token name")
check(RemoteLogic.tokenName(computer: String(repeating: "x", count: 200)).count == 80, "token name fits the server's limit")
check(RemoteLogic.signInProblem(statusCode: 401, detail: "Wrong password.") == "Wrong password." && RemoteLogic.signInProblem(statusCode: 401, detail: nil) == "Wrong password.", "wrong password")
check(RemoteLogic.signInProblem(statusCode: 429, detail: "Too many wrong tries. Try again in 30 seconds.").contains("30 seconds"), "slow down")
check(RemoteLogic.signInProblem(statusCode: 0, detail: nil).contains("did not answer") && RemoteLogic.signInProblem(statusCode: 500, detail: nil).contains("500"), "no answer or error")

// Signing in with the code from an authenticator app (#109)
let ticketJSON: [String: Any] = ["detail": "Enter the 6-digit code from your authenticator app.", "code": "second_factor_required", "login_ticket": "abc-123", "ticket_seconds": 300]
check(RemoteLogic.loginAnswer(statusCode: 200, json: ["authenticated": true], step: .password) == .signedIn, "a server without the code signs in after the password, as before")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ticketJSON, step: .password) == .needsCode(ticket: "abc-123", seconds: 300), "the password was right: ask for the code")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ["code": "second_factor_required", "login_ticket": "t"], step: .password) == .needsCode(ticket: "t", seconds: 300), "no ticket_seconds: five minutes")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ["code": "second_factor_required", "detail": "Enter the code."], step: .password) == .refused("Enter the code."), "no ticket: the server's text, no code field")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ["code": "second_factor_required", "login_ticket": String(repeating: "x", count: 201)], step: .password) == .refused("Wrong password."), "a ticket longer than the server takes is not used")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ["detail": "Wrong password."], step: .password) == .refused("Wrong password."), "wrong password stays wrong password")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ["detail": "Wrong code."], step: .code) == .refused("Wrong code."), "wrong code")
check(RemoteLogic.loginAnswer(statusCode: 401, json: nil, step: .code) == .refused("Wrong code.") && RemoteLogic.signInProblem(statusCode: 401, detail: nil, step: .code) == "Wrong code.", "wrong code without a text")
check(RemoteLogic.loginAnswer(statusCode: 429, json: ["detail": "Too many wrong tries. Try again in 60 seconds."], step: .code) == .refused("Too many wrong tries. Try again in 60 seconds."), "slow down at the code step: the server's text")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ["detail": "The login took too long or was started elsewhere. Enter the password again.", "code": "login_ticket_expired"], step: .code) == .passwordAgain("The login took too long or was started elsewhere. Enter the password again."), "ended ticket: the password again")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ["code": "login_ticket_expired"], step: .code) == .passwordAgain(RemoteLogic.ticketEndedText), "ended ticket without a text")
check(RemoteLogic.loginAnswer(statusCode: 401, json: ticketJSON, step: .code) == .refused("Enter the 6-digit code from your authenticator app."), "a second ticket at the code step is not followed")
check(RemoteLogic.loginAnswer(statusCode: 0, json: nil, step: .code) == .refused("The server did not answer."), "no answer at the code step")
check(RemoteLogic.codeDigits(" 123 456 ") == "123456" && RemoteLogic.codeDigits("12-34-56-78") == "123456" && RemoteLogic.codeDigits("abc") == "", "the code field keeps six digits")
check(RemoteLogic.codeComplete("123456") && !RemoteLogic.codeComplete("12345") && !RemoteLogic.codeComplete("12345a") && !RemoteLogic.codeComplete("1234567"), "a complete code")

// MCP
check(RemoteLogic.mcpAddress(base) == "https://nas.lan:8000/mcp", "MCP address")
check(RemoteLogic.claudeCommand(mcpAddress: "https://nas.lan:8000/mcp", token: "abc") == "claude mcp add --transport http --scope user bublex https://nas.lan:8000/mcp --header \"Authorization: Bearer abc\"", "command with token")
check(!RemoteLogic.claudeCommand(mcpAddress: "https://nas.lan:8000/mcp", token: nil).contains("Authorization") && !RemoteLogic.claudeCommand(mcpAddress: "x", token: "").contains("Authorization"), "command without token")

if failures == 0 { print("remote logic: all checks passed") } else { print("remote logic: \(failures) check(s) failed"); exit(1) }
