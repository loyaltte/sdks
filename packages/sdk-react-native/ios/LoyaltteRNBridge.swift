import Foundation
import LoyaltteSDK

// The iOS half of @loyaltte/sdk-react-native, in two layers:
//
//  * `LoyaltteRNLogic`: all of the bridge's logic on plain Swift types (argument checks, error and result mapping), over a
//    `LoyaltteBackend` so it is unit-tested with a fake. `SDKBackend` is the real one: every call is the SDK's own.
//  * `LoyaltteRNBridge`: the Objective-C facade the TurboModule (LoyaltteModule.mm) calls with completion blocks.
//
// The offline queue, retries, consent and the Keychain live in the LoyaltteSDK core; nothing about the protocol is here.

/// A failure the JS side gets as a rejected promise: `code` is the native error code (the same names as Android's).
struct BridgeFailure: Error, Equatable {
    var code: String
    var message: String
    var status: Int?
    var serverCode: String?

    init(_ code: String, _ message: String, status: Int? = nil, serverCode: String? = nil) {
        self.code = code
        self.message = message
        self.status = status
        self.serverCode = serverCode
    }

    /// Maps the SDK's own error onto the shared code names (iOS says `notConfigured`, Android `NOT_INITIALIZED`).
    init(_ error: Error) {
        guard let e = error as? LoyaltteError else {
            self.init("UNKNOWN", error.localizedDescription)
            return
        }
        let message = e.errorDescription ?? e.code
        switch e {
        case .notConfigured: self.init("NOT_INITIALIZED", message)
        case .invalidConfiguration: self.init("INVALID_CONFIGURATION", message)
        case .noConnection, .network: self.init("NO_CONNECTION", message)
        case .notSignedIn: self.init("NOT_SIGNED_IN", message)
        case .sessionEnded: self.init("SESSION_ENDED", message)
        case .invalidKey: self.init("INVALID_KEY", message)
        case .moduleOff: self.init("MODULE_OFF", message, status: 403, serverCode: "MODULE_OFF")
        case .forbidden: self.init("FORBIDDEN", message, status: 403, serverCode: "FORBIDDEN")
        case .conflict: self.init("CONFLICT", message, status: 409, serverCode: "CONFLICT")
        case .rejected(let status, let code, _):
            self.init(status == 429 ? "RATE_LIMITED" : (status == 400 || status == 422 ? "VALIDATION" : "UNKNOWN"), message, status: status, serverCode: code)
        case .server(let status, let code, _):
            self.init(status == 429 ? "RATE_LIMITED" : "SERVER_ERROR", message, status: status, serverCode: code)
        case .invalidArgument: self.init("INVALID_ARGUMENT", message)
        case .cancelled: self.init("UNKNOWN", message)
        }
    }

    var dictionary: [String: Any] {
        var d: [String: Any] = ["code": code, "message": message]
        if let status { d["status"] = status }
        if let serverCode { d["serverCode"] = serverCode }
        return d
    }
}

/// What the logic needs from the SDK, as a protocol so a test can stand in for it.
protocol LoyaltteBackend: AnyObject {
    func configure(appKey: String, endpoint: String, debug: Bool, appVersion: String?, appGroup: String?, keychainAccessGroup: String?, delegate: LoyaltteDelegate) throws
    var installId: String? { get }
    var isSignedIn: Bool { get }
    var isOptedOut: Bool { get }
    var status: SDKStatus? { get }
    var sdkVersion: String { get }

    func identify(customerId: String, signature: String, timestamp: Int) async throws -> IdentifyResult
    func signOut() async
    func track(_ name: String, properties: [String: Any])
    func flush() async
    func setPushToken(_ token: Data, permission: PushPermission?)
    func unregisterPush()
    func refreshPushPermission() async
    func received(_ userInfo: [AnyHashable: Any]) async throws
    func opened(_ userInfo: [AnyHashable: Any], action: String?) async throws -> String?
    func dismissed(_ userInfo: [AnyHashable: Any]) async throws
    func inbox(before: String?) async throws -> Inbox
    func markRead(_ ids: [String]?) async throws -> Int
    func delete(_ ids: [String]?) async throws -> Int
    func member() async throws -> MemberCard
    func consent() async throws -> ConsentResult
    func setChannelConsent(_ channels: [ConsentChannel: Bool]) async throws -> ConsentResult
    func setPushEnabled(_ enabled: Bool) async
    func optOut() async
    func optIn() async
    func refreshConfig() async throws -> SDKStatus
}

