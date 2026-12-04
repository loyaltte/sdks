import Foundation

/// What Loyaltte puts in every push (`userInfo` on iOS). Mirrors the React Native SDK's `parseNotification`.
public struct LoyaltteNotification: Sendable, Equatable {
    public struct Button: Sendable, Equatable {
        /// `b1`...`b3`: the action identifier iOS gives back when the button is tapped.
        public let id: String
        public let label: String
        public let deepLink: String
    }

    public let messageId: String
    public let deepLink: String?
    public let imageURL: URL?
    public let buttons: [Button]
    /// A silent push carries data only: no receipt is sent for it being shown.
    public let isSilent: Bool
    /// The business's own data values.
    public let data: [String: String]

    /// nil when the push did not come from Loyaltte (no `lyt_mid`).
    public init?(userInfo: [AnyHashable: Any]) {
        guard let mid = userInfo["lyt_mid"] as? String, !mid.isEmpty else { return nil }
        messageId = mid
        deepLink = userInfo["lyt_link"] as? String
        imageURL = (userInfo["lyt_image"] as? String).flatMap(URL.init(string:))
        isSilent = (userInfo["lyt_silent"] as? String) == "1"
        var parsed: [Button] = []
        if let raw = (userInfo["lyt_buttons"] as? String)?.data(using: .utf8),
            let list = try? JSONSerialization.jsonObject(with: raw) as? [[String: Any]]
        {
            parsed = list.compactMap { b in
                guard let id = b["id"] as? String, let label = b["label"] as? String else { return nil }
                return Button(id: id, label: label, deepLink: ((b["deepLink"] ?? b["deep_link"]) as? String) ?? "")
            }
        }
        buttons = parsed
        var own: [String: String] = [:]
        for (k, v) in userInfo {
            if let key = k as? String, key != "aps", !key.hasPrefix("lyt_"), let value = v as? String { own[key] = value }
        }
        data = own
    }

    /// `destination(forAction:)` if it is safe to open: `https`, or a URL scheme your app declares (CFBundleURLTypes).
    /// A push can carry any string; the SDK never opens it and refuses `http`, `tel:`, `javascript:` and strangers' schemes.
    public func safeDestination(forAction action: String?) -> String? {
        guard let link = destination(forAction: action), let scheme = URL(string: link)?.scheme?.lowercased() else { return nil }
        if scheme == "https" { return link }
        let own = (Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]] ?? [])
            .flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }.map { $0.lowercased() }
        return own.contains(scheme) ? link : nil
    }

    /// Where a tap should go: the tapped button's link, else the push's own.
    public func destination(forAction action: String?) -> String? {
        if let action, let b = buttons.first(where: { $0.id == action }), !b.deepLink.isEmpty { return b.deepLink }
        return deepLink
    }
}

/// Receipt kinds the server knows.
enum ReceiptKind: String { case delivered, opened, dismissed }

/// APNs hands the token over as `Data`; Loyaltte wants it as lower-case hex.
func hexString(_ token: Data) -> String { token.map { String(format: "%02x", $0) }.joined() }
