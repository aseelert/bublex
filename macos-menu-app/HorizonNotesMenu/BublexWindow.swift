import SwiftUI
import WebKit

/// What the main window shows: the native splash while the services start, then the web view.
final class BublexModel: ObservableObject {
    enum Phase: Equatable {
        case starting      // splash with progress text
        case ready         // the page is loaded: web view visible
        case failed(String)
    }

    @Published var phase: Phase = .starting
    @Published var message = "Starting Bublex…"

    weak var webView: WKWebView?
    /// Where the app is served (set before the first load).
    private(set) var appURL: URL?
    private var pendingURL: URL?
    var onRetry: (() -> Void)?
    var onShowLog: (() -> Void)?
    var onShowSettings: (() -> Void)?
    /// Set while the app shows a Bublex on another machine (`nas.lan:8000`); nil on this Mac.
    @Published var remoteName: String?
    /// Asks whether the backend and the app answer right now (set by the app).
    var probe: (() async -> (backend: Bool, app: Bool))?
    /// What the last probe saw; nil while unknown.
    @Published var backendUp: Bool?
    @Published var appUp: Bool?

    var appHost: String? { appURL?.host }

    func setStarting(_ text: String) {
        phase = .starting
        message = text
    }

    func fail(_ text: String) {
        phase = .failed(text)
    }

    /// The page a notification or a capture asked for; kept until that page is on screen.
    private var askedRoute: String?
    private var loadingRoute: String?
    /// The open page stayed empty: open the start page next time instead of the same empty one.
    private var skipOpenPage = false

    /// Opens Bublex at `base`: the page that was asked for, else the page that was open, else the start page.
    func openApp(at base: URL) {
        let url = WindowLogic.target(base: base, asked: askedRoute, open: skipOpenPage ? nil : webView?.url)
        skipOpenPage = false
        loadingRoute = askedRoute
        appURL = base
        message = "Opening Bublex…"
        if let webView = webView {
            webView.load(URLRequest(url: url))
        } else {
            pendingURL = url   // the web view is created when the window first appears
        }
    }

    /// Goes to a page of the app: now when Bublex is on screen, else as soon as it has started.
    func open(route: String) {
        guard phase == .ready, let base = appURL else { askedRoute = route; return }
        askToLeave("Leave Anyway") { [weak self] in
            self?.askedRoute = route
            self?.openApp(at: base)
        }
    }

    /// Runs `leave` at once, or first asks when the page has changes that are not saved. A browser asks by itself
    /// before it reloads or leaves a page; a web view does not, so the page is asked the same question here.
    func askToLeave(_ button: String, _ leave: @escaping () -> Void) {
        guard phase == .ready, let webView = webView else { leave(); return }
        var answered = false
        let answer: (Bool?) -> Void = { unsaved in
            guard !answered else { return }
            answered = true
            if unsaved == false { leave(); return }
            let alert = NSAlert()
            alert.messageText = unsaved == true ? "This page has changes that are not saved" : "This page does not answer"
            alert.informativeText = unsaved == true
                ? "They are lost when you go on. Stay on the page to save them first."
                : "It may have changes that are not saved. They are lost when you go on."
            alert.addButton(withTitle: "Stay on the Page")
            alert.addButton(withTitle: button)
            if let window = webView.window, window.isVisible {
                alert.beginSheetModal(for: window) { if $0 == .alertSecondButtonReturn { leave() } }
            } else if alert.runModal() == .alertSecondButtonReturn {
                leave()
            }
        }
        let question = "(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()"
        webView.evaluateJavaScript(question) { result, _ in answer(result as? Bool ?? false) }
        // A page that hangs cannot answer, but it must still be possible to reload it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { answer(nil) }
    }

    func webViewCreated(_ webView: WKWebView) {
        self.webView = webView
        if let url = pendingURL {
            pendingURL = nil
            webView.load(URLRequest(url: url))
        }
    }

