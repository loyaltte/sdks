// Loyaltte SDK for iOS (Swift). D-321: one API, one contract, the same shape on every platform.
//
//   try Loyaltte.configure(publishableKey: "lak_…", baseURL: URL(string: "https://api.loyaltte.com")!)
//   Loyaltte.track("product_viewed", properties: ["sku": "K-1029"])
//   try await Loyaltte.identify(customerId: id, signature: sig, timestamp: ts)   // signed by YOUR server
//   let card = try await Loyaltte.member()
//
// Everything below is a thin layer over `LoyaltteCore` (Core/): the offline queue, batching, retry, the Keychain.

import Foundation
#if canImport(UIKit) && !os(watchOS)
import UIKit
#endif
#if canImport(UserNotifications)
import UserNotifications
#endif

/// The app-wide SDK. Configure once at launch, then call it from anywhere, on any thread.
///
/// Not available in app extensions: a Notification Service Extension uses `LoyaltteNotificationServiceExtension`.
@available(iOSApplicationExtension, unavailable)
public enum Loyaltte {
    // MARK: state

    private final class Shared: @unchecked Sendable {
        let lock = NSLock()
        var core: LoyaltteCore?
        weak var delegate: LoyaltteDelegate?
        var observers: [NSObjectProtocol] = []
        var monitor: NetworkMonitoring?
        var logger: SDKLogger?
        var level: LoyaltteLogLevel = .off
        #if canImport(UserNotifications)
        var notificationDelegate: AnyObject?
        #endif
    }

    private static let shared = Shared()

    private static func currentCore() -> LoyaltteCore? {
        shared.lock.lock(); defer { shared.lock.unlock() }
        return shared.core
    }

    private static func requireCore() throws -> LoyaltteCore {
        guard let core = currentCore() else { throw LoyaltteError.notConfigured }
        return core
    }

    /// The SDK's version, as sent in `X-Loyaltte-SDK`.
    public static var sdkVersion: String { LoyalttteVersion.current }

    /// Told about failures, pauses and an ended session. Held weakly. Called on the main queue.
    public static var delegate: LoyaltteDelegate? {
        get { shared.lock.lock(); defer { shared.lock.unlock() }; return shared.delegate }
        set { shared.lock.lock(); shared.delegate = newValue; shared.lock.unlock() }
    }

    /// Debug logging, off by default. Logs never contain the key, a session, the install secret or event properties.
    public static var logLevel: LoyaltteLogLevel {
        get { shared.lock.lock(); defer { shared.lock.unlock() }; return shared.level }
        set { shared.lock.lock(); shared.level = newValue; let l = shared.logger; shared.lock.unlock(); l?.setLevel(newValue) }
    }

    /// This install's id: what your server needs to make the signature for `identify` (the signature is bound to it).
    /// nil until `configure` has been called.
    public static var installId: String? { currentCore()?.installIdBox.value }

    // MARK: configure

