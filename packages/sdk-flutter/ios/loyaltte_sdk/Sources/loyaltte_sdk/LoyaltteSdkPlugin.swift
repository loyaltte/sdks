import Flutter
import LoyaltteSDK
import UIKit

/// Flutter plugin entry point: a thin bridge over the Loyaltte iOS core (`LoyaltteSDK`).
public class LoyaltteSdkPlugin: NSObject, FlutterPlugin, LoyaltteHostApi, LoyaltteDelegate {
    private let events = SinkHolder()
    private var eventsHandler: EventsStreamHandler?

    public static func register(with registrar: FlutterPluginRegistrar) {
        let instance = LoyaltteSdkPlugin()
        LoyaltteHostApiSetup.setUp(binaryMessenger: registrar.messenger(), api: instance)
        EventsStreamHandler.register(with: registrar.messenger(), streamHandler: instance.events)
        registrar.addApplicationDelegate(instance)
    }

    // MARK: setup

    func start(config: WireConfig) throws {
        guard let url = URL(string: config.baseUrl) else {
            throw PigeonError(code: "INVALID_CONFIGURATION", message: "baseUrl is not a valid address.", details: ["nativeCode": "INVALID_CONFIGURATION"])
        }
        var options = LoyaltteOptions()
        options.appGroup = config.iosAppGroup
        options.keychainAccessGroup = config.iosKeychainAccessGroup
        do {
            #if DEBUG
            let debug = config.debug
            #else
            let debug = false // verbose native logs are for debug builds only
            #endif
            try Loyaltte.configure(publishableKey: config.publishableKey, baseURL: url, debug: debug, delegate: self, options: options)
        } catch let e as LoyaltteError {
            throw flutterError(e)
        }
    }

    func status(refresh: Bool) async throws -> WireStatus {
        try await guarded {
            let s = refresh ? try await Loyaltte.refreshConfig() : Loyaltte.config
            return WireStatus(
                platform: "ios", sdkVersion: Loyaltte.sdkVersion, installId: Loyaltte.installId, signedIn: Loyaltte.isSignedIn,
                optedOut: Loyaltte.isOptedOut, supported: s?.isSupported, minSupportedVersion: s?.minSupportedVersion,
                features: s?.features ?? [:])
        }
    }

    // MARK: identity and events

    func identify(customerId: String, signature: String, timestamp: Int64) async throws -> WireIdentifyResult {
        try await guarded { wire(try await Loyaltte.identify(customerId: customerId, signature: signature, timestamp: Int(timestamp))) }
    }

    func signOut() async throws { await Loyaltte.signOut() }

    func track(name: String, properties: [String: Any?]) async throws {
        Loyaltte.track(name, properties: properties.compactMapValues { $0 })
    }

    func flush() async throws { await Loyaltte.flush() }

    // MARK: push