    /// Reloads made because the page came up empty (reset once the app has drawn something).
    private var blankRetries = 0
    private var blankCheck: DispatchWorkItem?

    func pageDidLoad() {
        if case .starting = phase, appURL != nil { phase = .ready }
        if askedRoute == loadingRoute { askedRoute = nil }   // one asked for in the meantime still has to open
        scheduleBlankCheck()
    }

    /// A page can finish loading and still show only the grey canvas: the dev server answers with
    /// the HTML while it is still preparing its modules (right after a start or restart), or a script
    /// failed. Chrome hides this because you reload by hand; here the window checks that the app drew
    /// something and reloads by itself, then shows the error with Try again instead of a grey window.
    private func scheduleBlankCheck() {
        blankCheck?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.checkNotBlank(secondLook: false) }
        blankCheck = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: work)
    }

    private func checkNotBlank(secondLook: Bool) {
        guard let webView = webView, appURL != nil, phase == .ready,
              let current = webView.url, isAppPage(current) else { return }
        let probe = "JSON.stringify({n: (document.getElementById('root')||{childElementCount:0}).childElementCount, e: window.__bublexLastError || ''})"
        webView.evaluateJavaScript(probe) { [weak self] result, _ in
            guard let self = self else { return }
            let text = result as? String ?? ""
            let data = text.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let drawn = (data?["n"] as? Int ?? 0) > 0
            if drawn { self.blankRetries = 0; return }
            if !secondLook {
                // Give a slow first render a second chance before reloading
                let work = DispatchWorkItem { [weak self] in self?.checkNotBlank(secondLook: true) }
                self.blankCheck = work
                DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: work)
                return
            }
            if self.blankRetries < 4 {
                self.blankRetries += 1
                DispatchQueue.main.asyncAfter(deadline: .now() + Double(self.blankRetries) * 1.5) { [weak self] in
                    self?.webView?.reloadFromOrigin()
                }
            } else {
                self.blankRetries = 0
                self.skipOpenPage = true
                let error = (data?["e"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "no script error was reported"
                self.fail("Bublex loaded but the page stayed empty after several reloads (\(error)). Press Try again; if it stays empty, restart Bublex from the menu bar.")
            }
        }
    }

    func pageDidFail(_ text: String) {
        phase = .failed("Bublex could not load its page: \(text)")
    }

    /// Bublex's own pages stay in the window; every other address opens in the browser.
    /// Only the app itself counts (same host and port as the app address, not its `/api/...`
    /// files): opening a file, the API docs on :8000 or an outside site in the window replaced the
    /// app with a page that has no way back, which looked like a grey, hanging window.
    func isInternal(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return true }
        if ["about", "blob", "data"].contains(scheme) { return true }
        guard scheme == "http" || scheme == "https" else { return false }
        return isAppPage(url)
    }

    /// A page of the app (a route of the single-page app), as opposed to a file or another server.
    func isAppPage(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return false }
        let host = (url.host ?? "").lowercased()
        let local: Set<String> = ["localhost", "127.0.0.1", "::1", "[::1]"]
        let appHostLower = (appHost ?? "localhost").lowercased()
        let sameHost = host == appHostLower || (local.contains(host) && local.contains(appHostLower))
        let port = url.port ?? (scheme == "https" ? 443 : 80)
        let appPort = appURL?.port ?? ((appURL?.scheme?.lowercased() == "https") ? 443 : 80)
        guard sameHost, port == appPort else { return false }
        let path = url.path.lowercased()
        return !(path.hasPrefix("/api/") || path == "/api" || path.hasPrefix("/docs") || path.hasPrefix("/mcp"))
    }
}

// MARK: - Root view

struct BublexRootView: View {
    @ObservedObject var model: BublexModel