    /// Starts the SDK. Call it once, early (`application(_:didFinishLaunchingWithOptions:)` or your `App.init`).
    /// It returns at once; reading the config and sending what is queued happen in the background.
    ///
    /// - Parameters:
    ///   - publishableKey: the `lak_…` key from Settings › App push ("Publishable (for apps and websites)"). It is
    ///     safe to ship in the app. A secret key (`lyt_…`) is refused: it must never be inside an app.
    ///   - baseURL: your Loyaltte API address without `/api/v1`. Must be `https`.
    public static func configure(
        publishableKey: String, baseURL: URL, debug: Bool = false, logger: (@Sendable (String) -> Void)? = nil,
        delegate: LoyaltteDelegate? = nil, options: LoyaltteOptions = LoyaltteOptions()
    ) throws {
        let url = try validate(publishableKey: publishableKey, baseURL: baseURL)
        if let delegate { self.delegate = delegate }
        var options = options
        if debug, options.logLevel == .off { options.logLevel = .debug }
        if let logger, options.logHandler == nil { options.logHandler = { _, line in logger(line) } }
        let log = SDKLogger(level: options.logLevel == .off ? logLevel : options.logLevel, handler: options.logHandler)
        logLevel = log.currentLevel
        let files = FileStore(directory: FileStore.defaultDirectory(appGroup: options.appGroup), log: log)
        let monitor = PathMonitor()
        #if canImport(UIKit) && !os(watchOS)
        let background: BackgroundRunning = UIKitBackgroundRunner()
        let v = ProcessInfo.processInfo.operatingSystemVersion
        let osVersion = "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)"
        #else
        let background: BackgroundRunning = ImmediateRunner()
        let v = ProcessInfo.processInfo.operatingSystemVersion
        let osVersion = "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)"
        #endif
        let settings = CoreSettings(
            publishableKey: publishableKey, baseURL: url, sdkIdentifier: LoyalttteVersion.identifier,
            appVersion: options.appVersion ?? (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String),
            osVersion: osVersion, locale: Locale.current.identifier)
        let deps = CoreDependencies(
            transport: URLSessionTransport(), clock: SystemClock(), random: SystemRandom(),
            secrets: KeychainSecretStore(accessGroup: options.keychainAccessGroup), files: files, network: monitor,
            permission: SystemPermission(), background: background, log: log)
        install(settings: settings, deps: deps, monitor: monitor, observesLifecycle: options.observesAppLifecycle, log: log)
    }

