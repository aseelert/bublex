import SwiftUI
import WebKit
import UserNotifications

/// Posts a notification when the user allows them in Preferences (same switch the menu bar uses).
func bublexNotify(title: String, body: String) {
    let defaults = UserDefaults.standard
    guard defaults.object(forKey: "showNotifications") == nil || defaults.bool(forKey: "showNotifications") else { return }
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
}

/// The web view that shows Bublex. The app itself is served by the backend / frontend processes on this
/// Mac, or by a Bublex on another machine (Settings > Server); this view only replaces the browser tab.
struct BublexWebView: NSViewRepresentable {
    let model: BublexModel

    func makeCoordinator() -> Coordinator { Coordinator(model: model) }

    func makeNSView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // Lets the web app know it runs inside the native window (it leaves room for the window buttons)
        configuration.applicationNameForUserAgent = "BublexApp/2.0"
        configuration.websiteDataStore = .default()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        // Remembers the last script error, so an empty page can say why (see BublexModel.checkNotBlank)
        let errorProbe = """
        window.addEventListener('error', function (e) { window.__bublexLastError = String(e.message || e) + (e.filename ? ' @' + e.filename.split('/').pop() + ':' + e.lineno : ''); });
        window.addEventListener('unhandledrejection', function (e) { window.__bublexLastError = String((e.reason && e.reason.message) || e.reason); });
        """
        configuration.userContentController.addUserScript(
            WKUserScript(source: errorProbe, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        // A web view has no print window of its own: window.print() does nothing until the app opens one
        configuration.userContentController.addUserScript(
            WKUserScript(source: "window.print = () => window.webkit.messageHandlers.bublexPrint.postMessage(null);",
                         injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.add(context.coordinator, name: "bublexPrint")

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.allowsMagnification = true
        if #available(macOS 13.3, *) { webView.isInspectable = true }
        model.webViewCreated(webView)
        return webView
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}

    // MARK: - Delegates

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
        let model: BublexModel
        private var downloadTargets: [ObjectIdentifier: URL] = [:]

        init(model: BublexModel) { self.model = model }

        // MARK: Print

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "bublexPrint", let webView = message.webView, let window = webView.window else { return }
            let info = NSPrintInfo.shared.copy() as? NSPrintInfo ?? NSPrintInfo()
            let margin: CGFloat = 40   // 14 mm, as the page's own print style asks for
            info.topMargin = margin
            info.bottomMargin = margin
            info.leftMargin = margin
            info.rightMargin = margin
            info.horizontalPagination = .fit
            info.verticalPagination = .automatic
            let print = webView.printOperation(with: info)
            print.view?.frame = NSRect(origin: .zero, size: info.paperSize)   // without a size the pages stay empty
            print.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        }

        // MARK: Navigation

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if let url = navigationAction.request.url, catchers.contains(where: { $0 === webView }) {
                // about:blank: keep waiting for the real address; anything else: open it, drop the popup
                if url.scheme?.lowercased() == "about" { decisionHandler(.allow) } else { _ = handleCaught(webView, url); decisionHandler(.cancel) }
                return
            }
            if navigationAction.shouldPerformDownload {
                decisionHandler(.download)
                return
            }
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
            let scheme = url.scheme?.lowercased() ?? ""
            if mainFrame && scheme == "about" && webView.url != nil {
                // Never swap the loaded app for an empty page (that is the grey window)
                decisionHandler(.cancel)
            } else if !mainFrame || model.isInternal(url) {
                decisionHandler(.allow)
            } else {
                // Outside sites, the API docs and files (`/api/...`) open in the default browser
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            let disposition = (navigationResponse.response as? HTTPURLResponse)?
                .value(forHTTPHeaderField: "Content-Disposition")?.lowercased() ?? ""
            if !navigationResponse.canShowMIMEType || disposition.hasPrefix("attachment") {
                decisionHandler(.download)
            } else {
                decisionHandler(.allow)
            }
        }

        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            download.delegate = self
        }

        func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
            download.delegate = self
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard webView === model.webView else { return }
            model.pageDidLoad()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            guard webView === model.webView else { return }
            handleFailure(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            guard webView === model.webView else { return }
            handleFailure(error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }

        /// A Bublex on another machine with a self-signed certificate: the page loads only when the certificate
        /// is the one the user compared and trusted in Settings > Server. Everything else is left to macOS.
        func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                     completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            Self.answer(challenge, completionHandler)
        }

        func download(_ download: WKDownload, didReceive challenge: URLAuthenticationChallenge,
                      completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            Self.answer(challenge, completionHandler)
        }

        private static func answer(_ challenge: URLAuthenticationChallenge,
                                   _ completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust else {
                completionHandler(.performDefaultHandling, nil)
                return
            }
            // The system's certificate check may take a moment: not on the main thread.
            DispatchQueue.global(qos: .userInitiated).async {
                let (disposition, credential) = ServerTrust.decide(challenge)
                DispatchQueue.main.async { completionHandler(disposition, credential) }
            }
        }

        private func handleFailure(_ error: Error) {
            let nsError = error as NSError
            // A cancelled navigation (a download started, or the page was replaced) is not a failure.
            if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return }
            if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return }
            model.pageDidFail(error.localizedDescription)
        }

        // MARK: UI: window.open, dialogs, file chooser, microphone

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            // window.open and target=_blank: an app route stays in this window, everything else
            // (outside sites, files under /api, other local servers) opens in the default browser.
            guard let url = navigationAction.request.url,
                  let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
                // An empty popup (about:blank) gets its address later: catch it in a hidden view
                // instead of turning the app window grey.
                return popupCatcher(configuration)
            }
            if model.isAppPage(url) {
                let request = navigationAction.request
                model.askToLeave("Leave Anyway") { [weak webView] in webView?.load(request) }
            } else {
                NSWorkspace.shared.open(url)
            }
            return nil
        }

        // MARK: Popups that get their address later

        private var catchers: [WKWebView] = []

        private func popupCatcher(_ configuration: WKWebViewConfiguration) -> WKWebView {
            let view = WKWebView(frame: .zero, configuration: configuration)
            view.navigationDelegate = self
            view.uiDelegate = self
            catchers.append(view)
            // Give up after a while if the page never sends it anywhere
            DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self, weak view] in
                guard let view = view else { return }
                self?.catchers.removeAll { $0 === view }
            }
            return view
        }

        /// A navigation in a hidden popup: open its real address and drop the popup.
        private func handleCaught(_ webView: WKWebView, _ url: URL) -> Bool {
            guard catchers.contains(where: { $0 === webView }) else { return false }
            let scheme = url.scheme?.lowercased() ?? ""
            guard scheme == "http" || scheme == "https" || scheme == "mailto" else { return true }
            catchers.removeAll { $0 === webView }
            if model.isAppPage(url), let main = model.webView {
                model.askToLeave("Leave Anyway") { [weak main] in main?.load(URLRequest(url: url)) }
            } else {
                NSWorkspace.shared.open(url)
            }
            return true
        }

        func webViewDidClose(_ webView: WKWebView) {
            catchers.removeAll { $0 === webView }
        }

        func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = parameters.allowsMultipleSelection
            panel.canChooseDirectories = parameters.allowsDirectories
            panel.canChooseFiles = true
            if let window = webView.window {
                panel.beginSheetModal(for: window) { response in
                    completionHandler(response == .OK ? panel.urls : nil)
                }
            } else {
                completionHandler(panel.runModal() == .OK ? panel.urls : nil)
            }
        }

        @available(macOS 12.0, *)
        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            // Dictation and voice notes use the microphone. Only Bublex itself may ask; macOS still shows its own prompt.
            let local = ["localhost", "127.0.0.1", "[::1]", "::1"].contains(origin.host) || origin.host == model.appHost
            decisionHandler(local && type != .camera ? .grant : .deny)
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let alert = NSAlert()
            alert.messageText = message
            alert.addButton(withTitle: "OK")
            alert.runModal()
            completionHandler()
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let alert = NSAlert()
            alert.messageText = message
            alert.addButton(withTitle: "OK")
            alert.addButton(withTitle: "Cancel")
            completionHandler(alert.runModal() == .alertFirstButtonReturn)
        }

        func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
            let alert = NSAlert()
            alert.messageText = prompt
            let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
            field.stringValue = defaultText ?? ""
            alert.accessoryView = field
            alert.addButton(withTitle: "OK")
            alert.addButton(withTitle: "Cancel")
            completionHandler(alert.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
        }

        // MARK: Downloads (a Save panel asks where to put the file; Downloads is preselected)

        func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                      suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
            let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
                ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
            let safeName = (suggestedFilename as NSString).lastPathComponent
            let panel = NSSavePanel()
            panel.nameFieldStringValue = safeName.isEmpty ? "download" : safeName
            panel.directoryURL = folder
            panel.canCreateDirectories = true
            panel.isExtensionHidden = false
            let finish: (NSApplication.ModalResponse) -> Void = { [weak self] result in
                guard result == .OK, let target = panel.url else { completionHandler(nil); return }
                // The panel already asked whether to replace an existing file; WebKit refuses to overwrite one itself.
                if FileManager.default.fileExists(atPath: target.path) { try? FileManager.default.removeItem(at: target) }
                self?.downloadTargets[ObjectIdentifier(download)] = target
                completionHandler(target)
            }
            if let window = download.webView?.window {
                panel.beginSheetModal(for: window, completionHandler: finish)
            } else {
                finish(panel.runModal())
            }
        }

        func downloadDidFinish(_ download: WKDownload) {
            guard let target = downloadTargets.removeValue(forKey: ObjectIdentifier(download)) else { return }
            bublexNotify(title: "Saved", body: "\(target.lastPathComponent) is in \(target.deletingLastPathComponent().lastPathComponent)")
        }

        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
            downloadTargets.removeValue(forKey: ObjectIdentifier(download))
            bublexNotify(title: "Download failed", body: error.localizedDescription)
        }
    }
}
