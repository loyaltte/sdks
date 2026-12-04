import Foundation

/// The notification permission the app reports with the push token. Pass it to ``Loyaltte/setPushToken(_:permission:)``
/// or ``Loyaltte/setPushPermission(_:)``.
public enum PushPermission: String, Sendable, Codable {
    case granted, provisional, denied
    case notDetermined = "not_determined"
}

/// A messaging channel a customer can consent to (push is per install, see `Loyaltte.setConsent`).
public enum ConsentChannel: String, Sendable, CaseIterable {
    case sms, whatsapp, email
}

/// The answer to ``Loyaltte/identify(customerId:signature:timestamp:)``.
public struct IdentifyResult: Sendable, Equatable {
    public enum Status: String, Sendable { case signedIn = "signed_in", notMember = "not_member" }
    /// `.signedIn`, or `.notMember` when the signature was good but the customer is not in the programme.
    public let status: Status
    public let firstName: String?
    public let sessionExpiresAt: Date?
    /// `true` when `status` is `.signedIn`.
    public var isSignedIn: Bool { status == .signedIn }
}

/// One message in the customer's inbox.
public struct InboxMessage: Sendable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let body: String
    public let imageURL: URL?
    public let deepLink: String?
    public let data: [String: JSONValue]
    /// The campaign message this came from (matches `LoyaltteNotification.messageId`), when it came from a push.
    public let messageId: String?
    public let createdAt: Date?
    public let read: Bool
    /// The server's own timestamp text: pass it as `before` for the next page.
    public let createdAtRaw: String
}

/// One page of the customer's inbox. Read the next page with ``Loyaltte/inbox(before:)`` and `nextPageCursor`.
public struct Inbox: Sendable, Equatable {
    public let messages: [InboxMessage]
    /// How many messages in the whole inbox (not just this page) are unread.
    public let unread: Int
    /// `true` when older messages exist.
    public let more: Bool
    /// Pass to `Loyaltte.inbox(before:)` for the next page (nil on the last page).
    public var nextPageCursor: String? { more ? messages.last?.createdAtRaw : nil }
}

/// The signed-in customer's member card: points, tier, code and the rotating QR.
public struct MemberCard: Sendable, Equatable {
    public struct QR: Sendable, Equatable {
        /// What to render as a QR code. It rotates: draw it again after `refreshAfter`.
        public let payload: String
        public let expiresAt: Date?
        public let refreshAfter: Date?
    }
    public let firstName: String?
    public let pointsBalance: Int
    /// The money value of the points, as the server formats it ("310.00").
    public let pointsValue: String?
    public let currency: String
    public let pointsExpiringSoon: Int?
    public let tierName: String?
    /// The short code a cashier can type in.
    public let memberCode: String?
    public let qr: QR?
    /// The text to draw as a QR code (same as `qr?.payload`).
    public var qrPayload: String? { qr?.payload }
    public let rewards: [JSONValue]
    public let vouchers: [JSONValue]
    public let sessionExpiresAt: Date?
}

/// The customer's own yes or no on one messaging channel.
public struct ChannelConsent: Sendable, Equatable {
    public let channel: String
    public let subscribed: Bool
    public let status: String
}

/// This install's push state and the signed-in customer's channel choices. See ``Loyaltte/consent()``.
public struct ConsentResult: Sendable, Equatable {
    /// Whether this install is opted out of pushes (nil when the call did not cover push).
    public let pushOptedOut: Bool?
    /// Whether a push can reach this install now (token, permission and opt-in all fine).
    public let pushReachable: Bool?
    /// The signed-in customer's choice per channel; empty when nobody is signed in.
    public let channels: [ChannelConsent]
}

/// What the server said about this SDK on the last config refresh.
public struct SDKStatus: Sendable, Equatable {
    /// nil when the platform owner set no minimum.
    public let isSupported: Bool?
    public let minSupportedVersion: String?
    public let features: [String: Bool]
}