    /// Checks the key and the address before anything is built from them.
    static func validate(publishableKey: String, baseURL: URL) throws -> URL {
        if publishableKey.hasPrefix("lyt_") {
            throw LoyaltteError.invalidConfiguration("That is a secret key. Never put it in an app: use the publishable key (lak_…) from Settings › App push.")
        }
        guard publishableKey.hasPrefix("lak_"), publishableKey.count >= 8, publishableKey.count <= 128,
            publishableKey.range(of: "^[A-Za-z0-9_\\-]+$", options: .regularExpression) != nil
        else { throw LoyaltteError.invalidConfiguration("The publishable key starts with lak_ (Settings › App push).") }
        guard var parts = URLComponents(url: baseURL, resolvingAgainstBaseURL: false), let host = parts.host, !host.isEmpty else {
            throw LoyaltteError.invalidConfiguration("baseURL is your Loyaltte API address, like https://api.loyaltte.com.")
        }
        let scheme = parts.scheme?.lowercased()
        if scheme != "https" {
            #if DEBUG
            let loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].contains(host.lowercased())
            if !(scheme == "http" && loopback) {
                throw LoyaltteError.invalidConfiguration("baseURL must be https (plain http is accepted only for localhost in debug builds).")
            }
            #else
            throw LoyaltteError.invalidConfiguration("baseURL must be https.")
            #endif
        }
        parts.query = nil
        parts.fragment = nil
        parts.user = nil
        parts.password = nil
        while parts.path.hasSuffix("/") { parts.path.removeLast() }
        guard let clean = parts.url else { throw LoyaltteError.invalidConfiguration("baseURL is not a valid address.") }
        return clean
    }

    /// Wires a core in as the shared one (also how the tests start the SDK with fakes).
    static func install(settings: CoreSettings, deps: CoreDependencies, monitor: NetworkMonitoring, observesLifecycle: Bool, log: SDKLogger) {
        let sink: @Sendable (CoreEvent) -> Void = { event in
            DispatchQueue.main.async {
                guard let d = Loyaltte.delegate else { return }
                switch event {
                case .failed(let e): d.loyaltte(didFail: e)
                case .paused(let r): d.loyaltte(pausedStateChanged: r, isPaused: true)
                case .resumed(let r): d.loyaltte(pausedStateChanged: r, isPaused: false)
                case .sessionEnded: d.loyaltteSessionEnded()
                case .unsupported(let m): d.loyaltte(unsupportedVersion: m)
                }
            }
        }
        let core = LoyaltteCore(settings: settings, deps: deps, sink: sink)
        shared.lock.lock()
        let previous = shared.core
        shared.observers.forEach(NotificationCenter.default.removeObserver)
        shared.observers = []
        shared.core = core
        shared.monitor = monitor
        shared.logger = log
        shared.lock.unlock()
        if let previous { Task { await previous.shutdown() } }
        monitor.onRegained { Task { await core.networkRegained() } }
        #if canImport(UIKit) && !os(watchOS)
        if observesLifecycle {
            let center = NotificationCenter.default
            let background = center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
                core.appDidEnterBackground()
            }
            let foreground = center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
                Task { await core.appWillEnterForeground() }
            }
            shared.lock.lock(); shared.observers = [background, foreground]; shared.lock.unlock()
        }
        #endif
        Task { await core.start() }
    }

    // MARK: identity

    /// Signs a customer in. `signature` and `timestamp` come from YOUR server, which signs
    /// `"<customerId>:<timestamp>:<installId>"` with the identify secret (HMAC-SHA256, hex): the app never holds the
    /// secret and never says on its own who the customer is. Get `installId` from `Loyaltte.installId` and send it
    /// to your server when it asks for the signature. Returns `.notMember` for someone not in the programme.
    @discardableResult
    public static func identify(customerId: String, signature: String, timestamp: Int) async throws -> IdentifyResult {
        try await requireCore().identify(customerId: customerId, signature: signature, timestamp: timestamp)
    }

    public static func identify(
        customerId: String, signature: String, timestamp: Int,
        completion: @escaping (Result<IdentifyResult, LoyaltteError>) -> Void
    ) {
        bridge(completion) { try await identify(customerId: customerId, signature: signature, timestamp: timestamp) }
    }

    /// Ends the session and unties this install from the customer. The device forgets at once, even offline; the
    /// server is told as soon as it can be reached.
    public static func signOut() async {
        await currentCore()?.signOut()
    }

    public static func signOut(completion: (() -> Void)? = nil) {
        finishing(completion) { await signOut() }
    }

    /// Whether a customer is signed in on this install.
    public static var isSignedIn: Bool { currentCore()?.signedInBox.value ?? false }

    // MARK: events

    /// Queues an event. Never blocks, never throws. Sent in batches (size and interval from the server's config),
    /// kept on disk while offline, delivered once even if a reply is lost.
    ///
    /// - Parameters:
    ///   - name: lower-case letters, digits and `_`, starting with a letter. Names Loyaltte writes itself (`push_*`,
    ///     `app_signed_in`, `app_uninstalled`, `web.*`) are refused.
    ///   - properties: simple values. Keys that hold personal data (email, phone, mobile, name, address, password,
    ///     token) are dropped here, as the server drops them.
    public static func track(_ name: String, properties: [String: Any] = [:]) {
        currentCore()?.track(name, properties: properties)
    }

    /// Sends what is queued now, with retries. Returns when the queue is empty or sending stopped (offline, server down).
    public static func flush() async { await currentCore()?.flush() }

    public static func flush(completion: (() -> Void)? = nil) {
        finishing(completion) { await flush() }
    }

    // MARK: push

    /// Hand over the APNs token from `application(_:didRegisterForRemoteNotificationsWithDeviceToken:)`.
    /// Safe to call on every launch: an unchanged token sends nothing. `permission` defaults to what the system reports.
    public static func setPushToken(_ deviceToken: Data, permission: PushPermission? = nil) {
        guard let core = currentCore() else { return }
        let hex = hexString(deviceToken)
        Task { await core.setPushToken(hex: hex, permission: permission) }
    }

    /// Tell Loyaltte the notification permission changed (after the system prompt, or in Settings).
    public static func setPushPermission(_ permission: PushPermission) {
        guard let core = currentCore() else { return }
        Task { await core.setPushPermission(permission) }
    }

    /// This install stops receiving pushes and its token is removed from Loyaltte (for example on logout when the
    /// app should stop notifying the phone altogether).
    public static func unregisterPush() {
        guard let core = currentCore() else { return }
        Task { await core.clearPushToken() }
    }

    /// Tell Loyaltte what the system now says about notifications (call after the permission dialog; the SDK also
    /// does it when the app comes to the foreground).
    public static func refreshPushPermission() async {
        guard let core = currentCore() else { return }
        await core.setPushPermission(await deps(core).permission.current())
    }

    private static func deps(_ core: LoyaltteCore) -> CoreDependencies { core.deps }

    /// Whether a push payload (`userInfo`) came from Loyaltte.
    public static func isLoyaltteMessage(_ userInfo: [AnyHashable: Any]) -> Bool { LoyaltteNotification(userInfo: userInfo) != nil }

    /// Just the fields of a Loyaltte push; nil for any other push.
    public static func parseNotification(_ userInfo: [AnyHashable: Any]) -> LoyaltteNotification? { LoyaltteNotification(userInfo: userInfo) }

    /// Call when a Loyaltte push arrives (foreground, or in `didReceiveRemoteNotification`). Returns nil if the push
    /// is not from Loyaltte. The `delivered` receipt is kept until the server has it.
    @discardableResult
    public static func handleNotificationReceived(_ userInfo: [AnyHashable: Any]) async throws -> LoyaltteNotification? {
        try await receipt(.delivered, userInfo, action: nil)
    }

    /// Call when the customer taps a push (or one of its buttons: `action` is the action identifier `b1`…`b3`).
    /// Returns where to go: the tapped button's link, else the push's own, only if it is `https` or uses one of your
    /// app's own URL schemes (anything else is refused: nil).
    @discardableResult
    public static func handleNotificationOpen(_ userInfo: [AnyHashable: Any], action: String? = nil) async throws -> String? {
        try await receipt(.opened, userInfo, action: action)?.safeDestination(forAction: action)
    }

    @discardableResult
    public static func handleNotificationDismissed(_ userInfo: [AnyHashable: Any]) async throws -> LoyaltteNotification? {
        try await receipt(.dismissed, userInfo, action: nil)
    }

    private static func receipt(_ kind: ReceiptKind, _ userInfo: [AnyHashable: Any], action: String?) async throws -> LoyaltteNotification? {
        let core = try requireCore()
        guard let n = LoyaltteNotification(userInfo: userInfo) else { return nil }
        await core.recordReceipt(kind: kind.rawValue, messageId: n.messageId, action: action)
        return n
    }

    #if canImport(UserNotifications)
    /// Makes Loyaltte the notification center's delegate (receipts for delivered, opened and dismissed, and where a
    /// tap should go). `UNUserNotificationCenter` holds its delegate weakly: the SDK keeps this one alive.
    @discardableResult
    public static func installNotificationHandling(
        forwardingTo existing: UNUserNotificationCenterDelegate? = nil,
        onOpen: LoyaltteNotificationCenterDelegate.OpenHandler? = nil
    ) -> LoyaltteNotificationCenterDelegate {
        let delegate = LoyaltteNotificationCenterDelegate(forwardingTo: existing ?? UNUserNotificationCenter.current().delegate, onOpen: onOpen)
        shared.lock.lock(); shared.notificationDelegate = delegate; shared.lock.unlock()
        UNUserNotificationCenter.current().delegate = delegate
        return delegate
    }
    #endif

    // MARK: inbox and member card

    /// The signed-in customer's inbox, newest first. Pass `nextPageCursor` of the last page as `before` for more.
    public static func inbox(before: String? = nil) async throws -> Inbox {
        try await requireCore().inbox(before: before)
    }

    public static func inbox(before: String? = nil, completion: @escaping (Result<Inbox, LoyaltteError>) -> Void) {
        bridge(completion) { try await inbox(before: before) }
    }

    /// Marks messages read. Returns how many changed.
    @discardableResult
    public static func markRead(_ ids: [String]) async throws -> Int { try await requireCore().markRead(ids: ids) }

    @discardableResult
    public static func markAllRead() async throws -> Int { try await requireCore().markRead(ids: nil) }

    @discardableResult
    public static func delete(_ ids: [String]) async throws -> Int { try await requireCore().deleteMessages(ids: ids) }

    @discardableResult
    public static func deleteAll() async throws -> Int { try await requireCore().deleteMessages(ids: nil) }

    public static func markRead(_ ids: [String], completion: @escaping (Result<Int, LoyaltteError>) -> Void) {
        bridge(completion) { try await markRead(ids) }
    }

    public static func delete(_ ids: [String], completion: @escaping (Result<Int, LoyaltteError>) -> Void) {
        bridge(completion) { try await delete(ids) }
    }

    /// The member card: points, tier, member code and the QR payload. The QR rotates: ask again after `qr.refreshAfter`.
    public static func member() async throws -> MemberCard { try await requireCore().member() }

    public static func member(completion: @escaping (Result<MemberCard, LoyaltteError>) -> Void) {
        bridge(completion) { try await member() }
    }

    // MARK: consent and opt-out

    /// This install's push state (opted out? reachable?) and, when a customer is signed in, their yes/no per channel.
    public static func consent() async throws -> ConsentResult { try await requireCore().consent() }

    public static func consent(completion: @escaping (Result<ConsentResult, LoyaltteError>) -> Void) {
        bridge(completion) { try await consent() }
    }

    /// The signed-in customer's own choice per channel (sms, whatsapp, email). Online; needs `identify`.
    @discardableResult
    public static func setChannelConsent(_ channels: [ConsentChannel: Bool]) async throws -> ConsentResult {
        try await requireCore().setChannelConsent(channels)
    }

    public static func setChannelConsent(_ channels: [ConsentChannel: Bool], completion: @escaping (Result<ConsentResult, LoyaltteError>) -> Void) {
        bridge(completion) { try await setChannelConsent(channels) }
    }

    /// Pushes to this install on or off. Works offline: kept, sent when possible.
    public static func setPushEnabled(_ enabled: Bool) async { await currentCore()?.setPushConsent(enabled) }

    /// Whether `optOut()` is in force.
    public static var isOptedOut: Bool { !(currentCore()?.trackingEnabled.value ?? true) }

    /// The customer opts out of Loyaltte on this install: pushes stop, no more events are collected, queued events are
    /// deleted. `optIn()` undoes it. Works offline (the server is told when it can be).
    public static func optOut() async { await currentCore()?.optOut() }
    public static func optIn() async { await currentCore()?.optIn() }
    public static func optOut(completion: (() -> Void)? = nil) { finishing(completion) { await optOut() } }
    public static func optIn(completion: (() -> Void)? = nil) { finishing(completion) { await optIn() } }

    // MARK: config

    /// What the server last said about this SDK: supported version, features.
    public static var config: SDKStatus? { currentCore()?.configBox.value }

    /// Reads the server's config now. It is also read at start and at most once an hour afterwards.
    @discardableResult
    public static func refreshConfig() async throws -> SDKStatus { try await requireCore().refreshConfig() }

    public static func refreshConfig(completion: @escaping (Result<SDKStatus, LoyaltteError>) -> Void) {
        bridge(completion) { try await refreshConfig() }
    }

    // MARK: completion bridge

    /// Runs `work`, then calls `completion` on the main queue.
    private static func finishing(_ completion: (() -> Void)?, _ work: @escaping @Sendable () async -> Void) {
        let done = UncheckedSendable(completion)
        Task {
            await work()
            DispatchQueue.main.async { done.value?() }
        }
    }

    private static func bridge<T: Sendable>(
        _ completion: @escaping (Result<T, LoyaltteError>) -> Void, _ work: @escaping @Sendable () async throws -> T
    ) {
        let done = UncheckedSendable(completion)
        Task {
            let result: Result<T, LoyaltteError>
            do { result = .success(try await work()) }
            catch let e as LoyaltteError { result = .failure(e) }
            catch { result = .failure(.network(error.localizedDescription)) }
            DispatchQueue.main.async { done.value(result) }
        }
    }
}

/// A value handed across threads on the caller's word (completion closures the app gave us, called once, on main).
struct UncheckedSendable<T>: @unchecked Sendable {
    let value: T
    init(_ value: T) { self.value = value }
}