    func registerPush(token: String?, provider: String, permission wirePermission: String?) async throws {
        guard provider == "apns" else {
            throw PigeonError(code: BridgeCode.unsupported, message: "iOS registers APNs tokens, not \"\(provider)\".", details: ["nativeCode": BridgeCode.unsupported])
        }
        if let token {
            guard let data = tokenData(hex: token) else {
                throw PigeonError(code: "INVALID_ARGUMENT", message: "The APNs token must be hex.", details: ["nativeCode": "INVALID_ARGUMENT"])
            }
            Loyaltte.setPushToken(data, permission: permission(wirePermission))
            // A registration the server has to make afresh would otherwise come up opted in: say "no pushes" again.
            if Loyaltte.isOptedOut { await Loyaltte.setPushEnabled(false) }
        } else {
            // No token given: ask iOS for it. It arrives in didRegisterForRemoteNotificationsWithDeviceToken (below).
            await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    func unregisterPush() async throws { Loyaltte.unregisterPush() }

    func refreshPushPermission() async throws { await Loyaltte.refreshPushPermission() }

    func setPushEnabled(enabled: Bool) async throws { await Loyaltte.setPushEnabled(enabled) }

    func parseNotification(data: [String: String]) async throws -> WireNotification? {
        Loyaltte.parseNotification(data).map { wire($0) }
    }

    func handleNotification(kind: String, data: [String: String]) async throws -> WireNotification? {
        try await guarded {
            switch kind {
            case "delivered": return try await Loyaltte.handleNotificationReceived(data).map { wire($0) }
            case "dismissed": return try await Loyaltte.handleNotificationDismissed(data).map { wire($0) }
            default: throw PigeonError(code: "INVALID_ARGUMENT", message: "Unknown receipt kind.", details: ["nativeCode": "INVALID_ARGUMENT"])
            }
        }
    }

    func handleNotificationOpen(data: [String: String], action: String?) async throws -> String? {
        try await guarded { try await Loyaltte.handleNotificationOpen(data, action: action) } // already https / own-scheme only
    }

    // MARK: inbox, card, consent

    func getInbox(before: String?) async throws -> WireInbox { try await guarded { wire(try await Loyaltte.inbox(before: before)) } }

    func markRead(ids: [String]?) async throws -> Int64 {
        try await guarded {
            if let ids { return Int64(try await Loyaltte.markRead(ids)) }
            return Int64(try await Loyaltte.markAllRead())
        }
    }

    func deleteMessages(ids: [String]?) async throws -> Int64 {
        try await guarded {
            if let ids { return Int64(try await Loyaltte.delete(ids)) }
            return Int64(try await Loyaltte.deleteAll())
        }
    }

    func getMember() async throws -> WireMember { try await guarded { wire(try await Loyaltte.member()) } }

    func consent() async throws -> WireConsent { try await guarded { wire(try await Loyaltte.consent()) } }

    func setChannelConsent(channels: [String: Bool]) async throws -> WireConsent {
        try await guarded {
            var typed: [ConsentChannel: Bool] = [:]
            for (k, v) in channels {
                guard let c = ConsentChannel(rawValue: k) else {
                    throw PigeonError(code: "INVALID_ARGUMENT", message: "Unknown channel \"\(k)\".", details: ["nativeCode": "INVALID_ARGUMENT"])
                }
                typed[c] = v
            }
            return wire(try await Loyaltte.setChannelConsent(typed))
        }
    }

    func optOut() async throws { await Loyaltte.optOut() }
    func optIn() async throws { await Loyaltte.optIn() }

    // MARK: LoyaltteDelegate -> Dart events

    public func loyaltte(didFail error: LoyaltteError) {
        let m = mapError(error)
        events.send(WireEvent(kind: "error", error: WireError(
            code: m.code, message: error.errorDescription ?? m.code, nativeCode: m.nativeCode,
            status: m.status.map { Int64($0) }, serverCode: m.serverCode)))
    }

    public func loyaltte(pausedStateChanged reason: LoyaltteStopReason, isPaused: Bool) {
        events.send(WireEvent(kind: "paused", reason: wireReason(reason), paused: isPaused))
    }

    public func loyaltteSessionEnded() { events.send(WireEvent(kind: "sessionEnded")) }

    public func loyaltte(unsupportedVersion minimum: String?) {
        events.send(WireEvent(kind: "unsupportedVersion", minSupportedVersion: minimum))
    }

    // MARK: APNs token (registered through registerPush(token: null))

    public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Loyaltte.setPushToken(deviceToken)
        if Loyaltte.isOptedOut { Task { await Loyaltte.setPushEnabled(false) } }
    }
}

/// Holds the Dart event sink; events that arrive while nobody listens are dropped (the core keeps its own state).
final class SinkHolder: EventsStreamHandler {
    private var sink: PigeonEventSink<WireEvent>?

    override func onListen(withArguments arguments: Any?, sink: PigeonEventSink<WireEvent>) { self.sink = sink }
    override func onCancel(withArguments arguments: Any?) { sink = nil }

    func send(_ event: WireEvent) {
        DispatchQueue.main.async { [weak self] in self?.sink?.success(event) }
    }
}
