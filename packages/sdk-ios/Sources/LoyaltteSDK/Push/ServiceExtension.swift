import Foundation
#if canImport(UserNotifications) && !os(macOS)
import UserNotifications

/// Settings for the Notification Service Extension. Both groups must match what the app passed to
/// `Loyaltte.configure` in `LoyaltteOptions`.
public struct LoyaltteExtensionConfiguration: Sendable {
    /// The App Group the app keeps the SDK's state in. Without it the extension cannot send receipts.
    public var appGroup: String?
    public var keychainAccessGroup: String?
    /// Send the `delivered` receipt from the extension (it runs even when the app is closed). Default true.
    public var sendsDeliveryReceipt = true
    /// Download the push's picture (`lyt_image`, https only, at most 10 MB) and attach it. Default true.
    public var attachesImage = true
    public init(appGroup: String? = nil, keychainAccessGroup: String? = nil) {
        self.appGroup = appGroup
        self.keychainAccessGroup = keychainAccessGroup
    }
}

/// Subclass this as your Notification Service Extension's principal class:
///
///     final class NotificationService: LoyaltteNotificationServiceExtension {
///         override var configuration: LoyaltteExtensionConfiguration {
///             LoyaltteExtensionConfiguration(appGroup: "group.com.acme.app", keychainAccessGroup: "TEAMID.com.acme.shared")
///         }
///     }
///
/// For a Loyaltte push it attaches the picture, turns `lyt_buttons` into real notification buttons and sends the
/// delivered receipt. Any other push passes through untouched. It never throws and always calls the content handler.
open class LoyaltteNotificationServiceExtension: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var best: UNMutableNotificationContent?
    private let lock = NSLock()
    private var finished = false

    open var configuration: LoyaltteExtensionConfiguration { LoyaltteExtensionConfiguration() }

    public override init() { super.init() }

    open override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        let content = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
        best = content
        guard let n = LoyaltteNotification(userInfo: request.content.userInfo) else { return finish(content) }
        let config = configuration
        Task {
            await LoyaltteExtensionWork.run(content: content, notification: n, configuration: config)
            self.finish(content)
        }
    }

    open override func serviceExtensionTimeWillExpire() {
        if let best { finish(best) }
    }

    private func finish(_ content: UNNotificationContent) {
        lock.lock()
        let done = finished
        finished = true
        let handler = contentHandler
        lock.unlock()
        if !done { handler?(content) }
    }
}

enum LoyaltteExtensionWork {
    static func run(content: UNMutableNotificationContent, notification n: LoyaltteNotification, configuration c: LoyaltteExtensionConfiguration) async {
        async let receipt: Void = c.sendsDeliveryReceipt && !n.isSilent ? sendDelivered(n, c) : ()
        async let attachment: UNNotificationAttachment? = c.attachesImage ? attachImage(n) : nil
        if !n.buttons.isEmpty { await addButtons(n, to: content) }
        if let a = await attachment { content.attachments = [a] }
        await receipt
    }

    /// The delivered receipt, straight from the extension: one try, short timeout, nothing persisted.
    static func sendDelivered(_ n: LoyaltteNotification, _ c: LoyaltteExtensionConfiguration) async {
        let files = FileStore(directory: FileStore.defaultDirectory(appGroup: c.appGroup), log: SDKLogger(level: .off))
        guard let state = files.readState(), let key = state.publishableKey, let base = state.baseURL.flatMap(URL.init(string:)), base.scheme?.lowercased() == "https" || base.host == "127.0.0.1" || base.host == "localhost",
            n.messageId.range(of: "^[A-Za-z0-9-]{6,64}$", options: .regularExpression) != nil
        else { return }
        let secret = KeychainSecretStore(accessGroup: c.keychainAccessGroup).get(SecretAccount.deviceSecret(state.installId))
        let builder = RequestBuilder(baseURL: base, publishableKey: key, sdkIdentifier: LoyalttteVersion.identifier)
        let request = builder.make(
            .sendReceipt, body: ["install_id": state.installId, "message_id": n.messageId, "kind": ReceiptKind.delivered.rawValue],
            deviceSecret: secret)
        _ = await URLSessionTransport(timeout: 10).send(request)
    }

    static func attachImage(_ n: LoyaltteNotification) async -> UNNotificationAttachment? {
        guard let url = n.imageURL, url.scheme?.lowercased() == "https" else { return nil }
        let transport = URLSessionTransport(timeout: 15, followsHTTPSRedirects: true)
        guard case .response(let status, let headers, let data) = await transport.send(
            HTTPRequestSpec(method: "GET", url: url, headers: ["Accept": "image/*"], body: nil)),
            status == 200, data.count > 0, data.count <= 10_000_000
        else { return nil }
        let ext: String
        switch headers["content-type"]?.lowercased().split(separator: ";").first.map(String.init) {
        case "image/png": ext = "png"
        case "image/gif": ext = "gif"
        case "image/jpeg", "image/jpg": ext = "jpg"
        default: return nil
        }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("lyt-\(UUID().uuidString).\(ext)")
        guard (try? data.write(to: file)) != nil else { return nil }
        return try? UNNotificationAttachment(identifier: "lyt_image", url: file)
    }

    /// iOS buttons live in a category; the labels are per message, so each message gets its own category.
    static func addButtons(_ n: LoyaltteNotification, to content: UNMutableNotificationContent) async {
        let actions = n.buttons.prefix(3).map { UNNotificationAction(identifier: $0.id, title: $0.label, options: [.foreground]) }
        let id = "lyt.\(n.messageId)"
        let category = UNNotificationCategory(identifier: id, actions: Array(actions), intentIdentifiers: [], options: [.customDismissAction])
        let center = UNUserNotificationCenter.current()
        let existing = await withCheckedContinuation { (c: CheckedContinuation<Set<UNNotificationCategory>, Never>) in
            center.getNotificationCategories { c.resume(returning: $0) }
        }
        var keep = existing.filter { !$0.identifier.hasPrefix("lyt.") }
        keep.formUnion(existing.filter { $0.identifier.hasPrefix("lyt.") && $0.identifier != id }.prefix(19))
        center.setNotificationCategories(keep.union([category]))
        content.categoryIdentifier = id
    }
}
#endif
