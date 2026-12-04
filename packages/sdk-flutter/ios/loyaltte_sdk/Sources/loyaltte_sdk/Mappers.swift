import Foundation
import LoyaltteSDK

private let isoFormatter: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
}()

func iso(_ date: Date?) -> String? { date.map { isoFormatter.string(from: $0) } }

/// A decoded JSON value as the plain Foundation value Pigeon can send.
func plain(_ value: JSONValue) -> Any? {
    switch value {
    case .null: return nil
    case .bool(let v): return v
    case .number(let v): return v.rounded() == v && abs(v) < 9e15 ? Int64(v) : v
    case .string(let v): return v
    case .array(let v): return v.map { plain($0) }
    case .object(let v): return v.mapValues { plain($0) }
    }
}

func plainRecords(_ values: [JSONValue]) -> [[String: Any?]] {
    values.map { v in
        if case .object(let o) = v { return o.mapValues { plain($0) } }
        return ["value": plain(v)]
    }
}

func wire(_ r: IdentifyResult) -> WireIdentifyResult {
    WireIdentifyResult(signedIn: r.isSignedIn, firstName: r.firstName, sessionExpiresAt: iso(r.sessionExpiresAt))
}

func wire(_ n: LoyaltteNotification) -> WireNotification {
    WireNotification(
        messageId: n.messageId, deepLink: SafeLink.link(n.deepLink), imageUrl: SafeLink.image(n.imageURL?.absoluteString),
        buttons: n.buttons.map { WireNotificationButton(id: $0.id, label: $0.label, deepLink: SafeLink.link($0.deepLink) ?? "") },
        silent: n.isSilent, data: n.data)
}

func wire(_ i: Inbox) -> WireInbox {
    WireInbox(
        messages: i.messages.map { m in
            WireInboxMessage(
                id: m.id, title: m.title, body: m.body, imageUrl: SafeLink.image(m.imageURL?.absoluteString), deepLink: SafeLink.link(m.deepLink),
                data: m.data.mapValues { plain($0) }, messageId: m.messageId, createdAt: iso(m.createdAt), read: m.read)
        },
        unread: Int64(i.unread), more: i.more, nextPageCursor: i.nextPageCursor)
}

func wire(_ m: MemberCard) -> WireMember {
    WireMember(
        firstName: m.firstName, pointsBalance: Int64(m.pointsBalance), pointsValue: m.pointsValue, currency: m.currency,
        pointsExpiringSoon: m.pointsExpiringSoon.map { Int64($0) }, tierName: m.tierName, memberCode: m.memberCode,
        qrPayload: m.qrPayload, qrExpiresAt: iso(m.qr?.expiresAt), qrRefreshAfter: iso(m.qr?.refreshAfter),
        rewards: plainRecords(m.rewards), vouchers: plainRecords(m.vouchers), sessionExpiresAt: iso(m.sessionExpiresAt))
}

func wire(_ c: ConsentResult) -> WireConsent {
    WireConsent(
        pushOptedOut: c.pushOptedOut, pushReachable: c.pushReachable,
        channels: c.channels.map { WireChannelConsent(channel: $0.channel, subscribed: $0.subscribed, status: $0.status) })
}

func wireReason(_ r: LoyaltteStopReason) -> String { r.rawValue }

func permission(_ wire: String?) -> PushPermission? { wire.flatMap(PushPermission.init(rawValue:)) }

/// APNs hands the token over as lower-case hex; the core wants it back as `Data`.
func tokenData(hex: String) -> Data? {
    guard hex.count % 2 == 0, !hex.isEmpty else { return nil }
    var data = Data(capacity: hex.count / 2)
    var index = hex.startIndex
    while index < hex.endIndex {
        let next = hex.index(index, offsetBy: 2)
        guard let byte = UInt8(hex[index..<next], radix: 16) else { return nil }
        data.append(byte)
        index = next
    }
    return data
}