/// The real SDK.
final class SDKBackend: LoyaltteBackend {
    func configure(appKey: String, endpoint: String, debug: Bool, appVersion: String?, appGroup: String?, keychainAccessGroup: String?, delegate: LoyaltteDelegate) throws {
        guard let url = URL(string: endpoint) else { throw LoyaltteError.invalidConfiguration("endpoint is not a URL.") }
        var options = LoyaltteOptions()
        options.appVersion = appVersion
        options.appGroup = appGroup
        options.keychainAccessGroup = keychainAccessGroup
        try Loyaltte.configure(publishableKey: appKey, baseURL: url, debug: debug, delegate: delegate, options: options)
    }
    var installId: String? { Loyaltte.installId }
    var isSignedIn: Bool { Loyaltte.isSignedIn }
    var isOptedOut: Bool { Loyaltte.isOptedOut }
    var status: SDKStatus? { Loyaltte.config }
    var sdkVersion: String { Loyaltte.sdkVersion }

    func identify(customerId: String, signature: String, timestamp: Int) async throws -> IdentifyResult {
        try await Loyaltte.identify(customerId: customerId, signature: signature, timestamp: timestamp)
    }
    func signOut() async { await Loyaltte.signOut() }
    func track(_ name: String, properties: [String: Any]) { Loyaltte.track(name, properties: properties) }
    func flush() async { await Loyaltte.flush() }
    func setPushToken(_ token: Data, permission: PushPermission?) { Loyaltte.setPushToken(token, permission: permission) }
    func unregisterPush() { Loyaltte.unregisterPush() }
    func refreshPushPermission() async { await Loyaltte.refreshPushPermission() }
    func received(_ userInfo: [AnyHashable: Any]) async throws { _ = try await Loyaltte.handleNotificationReceived(userInfo) }
    func opened(_ userInfo: [AnyHashable: Any], action: String?) async throws -> String? {
        try await Loyaltte.handleNotificationOpen(userInfo, action: action)
    }
    func dismissed(_ userInfo: [AnyHashable: Any]) async throws { _ = try await Loyaltte.handleNotificationDismissed(userInfo) }
    func inbox(before: String?) async throws -> Inbox { try await Loyaltte.inbox(before: before) }
    func markRead(_ ids: [String]?) async throws -> Int {
        if let ids { return try await Loyaltte.markRead(ids) }
        return try await Loyaltte.markAllRead()
    }
    func delete(_ ids: [String]?) async throws -> Int {
        if let ids { return try await Loyaltte.delete(ids) }
        return try await Loyaltte.deleteAll()
    }
    func member() async throws -> MemberCard { try await Loyaltte.member() }
    func consent() async throws -> ConsentResult { try await Loyaltte.consent() }
    func setChannelConsent(_ channels: [ConsentChannel: Bool]) async throws -> ConsentResult { try await Loyaltte.setChannelConsent(channels) }
    func setPushEnabled(_ enabled: Bool) async { await Loyaltte.setPushEnabled(enabled) }
    func optOut() async { await Loyaltte.optOut() }
    func optIn() async { await Loyaltte.optIn() }
    func refreshConfig() async throws -> SDKStatus { try await Loyaltte.refreshConfig() }
}

/// Turns the SDK's delegate callbacks into the JS event objects (`type` says which).
final class EventForwarder: LoyaltteDelegate {
    var emit: (([String: Any]) -> Void)?

