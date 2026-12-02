import AppKit
import ServiceManagement

/// One-time migration from the app's former name (Synaptik, bundle id com.synaptik.menu) to Bublex.
/// Runs on first launch only (flag `migratedFromSynaptik` in the standard defaults) and never deletes data.
enum LegacyMigration {
    private static let flagKey = "migratedFromSynaptik"
    private static let oldDomain = "com.synaptik.menu"

    static func runIfNeeded() {
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: flagKey) else { return }
        // Set first: a crash half way must not repeat the migration on every launch.
        defaults.set(true, forKey: flagKey)

        let oldPrefs = defaults.persistentDomain(forName: oldDomain)
        importPreferences(oldPrefs)
        migrateSupportFolder()
        if oldPrefs != nil || oldLoginItemExisted(oldPrefs) {
            reRegisterLoginItem(oldPrefs)
        }
    }

    /// Copy every old preference whose key is missing in the new domain.
    private static func importPreferences(_ old: [String: Any]?) {
        guard let old = old else { return }
        let defaults = UserDefaults.standard
        for (key, value) in old where defaults.object(forKey: key) == nil {
            defaults.set(value, forKey: key)
        }
    }

    /// ~/Library/Application Support/Synaptik -> .../Bublex: rename, then leave a symlink under the old name.
    /// Same rule as the backend data dir; if the rename fails the old folder is simply left alone.
    private static func migrateSupportFolder() {
        let fm = FileManager.default
        guard let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return }
        let oldURL = base.appendingPathComponent("Synaptik")
        let newURL = base.appendingPathComponent("Bublex")
        let oldIsRealDir = (try? oldURL.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]))
            .map { ($0.isDirectory ?? false) && !($0.isSymbolicLink ?? false) } ?? false
        guard oldIsRealDir, !fm.fileExists(atPath: newURL.path) else { return }
        do {
            try fm.moveItem(at: oldURL, to: newURL)
            try fm.createSymbolicLink(at: oldURL, withDestinationURL: newURL)
        } catch {
            NSLog("Bublex: could not migrate \(oldURL.path): \(error.localizedDescription)")
        }
    }

    /// Best effort: the old app was added by hand in Login Items, so look for it in the background-items store.
    /// That file may be unreadable (privacy protection); then we only know what the old preferences say.
    private static func oldLoginItemExisted(_ old: [String: Any]?) -> Bool {
        if let flag = old?["launchAtLogin"] as? Bool { return flag }
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/com.apple.backgroundtaskmanagementagent")
        guard let files = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return false }
        for name in files where name.hasPrefix("backgroundItems") {
            if let data = try? Data(contentsOf: dir.appendingPathComponent(name)),
               data.range(of: Data(oldDomain.utf8)) != nil { return true }
        }
        return false
    }

    /// Register Bublex as a login item when Synaptik was one. macOS may want the user's approval once.
    private static func reRegisterLoginItem(_ old: [String: Any]?) {
        guard oldLoginItemExisted(old) else { return }
        let service = SMAppService.mainApp
        do {
            if service.status != .enabled { try service.register() }
        } catch {
            NSLog("Bublex: could not register the login item: \(error.localizedDescription)")
        }
        if service.status == .requiresApproval {
            DispatchQueue.main.async {
                let alert = NSAlert()
                alert.messageText = "Bublex starts at login: approval needed"
                alert.informativeText = "Synaptik is now Bublex. macOS needs your approval once to start Bublex at login. Open System Settings > General > Login Items and switch Bublex on. You can remove the old Synaptik entry there."
                alert.addButton(withTitle: "Open Login Items")
                alert.addButton(withTitle: "Later")
                if alert.runModal() == .alertFirstButtonReturn { SMAppService.openSystemSettingsLoginItems() }
            }
        }
    }
}
