import Foundation
import Security

// Everything the SDK keeps on the device:
//   Keychain (ThisDeviceOnly):  the install secret, the signed-in session, a sign-out still to tell the server
//   Application Support/Loyaltte/state.json:  install id, pending state calls, config, counters  (no secrets)
//   Application Support/Loyaltte/events.json: the offline event queue (event properties carry no personal data)

// MARK: Keychain

protocol SecretStore: Sendable {
    func get(_ account: String) -> String?
    @discardableResult func set(_ value: String, for account: String) -> Bool
    func remove(_ account: String)
    func removeAll()
}

/// Generic-password items, readable after the first unlock (so a background flush works), never leaving the device
/// (no iCloud Keychain sync, no backup restore to another device).
final class KeychainSecretStore: SecretStore, @unchecked Sendable {
    static let service = "com.loyaltte.sdk"
    private let accessGroup: String?

    init(accessGroup: String? = nil) { self.accessGroup = accessGroup }

    private func query(_ account: String? = nil) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: Self.service]
        if let account { q[kSecAttrAccount as String] = account }
        if let accessGroup { q[kSecAttrAccessGroup as String] = accessGroup }
        return q
    }

    func get(_ account: String) -> String? {
        var q = query(account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    @discardableResult
    func set(_ value: String, for account: String) -> Bool {
        let update = SecItemUpdate(query(account) as CFDictionary, [kSecValueData as String: Data(value.utf8)] as CFDictionary)
        if update == errSecSuccess { return true }
        var q = query(account)
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        q[kSecAttrSynchronizable as String] = false
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    func remove(_ account: String) { SecItemDelete(query(account) as CFDictionary) }
    func removeAll() { SecItemDelete(query() as CFDictionary) }
}

final class MemorySecretStore: SecretStore, @unchecked Sendable {
    private let lock = NSLock()
    private var items: [String: String] = [:]
    func get(_ account: String) -> String? { lock.lock(); defer { lock.unlock() }; return items[account] }
    @discardableResult func set(_ value: String, for account: String) -> Bool {
        lock.lock(); items[account] = value; lock.unlock(); return true
    }
    func remove(_ account: String) { lock.lock(); items[account] = nil; lock.unlock() }
    func removeAll() { lock.lock(); items = [:]; lock.unlock() }
}

/// The names the Keychain items are filed under (per install id: a reinstall starts clean).
enum SecretAccount {
    static func deviceSecret(_ install: String) -> String { "\(install).device_secret" }
    static func session(_ install: String) -> String { "\(install).session" }
    static func pendingSignOut(_ install: String) -> String { "\(install).pending_sign_out" }
}

// MARK: state

struct PendingRegistration: Codable, Equatable, Sendable {
    var token: String?
    var permission: PushPermission
    var revision: Int
}

struct PendingReceipt: Codable, Equatable, Sendable {
    var messageId: String
    var kind: String
    var action: String?
}

struct PersistedState: Codable, Sendable {
    var installId: String
    var registered = false
    /// The publishable key and address, so a notification extension can send receipts. Both are public values.
    /// NOTE: this file is shared through the App Group, so everything in it (install id, APNs token, the opt-out flag)
    /// is readable by the team's other apps and extensions in that group. Never add a secret or customer data here.
    /// The extension fails safe: a key it cannot decode (a new non-optional field) means no receipt.
    var publishableKey: String?
    var baseURL: String?
    var config: RemoteConfig?
    var configFetchedAt: Double?
    var pendingRegistration: PendingRegistration?
    /// The last registration asked for (token and permission): what to send again for a new install.
    var lastRegistration: PendingRegistration?
    var pendingUnregister = false
    var pendingPushConsent: Bool?
    var pendingOptOut: Bool?
    var receipts: [PendingReceipt] = []
    /// The customer opted out: no events are collected (push is stopped on the server).
    var trackingOptedOut = false
    var droppedOldest = 0
}

struct QueuedEvent: Codable, Equatable, Sendable {
    var id: String
    var type: String
    /// Unix seconds of the track() call.
    var at: Double
    var properties: JSONValue
}

private struct EventFile: Codable { var v = 1; var events: [QueuedEvent] }

// MARK: files

/// Small JSON files, written atomically (a crash leaves the old file, never half of a new one).
final class FileStore: @unchecked Sendable {
    let directory: URL
    private let log: SDKLogger

    init(directory: URL, log: SDKLogger) {
        self.directory = directory
        self.log = log
        prepare()
    }

    static func defaultDirectory(appGroup: String?) -> URL {
        let fm = FileManager.default
        var base: URL?
        if let appGroup { base = fm.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?.appendingPathComponent("Library/Application Support") }
        if base == nil { base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first }
        return (base ?? fm.temporaryDirectory).appendingPathComponent("Loyaltte", isDirectory: true)
    }

    private func prepare() {
        var url = directory
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        // The install id must not travel in a backup to another device: a restored phone is a new install.
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
    }

    private func url(_ name: String) -> URL { directory.appendingPathComponent(name) }

    func exists(_ name: String) -> Bool { FileManager.default.fileExists(atPath: url(name).path) }

    func read<T: Decodable>(_ type: T.Type, _ name: String) -> T? {
        guard let data = try? Data(contentsOf: url(name)) else { return nil }
        do { return try JSONDecoder().decode(type, from: data) }
        catch { log.error("\(name) is unreadable and was dropped"); return nil }
    }

    func write<T: Encodable>(_ value: T, _ name: String) {
        do {
            let data = try JSONEncoder().encode(value)
            #if os(iOS)
            let options: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
            #else
            let options: Data.WritingOptions = [.atomic]
            #endif
            try data.write(to: url(name), options: options)
        } catch { log.error("could not write \(name)") }
    }

    func remove(_ name: String) { try? FileManager.default.removeItem(at: url(name)) }

    // typed helpers
    static let stateFile = "state.json"
    static let eventsFile = "events.json"
    func readState() -> PersistedState? { read(PersistedState.self, Self.stateFile) }
    func writeState(_ s: PersistedState) { write(s, Self.stateFile) }
    func readEvents() -> [QueuedEvent] { read(EventFile.self, Self.eventsFile)?.events ?? [] }
    func writeEvents(_ e: [QueuedEvent]) { write(EventFile(events: e), Self.eventsFile) }
}
