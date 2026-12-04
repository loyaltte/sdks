import Foundation

/// The delivered receipt a Notification Service Extension sends, decided and built here (not in the extension file)
/// so the rules can be tested on any platform.
///
/// The extension runs in its own process and has no queue: it reads the app's state from the shared App Group folder.
/// It FAILS SAFE: it sends only when that state is readable, says the customer has NOT opted out, and names an https
/// address and an install. Anything unreadable, missing or odd means no receipt. (Showing the notification is never
/// affected by this: the caller shows it regardless.)
enum ExtensionReceipt {
    static func request(for n: LoyaltteNotification, files: FileStore, secrets: SecretStore) -> HTTPRequestSpec? {
        guard let state = files.readState(),
            !state.trackingOptedOut,  // the customer opted out in the app: nothing about this install leaves the phone
            let key = state.publishableKey,
            let base = state.baseURL.flatMap(URL.init(string:)),
            base.scheme?.lowercased() == "https" || base.host == "127.0.0.1" || base.host == "localhost",
            n.messageId.range(of: "^[A-Za-z0-9-]{6,64}$", options: .regularExpression) != nil
        else { return nil }
        let secret = secrets.get(SecretAccount.deviceSecret(state.installId))
        let builder = RequestBuilder(baseURL: base, publishableKey: key, sdkIdentifier: LoyaltteVersion.identifier)
        return builder.make(
            .sendReceipt, body: ["install_id": state.installId, "message_id": n.messageId, "kind": ReceiptKind.delivered.rawValue],
            deviceSecret: secret)
    }
}