    var body: some View {
        ZStack(alignment: .top) {
            BublexWebView(model: model)
                .opacity(model.phase == .ready ? 1 : 0)

            if model.phase == .ready {
                // A thin strip along the top edge keeps the window draggable (the traffic lights sit above it).
                WindowDragArea().frame(height: 12)
            } else {
                SplashView(model: model)
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.4), value: model.phase)
        .ignoresSafeArea()
    }
}

// MARK: - Window drag area

struct WindowDragArea: NSViewRepresentable {
    final class DragView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) {
            if event.clickCount == 2 {
                window?.performZoom(nil)
            } else {
                window?.performDrag(with: event)
            }
        }
    }

    func makeNSView(context: Context) -> NSView { DragView() }
    func updateNSView(_ nsView: NSView, context: Context) {}
}

// MARK: - Splash

/// The Bublex bubble mark (a speech bubble with its tail) drawn natively.
/// The Bublex mark of the web app (BubbleMark.tsx): a large ink bubble, a smaller indigo one,
/// a light highlight and a gold spark. Ink and highlight swap in dark mode like the web app.
struct BublexMark: View {
    @Environment(\.colorScheme) private var scheme
    var size: CGFloat = 110

    var body: some View {
        let ink = scheme == .dark ? Color(red: 0.925, green: 0.922, blue: 0.969) : Color(red: 0.090, green: 0.086, blue: 0.165)
        let card = scheme == .dark ? Color(red: 0.110, green: 0.106, blue: 0.153) : Color.white
        let accent = scheme == .dark ? Color(red: 0.549, green: 0.525, blue: 1.0) : Color(red: 0.310, green: 0.275, blue: 0.898)
        Canvas { context, canvasSize in
            let k = canvasSize.width / 40
            func circle(_ cx: Double, _ cy: Double, _ r: Double, _ color: Color) {
                let rect = CGRect(x: (cx - r) * k, y: (cy - r) * k, width: 2 * r * k, height: 2 * r * k)
                context.fill(Path(ellipseIn: rect), with: .color(color))
            }
            circle(17, 21, 14, ink)
            circle(29.5, 9.5, 6.5, accent)
            circle(12, 17, 3.2, card)
            circle(35, 21, 2.4, Color(red: 0.949, green: 0.694, blue: 0.227))
        }
        .frame(width: size, height: size)
    }
}

/// One line of the server check: a dot (green up, red down, grey unknown) and a name.
struct ServerDot: View {
    let name: String
    let up: Bool?

    var body: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(up == nil ? Color.gray.opacity(0.5) : (up! ? Color.green : Color.red))
                .frame(width: 8, height: 8)
            Text(name).font(.system(size: 12)).foregroundStyle(.secondary)
            Text(up == nil ? "checking" : (up! ? "running" : "not reachable"))
                .font(.system(size: 12)).foregroundStyle(.tertiary)
        }
    }
}

/// Bubbles that rise and fade: the same idea as the waiting animation in the web app.
struct FlowingBubbles: View {
    private struct Bubble {
        let x: Double, size: Double, speed: Double, offset: Double
    }

    private let bubbles: [Bubble] = (0..<14).map { index in
        let seed = Double(index)
        return Bubble(x: sin(seed * 12.9898) * 0.5 + 0.5,
                      size: 10 + (cos(seed * 4.1) * 0.5 + 0.5) * 26,
                      speed: 0.05 + (sin(seed * 2.3) * 0.5 + 0.5) * 0.06,
                      offset: sin(seed * 7.7) * 0.5 + 0.5)
    }

