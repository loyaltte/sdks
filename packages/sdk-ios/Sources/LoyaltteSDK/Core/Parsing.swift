import Foundation

/// ISO 8601 dates as the server writes them (with or without fractional seconds). `ISO8601DateFormatter` is
/// documented thread-safe once configured; the wrapper says so to the compiler.
final class ISOFormatter: @unchecked Sendable {
    private let formatter = ISO8601DateFormatter()
    init(_ options: ISO8601DateFormatter.Options, timeZone: TimeZone? = nil) {
        formatter.formatOptions = options
        if let timeZone { formatter.timeZone = timeZone }
    }
    func date(_ text: String) -> Date? { formatter.date(from: text) }
    func string(_ date: Date) -> String { formatter.string(from: date) }
}

enum ISODate {
    private static let plain = ISOFormatter([.withInternetDateTime])
    private static let fractional = ISOFormatter([.withInternetDateTime, .withFractionalSeconds])
    static func parse(_ text: String) -> Date? { plain.date(text) ?? fractional.date(text) }
}

extension InboxMessage {
    init?(json j: [String: Any]) {
        guard let id = j["id"] as? String else { return nil }
        self.id = id
        title = j["title"] as? String ?? ""
        body = j["body"] as? String ?? ""
        imageURL = (j["image_url"] as? String).flatMap(URL.init(string:))
        deepLink = j["deep_link"] as? String
        data = (JSONValue(any: j["data"] ?? [:]))?.objectValue ?? [:]
        messageId = j["message_id"] as? String
        createdAtRaw = j["created_at"] as? String ?? ""
        createdAt = ISODate.parse(createdAtRaw)
        read = j["read"] as? Bool ?? false
    }
}

extension JSONValue {
    var objectValue: [String: JSONValue]? { if case .object(let o) = self { return o } else { return nil } }
}

extension Inbox {
    init(json j: [String: Any]) {
        messages = (j["messages"] as? [[String: Any]] ?? []).compactMap(InboxMessage.init(json:))
        unread = (j["unread"] as? Int) ?? 0
        more = (j["more"] as? Bool) ?? false
    }
}

extension MemberCard {
    init(json j: [String: Any]) {
        firstName = j["first_name"] as? String
        pointsBalance = (j["points_balance"] as? Int) ?? 0
        pointsValue = j["points_value"] as? String
        currency = j["currency"] as? String ?? ""
        pointsExpiringSoon = j["points_expiring_soon"] as? Int
        tierName = (j["tier"] as? [String: Any])?["name"] as? String
        let card = j["member_card"] as? [String: Any]
        memberCode = card?["code"] as? String
        if let q = card?["qr"] as? [String: Any], let token = q["token"] as? String {
            qr = QR(
                payload: token,
                expiresAt: (q["expires_at"] as? String).flatMap(ISODate.parse),
                refreshAfter: (q["refresh_after"] as? String).flatMap(ISODate.parse))
        } else { qr = nil }
        rewards = (j["rewards"] as? [Any] ?? []).compactMap { JSONValue(any: $0) }
        vouchers = (j["vouchers"] as? [Any] ?? []).compactMap { JSONValue(any: $0) }
        sessionExpiresAt = (j["session_expires_at"] as? String).flatMap(ISODate.parse)
    }
}