    func loyaltte(didFail error: LoyaltteError) {
        let f = BridgeFailure(error)
        var event: [String: Any] = ["type": "error", "code": f.code, "message": f.message]
        if let s = f.status { event["status"] = s }
        if let c = f.serverCode { event["serverCode"] = c }
        emit?(event)
    }

    func loyaltte(pausedStateChanged reason: LoyaltteStopReason, isPaused: Bool) {
        let name: String
        switch reason {
        case .invalidKey: name = "INVALID_KEY"
        case .eventsOff: name = "EVENTS_OFF"
        case .pushOff: name = "PUSH_OFF"
        case .optedOut: name = "OPTED_OUT"
        }
        emit?(["type": "paused", "reason": name, "paused": isPaused])
    }

    func loyaltteSessionEnded() { emit?(["type": "sessionEnded"]) }

    func loyaltte(unsupportedVersion minimum: String?) {
        emit?(["type": "unsupportedVersion", "minSupportedVersion": minimum ?? NSNull()])
    }
}

/// All the bridge's logic. Results are dictionaries in the shape the Android bridge also returns.
final class LoyaltteRNLogic {
    static let reachableTimeoutNanoseconds: UInt64 = 4_000_000_000

    let backend: LoyaltteBackend
    let forwarder = EventForwarder()

    init(backend: LoyaltteBackend) { self.backend = backend }

    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static func iso(_ date: Date?) -> Any { date.map { iso.string(from: $0) } ?? NSNull() }