    var body: some View {
        TimelineView(.animation) { context in
            let time = context.date.timeIntervalSinceReferenceDate
            GeometryReader { proxy in
                ForEach(0..<bubbles.count, id: \.self) { index in
                    let bubble = bubbles[index]
                    let progress = (time * bubble.speed + bubble.offset).truncatingRemainder(dividingBy: 1)
                    let sway = sin(time * 0.8 + Double(index)) * 14
                    Circle()
                        .fill(LinearGradient(colors: [Color(red: 0.62, green: 0.50, blue: 0.98).opacity(0.5),
                                                      Color(red: 0.40, green: 0.65, blue: 1.0).opacity(0.35)],
                                             startPoint: .top, endPoint: .bottom))
                        .frame(width: bubble.size, height: bubble.size)
                        .position(x: bubble.x * proxy.size.width + sway,
                                  y: proxy.size.height * (1.05 - progress * 1.1))
                        .opacity(sin(progress * .pi))
                }
            }
        }
        .allowsHitTesting(false)
    }
}

struct SplashView: View {
    @ObservedObject var model: BublexModel

    var body: some View {
        ZStack {
            Rectangle().fill(Color(nsColor: .windowBackgroundColor))
            FlowingBubbles()
            VStack(spacing: 18) {
                Spacer()
                BublexMark()
                Text("Bublex").font(.system(size: 30, weight: .semibold, design: .rounded))
                if case .failed(let text) = model.phase {
                    if let remote = model.remoteName {
                        Text("Bublex is not reachable").font(.headline)
                        ServerDot(name: remote, up: model.backendUp)
                        Text("Bublex tries again by itself as soon as the server answers.")
                            .font(.system(size: 11)).foregroundStyle(.tertiary)
                    } else {
                        Text("Bublex is not running").font(.headline)
                        VStack(alignment: .leading, spacing: 4) {
                            ServerDot(name: "Backend", up: model.backendUp)
                            ServerDot(name: "App", up: model.appUp)
                        }
                        Text("Bublex tries again by itself as soon as the servers answer.")
                            .font(.system(size: 11)).foregroundStyle(.tertiary)
                    }
                    ScrollView {
                        Text(text)
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxWidth: 460, maxHeight: 120)
                    HStack {
                        if model.remoteName != nil {
                            Button("Settings…") { model.onShowSettings?() }
                        } else {
                            Button("Show log") { model.onShowLog?() }
                        }
                        Button("Try again") { model.onRetry?() }.keyboardShortcut(.defaultAction)
                    }
                } else {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text(model.message).foregroundStyle(.secondary)
                    }
                }
                Spacer()
                Spacer()
            }
            .padding(32)
            WindowDragArea()
                .frame(height: 40)
                .frame(maxHeight: .infinity, alignment: .top)
        }
        .task(id: model.phase) { await watchServers() }
    }

    /// While the error is shown, look at the servers every 2 seconds. When both answer, try again.
    private func watchServers() async {
        guard case .failed = model.phase, let probe = model.probe else { return }
        while !Task.isCancelled {
            let result = await probe()
            model.backendUp = result.backend
            model.appUp = result.app
            if result.backend && result.app {
                model.onRetry?()
                return
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }
}

// MARK: - Window controller

final class BublexWindowController: NSObject, NSWindowDelegate {
    let model = BublexModel()
    private(set) var window: NSWindow!
    var onVisibilityChange: (() -> Void)?

    override init() {
        super.init()
        let hosting = NSHostingView(rootView: BublexRootView(model: model))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                              backing: .buffered, defer: false)
        window.title = "Bublex"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 760, height: 520)
        window.contentView = hosting
        window.delegate = self
        window.center()
        // Restores the size and position of the last session when one was saved.
        window.setFrameAutosaveName("BublexMainWindow")
        self.window = window
    }

    var isVisible: Bool { window.isVisible }

    func show() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        onVisibilityChange?()
    }

    func goBack() { model.webView?.goBack() }
    func goForward() { model.webView?.goForward() }

    func reload() {
        if let webView = model.webView, webView.url != nil, model.phase == .ready {
            model.askToLeave("Reload Anyway") { webView.reloadFromOrigin() }
        } else {
            model.onRetry?()
        }
    }

    // ⌘W hides the window; Bublex keeps running in the menu bar.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        onVisibilityChange?()
        return false
    }
}
