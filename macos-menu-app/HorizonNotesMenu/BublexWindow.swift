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

    var appHost: String? { appURL?.host }

    func setStarting(_ text: String) {
        phase = .starting
        message = text
    }

    func fail(_ text: String) {
        phase = .failed(text)
    }

    func load(_ url: URL) {
        appURL = url
        message = "Opening Bublex…"
        if let webView = webView {
            webView.load(URLRequest(url: url))
        } else {
            pendingURL = url   // the web view is created when the window first appears
        }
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
struct BublexMark: View {
    var body: some View {
        ZStack {
            BubbleShape()
                .fill(LinearGradient(colors: [Color(red: 0.55, green: 0.42, blue: 0.95), Color(red: 0.30, green: 0.55, blue: 0.98)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
            ForEach([-22.0, 0.0, 22.0], id: \.self) { x in
                Circle().fill(Color.white.opacity(0.9)).frame(width: 14, height: 14).offset(x: x, y: -8)
            }
        }
        .frame(width: 110, height: 110)
    }

    struct BubbleShape: Shape {
        func path(in rect: CGRect) -> Path {
            var path = Path()
            let body = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height * 0.82)
            path.addRoundedRect(in: body, cornerSize: CGSize(width: rect.width * 0.38, height: rect.width * 0.38))
            // Tail at the lower left.
            path.move(to: CGPoint(x: rect.minX + rect.width * 0.22, y: body.maxY - 4))
            path.addQuadCurve(to: CGPoint(x: rect.minX + rect.width * 0.12, y: rect.maxY),
                              control: CGPoint(x: rect.minX + rect.width * 0.20, y: rect.maxY - 6))
            path.addQuadCurve(to: CGPoint(x: rect.minX + rect.width * 0.46, y: body.maxY - 4),
                              control: CGPoint(x: rect.minX + rect.width * 0.34, y: rect.maxY - 12))
            path.closeSubpath()
            return path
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
                    Text("Bublex is not running").font(.headline)
                    ScrollView {
                        Text(text)
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxWidth: 460, maxHeight: 120)
                    HStack {
                        Button("Show log") { model.onShowLog?() }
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
            webView.reloadFromOrigin()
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