    /// A JSON value as plain Foundation values, the way the JS bridge carries them.
    /// Same policy as the core's `safeDestination`: https, or a URL scheme this app declares. Anything else is dropped.
    static func safeLink(_ link: String?) -> String? {
        guard let link, let scheme = URL(string: link)?.scheme?.lowercased() else { return nil }
        if scheme == "https" { return link }
        let own = (Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]] ?? [])
            .flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }.map { $0.lowercased() }
        return own.contains(scheme) ? link : nil
    }

    static func plain(_ value: JSONValue) -> Any {
        switch value {
        case .null: return NSNull()
        case .bool(let b): return b
        case .number(let n): return n
        case .string(let s): return s
        case .array(let a): return a.map(plain)
        case .object(let o): return o.mapValues(plain)
        }
    }

    // MARK: start-up

    func configure(appKey: String, endpoint: String, debug: Bool, appVersion: String?, appGroup: String?, keychainAccessGroup: String?) throws {
        do {
            try backend.configure(appKey: appKey, endpoint: endpoint, debug: debug, appVersion: appVersion, appGroup: appGroup, keychainAccessGroup: keychainAccessGroup, delegate: forwarder)
        } catch { throw BridgeFailure(error) }
    }

    // MARK: identity

    func installId() throws -> String {
        guard let id = backend.installId else { throw BridgeFailure("NOT_INITIALIZED", "Call Loyaltte.init({ appKey, endpoint }) first.") }
        return id
    }

    func identify(customerId: String, signature: String, timestamp: Double) async throws -> [String: Any] {
        do {
            let r = try await backend.identify(customerId: customerId, signature: signature, timestamp: Int(timestamp))
            return ["status": r.status.rawValue, "firstName": r.firstName ?? NSNull()]
        } catch { throw BridgeFailure(error) }
    }

    func signOut() async { await backend.signOut() }

    // MARK: events

    func track(name: String, properties: [String: Any]) { backend.track(name, properties: properties) }

    func flush() async { await backend.flush() }

    // MARK: push

    /// Lower-case or upper-case hex to bytes; `nil` when it is not hex.
    static func data(fromHex hex: String) -> Data? {
        let chars = Array(hex.utf8)
        guard !chars.isEmpty, chars.count % 2 == 0 else { return nil }
        var bytes = [UInt8]()
        bytes.reserveCapacity(chars.count / 2)
        func nibble(_ c: UInt8) -> UInt8? {
            switch c {
            case 48...57: return c - 48
            case 97...102: return c - 87
            case 65...70: return c - 55
            default: return nil
            }
        }
        var i = 0
        while i < chars.count {
            guard let hi = nibble(chars[i]), let lo = nibble(chars[i + 1]) else { return nil }
            bytes.append(hi << 4 | lo)
            i += 2
        }
        return Data(bytes)
    }

    /// Hands the APNs token (hex) to the core, which keeps and sends the registration itself, then asks, briefly, whether the
    /// install is reachable (`nil`: could not be asked, for example offline; the registration is sent later).
    func registerPush(token: String?, provider: String?, permission: String?) async throws -> [String: Any] {
        switch provider?.lowercased() {
        case nil, "", "apns": break
        case "fcm", "hms":
            throw BridgeFailure("UNSUPPORTED", "Loyaltte: the iOS SDK registers APNs tokens (provider 'apns'). \(provider!) tokens are Android's.")
        default: throw BridgeFailure("INVALID_ARGUMENT", "Loyaltte: unknown push provider '\(provider!)'.")
        }
        let perm: PushPermission?
        if let permission, !permission.isEmpty {
            guard let p = PushPermission(rawValue: permission) else {
                throw BridgeFailure("INVALID_ARGUMENT", "Loyaltte: unknown permission '\(permission)'.")
            }
            perm = p
        } else { perm = nil }
        if let token, !token.isEmpty {
            guard let bytes = Self.data(fromHex: token) else {
                throw BridgeFailure("INVALID_ARGUMENT", "Loyaltte: an APNs token is hex text (the bytes iOS gave you, as lower-case hex).")
            }
            backend.setPushToken(bytes, permission: perm)
        } else {
            backend.unregisterPush()
        }
        let backend = self.backend
        let reachable: Bool? = await withTaskGroup(of: Bool?.self) { group in
            group.addTask {
                await backend.flush()
                return try? await backend.consent().pushReachable
            }
            group.addTask {
                try? await Task.sleep(nanoseconds: Self.reachableTimeoutNanoseconds)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        return [
            "installId": try installId(),
            "reachable": reachable.map { $0 as Any } ?? NSNull(),
            "linked": backend.isSignedIn,
        ]
    }

    func refreshPushPermission() async { await backend.refreshPushPermission() }

    /// Receipts and taps. Returns the (checked) link for `opened`: the core only returns `https` or the app's own scheme.
    func handleNotification(kind: String, data: [AnyHashable: Any], action: String?) async throws -> String? {
        do {
            switch kind {
            case "delivered": try await backend.received(data); return nil
            case "dismissed": try await backend.dismissed(data); return nil
            case "opened":
                let a = (action?.isEmpty ?? true) ? nil : action
                return try await backend.opened(data, action: a)
            default: throw BridgeFailure("INVALID_ARGUMENT", "Loyaltte: unknown notification kind '\(kind)'.")
            }
        } catch let f as BridgeFailure { throw f } catch { throw BridgeFailure(error) }
    }

    // MARK: inbox and member card

    func inbox(before: String?) async throws -> [String: Any] {
        do {
            let page = try await backend.inbox(before: before)
            return [
                "messages": page.messages.map { m -> [String: Any] in
                    [
                        "id": m.id, "title": m.title, "body": m.body,
                        "imageUrl": m.imageURL.flatMap { $0.scheme?.lowercased() == "https" ? $0.absoluteString : nil } ?? NSNull(),
                        "deepLink": Self.safeLink(m.deepLink) ?? NSNull(),
                        "data": m.data.mapValues(Self.plain),
                        "messageId": m.messageId ?? NSNull(),
                        "createdAt": m.createdAtRaw,
                        "read": m.read,
                    ]
                },
                "unread": page.unread,
                "more": page.more,
            ]
        } catch { throw BridgeFailure(error) }
    }

    func markRead(ids: [String]?) async throws -> Int {
        do { return try await backend.markRead(ids) } catch { throw BridgeFailure(error) }
    }

    func deleteMessages(ids: [String]?) async throws -> Int {
        do { return try await backend.delete(ids) } catch { throw BridgeFailure(error) }
    }

    func member() async throws -> [String: Any] {
        do {
            let m = try await backend.member()
            return [
                "firstName": m.firstName ?? NSNull(), "pointsBalance": m.pointsBalance,
                "pointsValue": m.pointsValue ?? NSNull(), "currency": m.currency,
                "pointsExpiringSoon": m.pointsExpiringSoon ?? NSNull(),
                "tier": m.tierName.map { ["name": $0] as [String: Any] } ?? NSNull(),
                "tierName": m.tierName ?? NSNull(),
                "rewards": m.rewards.map(Self.plain), "vouchers": m.vouchers.map(Self.plain),
                "memberCode": m.memberCode ?? NSNull(),
                "qrPayload": m.qr?.payload ?? NSNull(),
                "qrExpiresAt": Self.iso(m.qr?.expiresAt), "qrRefreshAfter": Self.iso(m.qr?.refreshAfter),
                "sessionExpiresAt": Self.iso(m.sessionExpiresAt),
            ]
        } catch { throw BridgeFailure(error) }
    }

    // MARK: consent and opt-out

    private func consentDictionary(_ c: ConsentResult) -> [String: Any] {
        var push: Any = NSNull()
        if let opted = c.pushOptedOut, let reachable = c.pushReachable { push = ["optedOut": opted, "reachable": reachable] }
        return [
            "push": push,
            "channels": c.channels.map { ["channel": $0.channel, "subscribed": $0.subscribed, "status": $0.status] as [String: Any] },
        ]
    }

    func consent() async throws -> [String: Any] {
        do { return consentDictionary(try await backend.consent()) } catch { throw BridgeFailure(error) }
    }

    func setChannelConsent(_ channels: [String: Any]) async throws -> [String: Any] {
        var wanted: [ConsentChannel: Bool] = [:]
        for (name, value) in channels {
            guard let channel = ConsentChannel(rawValue: name) else {
                throw BridgeFailure("INVALID_ARGUMENT", "Loyaltte: channel '\(name)' is not sms, whatsapp or email.")
            }
            guard let yes = value as? Bool else {
                throw BridgeFailure("INVALID_ARGUMENT", "Loyaltte: channel '\(name)' must be true or false.")
            }
            wanted[channel] = yes
        }
        do { return consentDictionary(try await backend.setChannelConsent(wanted)) } catch { throw BridgeFailure(error) }
    }

    func setPushEnabled(_ enabled: Bool) async { await backend.setPushEnabled(enabled) }
    func optOut() async { await backend.optOut() }
    func optIn() async { await backend.optIn() }

    // MARK: status

    func statusDictionary(_ s: SDKStatus?) throws -> [String: Any] {
        [
            "sdkVersion": "ios/\(backend.sdkVersion)", "installId": try installId(),
            "signedIn": backend.isSignedIn, "optedOut": backend.isOptedOut,
            "supported": s?.isSupported.map { $0 as Any } ?? NSNull(),
            "minSupportedVersion": s?.minSupportedVersion ?? NSNull(),
            "features": s?.features ?? [:],
        ]
    }

    func status() throws -> [String: Any] { try statusDictionary(backend.status) }

    func refreshConfig() async throws -> [String: Any] {
        do { return try statusDictionary(try await backend.refreshConfig()) } catch let f as BridgeFailure { throw f } catch { throw BridgeFailure(error) }
    }
}

/// The Objective-C facade the TurboModule calls. Every method answers through a completion block `(result, error)`; `error`
/// is a dictionary with `code`, `message` and, when the server answered, `status` and `serverCode`.
@objc(LoyaltteRNBridge)
public final class LoyaltteRNBridge: NSObject {
    @objc public static let shared = LoyaltteRNBridge()

    private let logic = LoyaltteRNLogic(backend: SDKBackend())

    /// Where the SDK's delegate callbacks go (the module sets it to its event emitter).
    @objc public var emit: (([String: Any]) -> Void)? {
        get { logic.forwarder.emit }
        set { logic.forwarder.emit = newValue }
    }

    public typealias Done = (Any?, [String: Any]?) -> Void

    private func run(_ done: @escaping Done, _ work: @escaping () async throws -> Any?) {
        Task {
            do { done(try await work(), nil) } catch let f as BridgeFailure { done(nil, f.dictionary) } catch {
                done(nil, BridgeFailure(error).dictionary)
            }
        }
    }

    @objc public func configure(appKey: String, endpoint: String, debug: Bool, appVersion: String?, appGroup: String?, keychainAccessGroup: String?, completion: @escaping Done) {
        do {
            try logic.configure(appKey: appKey, endpoint: endpoint, debug: debug, appVersion: appVersion, appGroup: appGroup, keychainAccessGroup: keychainAccessGroup)
            completion(nil, nil)
        } catch let f as BridgeFailure { completion(nil, f.dictionary) } catch { completion(nil, BridgeFailure(error).dictionary) }
    }

    @objc public func installId(completion: @escaping Done) { run(completion) { try self.logic.installId() } }

    @objc public func registerPush(token: String?, provider: String?, permission: String?, completion: @escaping Done) {
        run(completion) { try await self.logic.registerPush(token: token, provider: provider, permission: permission) }
    }

    @objc public func identify(customerId: String, signature: String, timestamp: Double, completion: @escaping Done) {
        run(completion) { try await self.logic.identify(customerId: customerId, signature: signature, timestamp: timestamp) }
    }

    @objc public func signOut(completion: @escaping Done) { run(completion) { await self.logic.signOut(); return nil } }

    @objc public func track(name: String, properties: [String: Any]) { logic.track(name: name, properties: properties) }

    @objc public func flush(completion: @escaping Done) { run(completion) { await self.logic.flush(); return nil } }

    @objc public func handleNotification(kind: String, data: [String: Any], action: String?, completion: @escaping Done) {
        run(completion) { try await self.logic.handleNotification(kind: kind, data: data, action: action) }
    }

    @objc(inboxWithBefore:completion:)
    public func inbox(before: String?, completion: @escaping Done) { run(completion) { try await self.logic.inbox(before: before) } }

    @objc public func markRead(ids: [String]?, completion: @escaping Done) { run(completion) { try await self.logic.markRead(ids: ids) } }

    @objc public func deleteMessages(ids: [String]?, completion: @escaping Done) { run(completion) { try await self.logic.deleteMessages(ids: ids) } }

    @objc public func member(completion: @escaping Done) { run(completion) { try await self.logic.member() } }

    @objc public func consent(completion: @escaping Done) { run(completion) { try await self.logic.consent() } }

    @objc public func setChannelConsent(channels: [String: Any], completion: @escaping Done) {
        run(completion) { try await self.logic.setChannelConsent(channels) }
    }

    @objc public func setPushEnabled(_ enabled: Bool, completion: @escaping Done) {
        run(completion) { await self.logic.setPushEnabled(enabled); return nil }
    }

    @objc public func optOut(completion: @escaping Done) { run(completion) { await self.logic.optOut(); return nil } }

    @objc(optInWithCompletion:)
    public func optIn(completion: @escaping Done) { run(completion) { await self.logic.optIn(); return nil } }

    @objc public func status(completion: @escaping Done) { run(completion) { try self.logic.status() } }

    @objc public func refreshConfig(completion: @escaping Done) { run(completion) { try await self.logic.refreshConfig() } }

    @objc public func refreshPushPermission(completion: @escaping Done) {
        run(completion) { await self.logic.refreshPushPermission(); return nil }
    }

    /// For the app's `AppDelegate`: forward the token iOS gives you, instead of (or as well as) passing it from JS.
    ///
    /// ```swift
    /// func application(_ app: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    ///     LoyaltteRNBridge.didRegisterForRemoteNotifications(withDeviceToken: token)
    /// }
    /// ```
    @objc public static func didRegisterForRemoteNotifications(withDeviceToken token: Data) {
        shared.logic.backend.setPushToken(token, permission: nil)
    }
}
