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

    /// The version of this SDK, as sent on every call in `X-Loyaltte-SDK: ios/<version>`.
    public static var sdkVersion: String { LoyalttteVersion.current }

    /// Told about failures, pauses, an ended session and an unsupported SDK version. Held weakly, so keep your own
    /// reference to it. Every method is called on the main queue. Set it before or after `configure`.
    ///
    /// ```swift
    /// final class Events: LoyaltteDelegate {
    ///     func loyaltteSessionEnded() { /* show sign-in */ }
    /// }
    /// let events = Events()
    /// Loyaltte.delegate = events
    /// ```
    public static var delegate: LoyaltteDelegate? {
        get { shared.lock.lock(); defer { shared.lock.unlock() }; return shared.delegate }
        set { shared.lock.lock(); shared.delegate = newValue; shared.lock.unlock() }
    }

    /// How much the SDK logs. Off by default. Logs carry operation names, ids, counts and status codes, never the
    /// publishable key, a session, the install secret or event properties.
    public static var logLevel: LoyaltteLogLevel {
        get { shared.lock.lock(); defer { shared.lock.unlock() }; return shared.level }
        set { shared.lock.lock(); shared.level = newValue; let l = shared.logger; shared.lock.unlock(); l?.setLevel(newValue) }
    }

    /// This install's id: made once per install (a reinstall or a restored phone makes a new one). Your server needs it to
    /// sign a customer in, because the signature covers it.
    ///
    /// `nil` until `configure` has been called.
    public static var installId: String? { currentCore()?.installIdBox.value }

    // MARK: configure

    /// Starts the SDK. Call it once, early: `application(_:didFinishLaunchingWithOptions:)` or your `App.init`.
    ///
    /// It returns at once. Reading the server's config, registering this install and sending anything queued from last time
    /// happen in the background.
    ///
    /// - Parameters:
    ///   - publishableKey: The `lak_…` key from Settings › App push (shown there as "Publishable (for apps and websites)").
    ///     It is safe to ship inside the app. A secret key (`lyt_…`) is refused.
    ///   - baseURL: Your Loyaltte API address without `/api/v1`, for example `https://api.loyaltte.com`. Must be `https`;
    ///     plain `http` is accepted only for `localhost` in debug builds (the mock server).
    ///   - debug: `true` is the same as `options.logLevel = .debug`.
    ///   - logger: Receives each log line (as well as the system log) when logging is on.
    ///   - delegate: The same as setting ``Loyaltte/delegate``.
    ///   - options: Optional settings: App Group and Keychain group for a Notification Service Extension, the app version
    ///     sent with the push registration, lifecycle observation. See ``LoyaltteOptions``.
    /// - Throws: ``LoyaltteError/invalidConfiguration(_:)`` when the key is a secret key or not a `lak_…` key, or when
    ///   `baseURL` is not a usable `https` address. Nothing is started in that case.
    ///
    /// ```swift
    /// try Loyaltte.configure(
    ///     publishableKey: "lak_…",
    ///     baseURL: URL(string: "https://api.loyaltte.com")!)
    /// ```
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

    /// Signs a customer in.
    ///
    /// The app never says who the customer is: `signature` and `timestamp` come from **your server**, which signs
    /// `"<customerId>:<timestamp>:<installId>"` with the identify secret (hex HMAC-SHA256). Send `Loyaltte/installId` to
    /// your server when it asks for the signature. The signature is valid for 15 minutes and works on this install only.
    ///
    /// Earlier anonymous events from this install become the customer's. The inbox, member card and channel consent need a
    /// signed-in customer. Sign-in is an online call: offline it fails at once and is never queued.
    ///
    /// - Parameters:
    ///   - customerId: Your own customer id (or the customer's mobile number), exactly as your server signed it.
    ///   - signature: The 64-character hex signature your server made.
    ///   - timestamp: The Unix seconds your server signed at.
    /// - Returns: ``IdentifyResult``. `isSignedIn` is `false` (`status == .notMember`) for someone who is not in the programme.
    /// - Throws: ``LoyaltteError/forbidden(_:)`` for a wrong, stale or borrowed signature, ``LoyaltteError/noConnection``,
    ///   ``LoyaltteError/conflict(_:)`` when sign-in is not set up for the account (make an identify secret in Settings ›
    ///   App push) or is busy, ``LoyaltteError/invalidKey``, ``LoyaltteError/notConfigured``.
    ///
    /// ```swift
    /// let install = Loyaltte.installId!
    /// let signed = try await myApi.signLoyaltteIdentity(customerId: "KAV-1029", installId: install) // your server
    /// let result = try await Loyaltte.identify(
    ///     customerId: "KAV-1029", signature: signed.signature, timestamp: signed.timestamp)
    /// ```
    @discardableResult
    public static func identify(customerId: String, signature: String, timestamp: Int) async throws -> IdentifyResult {
        try await requireCore().identify(customerId: customerId, signature: signature, timestamp: timestamp)
    }

    /// `identify(customerId:signature:timestamp:)` with a completion handler, called on the main queue.
    public static func identify(
        customerId: String, signature: String, timestamp: Int,
        completion: @escaping (Result<IdentifyResult, LoyaltteError>) -> Void
    ) {
        bridge(completion) { try await identify(customerId: customerId, signature: signature, timestamp: timestamp) }
    }

    /// Ends the session and unties this install from the customer. The device forgets at once, even offline; the server is
    /// told as soon as it can be reached. Call it when your customer logs out, so the next person on a shared phone is not
    /// attributed to the last one. Does nothing before `configure`.
    ///
    /// ```swift
    /// await Loyaltte.signOut()
    /// ```
    public static func signOut() async {
        await currentCore()?.signOut()
    }

    /// `signOut()` with a completion handler, called on the main queue once the device has forgotten the customer.
    public static func signOut(completion: (() -> Void)? = nil) {
        finishing(completion) { await signOut() }
    }

    /// Whether a customer is signed in on this install (a session exists and has not ended).
    public static var isSignedIn: Bool { currentCore()?.signedInBox.value ?? false }

    // MARK: events

    /// Queues an event. Never blocks and never throws, so call it from anywhere.
    ///
    /// Events are batched (size and interval come from the server), kept on disk while offline (up to 1,000, the oldest
    /// dropped first, none older than seven days), retried with backoff, and delivered once even if a reply is lost. Nothing
    /// is sent while the customer has opted out (``Loyaltte/optOut()``).
    ///
    /// - Parameters:
    ///   - name: Lower-case letters, digits and `_`, starting with a letter. Names Loyaltte writes itself (`push_*`,
    ///     `app_signed_in`, `app_uninstalled`, `web.*`) are refused; the delegate hears about it. Use the same spelling
    ///     everywhere: an account can start only a limited number of brand-new event names a day.
    ///   - properties: Simple values (strings, numbers, booleans, nested dictionaries and arrays of them). Keys that hold
    ///     personal data (`email`, `phone`, `mobile`, `name`, `address`, `password`, `token`, at any depth) are dropped on
    ///     the device, exactly as the server drops them. Up to 4 KB per event.
    ///
    /// ```swift
    /// Loyaltte.track("product_viewed", properties: ["sku": "K-1029", "price": 499.5])
    /// ```
    public static func track(_ name: String, properties: [String: Any] = [:]) {
        currentCore()?.track(name, properties: properties)
    }

    /// Sends what is queued now, with retries. Returns when the queue is empty or sending stopped (offline, server down,
    /// backing off). Events that could not be sent stay queued. You rarely need it: the SDK also flushes in batches, when
    /// the app goes to the background and when the connection comes back.
    ///
    /// ```swift
    /// await Loyaltte.flush()
    /// ```
    public static func flush() async { await currentCore()?.flush() }

    /// `flush()` with a completion handler, called on the main queue.
    public static func flush(completion: (() -> Void)? = nil) {
        finishing(completion) { await flush() }
    }

    // MARK: push

    /// Hands over the APNs token. Call it from `application(_:didRegisterForRemoteNotificationsWithDeviceToken:)`; it is safe
    /// on every launch because an unchanged token sends nothing.
    ///
    /// - Parameters:
    ///   - deviceToken: The `Data` iOS gave you. The SDK sends it to Loyaltte as lower-case hex.
    ///   - permission: What notifications are allowed. Defaults to what the system reports; pass it when you already know.
    ///
    /// ```swift
    /// func application(_ app: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    ///     Loyaltte.setPushToken(token)
    /// }
    /// ```
    public static func setPushToken(_ deviceToken: Data, permission: PushPermission? = nil) {
        guard let core = currentCore() else { return }
        let hex = hexString(deviceToken)
        Task { await core.setPushToken(hex: hex, permission: permission) }
    }

    /// Tells Loyaltte the notification permission changed (after the system prompt, or in Settings), so it knows whether this
    /// phone can be reached.
    ///
    /// - Parameter permission: The new permission.
    public static func setPushPermission(_ permission: PushPermission) {
        guard let core = currentCore() else { return }
        Task { await core.setPushPermission(permission) }
    }

    /// Removes this install's push token from Loyaltte: the server stops sending to it. Use it when the app should stop
    /// notifying this phone altogether. (To stop pushes but keep the install, use ``Loyaltte/setPushEnabled(_:)``.)
    public static func unregisterPush() {
        guard let core = currentCore() else { return }
        Task { await core.clearPushToken() }
    }

    /// Tells Loyaltte what the system now says about notifications. Call it after the permission dialog; the SDK also does it
    /// whenever the app comes to the foreground.
    public static func refreshPushPermission() async {
        guard let core = currentCore() else { return }
        await core.setPushPermission(await deps(core).permission.current())
    }

    private static func deps(_ core: LoyaltteCore) -> CoreDependencies { core.deps }

    /// Whether a push payload came from Loyaltte (it carries Loyaltte's `lyt_mid` key).
    ///
    /// - Parameter userInfo: The `userInfo` of the notification.
    /// - Returns: `true` for a Loyaltte push.
    public static func isLoyaltteMessage(_ userInfo: [AnyHashable: Any]) -> Bool { LoyaltteNotification(userInfo: userInfo) != nil }

    /// Reads Loyaltte's fields out of a push: its message id, deep link, picture, buttons and your own data values.
    ///
    /// - Parameter userInfo: The `userInfo` of the notification.
    /// - Returns: The parsed ``LoyaltteNotification``, or `nil` for any push that is not Loyaltte's.
    public static func parseNotification(_ userInfo: [AnyHashable: Any]) -> LoyaltteNotification? { LoyaltteNotification(userInfo: userInfo) }

    /// Call when a Loyaltte push arrives (in the foreground, or in `didReceiveRemoteNotification`). Records the `delivered`
    /// receipt; it is kept until the server has it.
    ///
    /// If you installed ``Loyaltte/installNotificationHandling(forwardingTo:onOpen:)`` this happens for you.
    ///
    /// - Parameter userInfo: The `userInfo` of the notification.
    /// - Returns: The parsed notification, or `nil` if the push is not from Loyaltte.
    /// - Throws: ``LoyaltteError/notConfigured`` before `configure`.
    @discardableResult
    public static func handleNotificationReceived(_ userInfo: [AnyHashable: Any]) async throws -> LoyaltteNotification? {
        try await receipt(.delivered, userInfo, action: nil)
    }

    /// Call when the customer taps a push or one of its buttons. Records the `opened` receipt and returns where to go.
    ///
    /// - Parameters:
    ///   - userInfo: The `userInfo` of the notification.
    ///   - action: The action identifier of the tapped button (`b1` to `b3`), or `nil` for a tap on the notification itself.
    /// - Returns: The tapped button's link, else the push's own, but only if it is `https` or uses one of your app's own URL
    ///   schemes; anything else (`http`, `tel:`, a stranger's scheme) is refused and `nil` is returned. Also `nil` for a push
    ///   that is not Loyaltte's.
    /// - Throws: ``LoyaltteError/notConfigured`` before `configure`.
    ///
    /// ```swift
    /// if let link = try await Loyaltte.handleNotificationOpen(userInfo, action: buttonId) {
    ///     router.open(link)
    /// }
    /// ```
    @discardableResult
    public static func handleNotificationOpen(_ userInfo: [AnyHashable: Any], action: String? = nil) async throws -> String? {
        try await receipt(.opened, userInfo, action: action)?.safeDestination(forAction: action)
    }

    /// Call when the customer swipes a push away (a notification with the custom-dismiss option). Records `dismissed`.
    ///
    /// - Parameter userInfo: The `userInfo` of the notification.
    /// - Returns: The parsed notification, or `nil` if the push is not from Loyaltte.
    /// - Throws: ``LoyaltteError/notConfigured`` before `configure`.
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
    /// Makes Loyaltte the notification center's delegate: it records delivered, opened and dismissed receipts and tells you
    /// where a tap should go. `UNUserNotificationCenter` holds its delegate weakly, so the SDK keeps this one alive.
    ///
    /// - Parameters:
    ///   - existing: Your own delegate, if you have one. Everything is forwarded to it, so you still decide how a foreground
    ///     push is presented. Defaults to whatever delegate is installed now.
    ///   - onOpen: Called on the main queue when the customer taps a push or one of its buttons, with the parsed
    ///     notification and a safe destination URL (`https`, or your own scheme).
    /// - Returns: The installed ``LoyaltteNotificationCenterDelegate``.
    ///
    /// ```swift
    /// Loyaltte.installNotificationHandling { notification, destination in
    ///     if let url = destination { UIApplication.shared.open(url) }
    /// }
    /// ```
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

    /// The signed-in customer's inbox: the messages Loyaltte sent them, newest first, 50 a page.
    ///
    /// - Parameter before: Pass the previous page's `Inbox/nextPageCursor` for the next page.
    /// - Returns: The page, with the unread count and whether older messages exist.
    /// - Throws: ``LoyaltteError/notSignedIn``, ``LoyaltteError/sessionEnded`` (sign in again), ``LoyaltteError/noConnection``.
    ///
    /// ```swift
    /// let inbox = try await Loyaltte.inbox()
    /// let more = try await Loyaltte.inbox(before: inbox.nextPageCursor)
    /// ```
    public static func inbox(before: String? = nil) async throws -> Inbox {
        try await requireCore().inbox(before: before)
    }

    /// `inbox(before:)` with a completion handler, called on the main queue.
    public static func inbox(before: String? = nil, completion: @escaping (Result<Inbox, LoyaltteError>) -> Void) {
        bridge(completion) { try await inbox(before: before) }
    }

    /// Marks inbox messages read.
    ///
    /// - Parameter ids: The `InboxMessage/id` of each message.
    /// - Returns: How many messages changed.
    /// - Throws: The same errors as ``Loyaltte/inbox(before:)``.
    @discardableResult
    public static func markRead(_ ids: [String]) async throws -> Int { try await requireCore().markRead(ids: ids) }

    /// Marks every inbox message read.
    ///
    /// - Returns: How many messages changed.
    /// - Throws: The same errors as ``Loyaltte/inbox(before:)``.
    @discardableResult
    public static func markAllRead() async throws -> Int { try await requireCore().markRead(ids: nil) }

    /// Deletes inbox messages.
    ///
    /// - Parameter ids: The `InboxMessage/id` of each message.
    /// - Returns: How many messages were deleted.
    /// - Throws: The same errors as ``Loyaltte/inbox(before:)``.
    @discardableResult
    public static func delete(_ ids: [String]) async throws -> Int { try await requireCore().deleteMessages(ids: ids) }

    /// Deletes every inbox message.
    ///
    /// - Returns: How many messages were deleted.
    /// - Throws: The same errors as ``Loyaltte/inbox(before:)``.
    @discardableResult
    public static func deleteAll() async throws -> Int { try await requireCore().deleteMessages(ids: nil) }

    /// `markRead(_:)` with a completion handler, called on the main queue.
    public static func markRead(_ ids: [String], completion: @escaping (Result<Int, LoyaltteError>) -> Void) {
        bridge(completion) { try await markRead(ids) }
    }

    /// `delete(_:)` with a completion handler, called on the main queue.
    public static func delete(_ ids: [String], completion: @escaping (Result<Int, LoyaltteError>) -> Void) {
        bridge(completion) { try await delete(ids) }
    }

    /// The member card: points, tier, the member code a cashier can type, and the QR payload for the till.
    ///
    /// The QR rotates every few minutes: draw it fresh and ask again after `MemberCard/QR/refreshAfter`.
    ///
    /// - Returns: The ``MemberCard``.
    /// - Throws: ``LoyaltteError/notSignedIn``, ``LoyaltteError/sessionEnded`` (sign in again), ``LoyaltteError/noConnection``.
    ///
    /// ```swift
    /// let card = try await Loyaltte.member()
    /// print(card.pointsBalance, card.tierName ?? "-", card.memberCode ?? "-")
    /// ```
    public static func member() async throws -> MemberCard { try await requireCore().member() }

    /// `member()` with a completion handler, called on the main queue.
    public static func member(completion: @escaping (Result<MemberCard, LoyaltteError>) -> Void) {
        bridge(completion) { try await member() }
    }

    // MARK: consent and opt-out

    /// This install's push state (opted out? reachable?) and, when a customer is signed in, their own yes or no per channel.
    ///
    /// - Returns: The ``ConsentResult``.
    /// - Throws: ``LoyaltteError/noConnection``, ``LoyaltteError/invalidKey``.
    public static func consent() async throws -> ConsentResult { try await requireCore().consent() }

    /// `consent()` with a completion handler, called on the main queue.
    public static func consent(completion: @escaping (Result<ConsentResult, LoyaltteError>) -> Void) {
        bridge(completion) { try await consent() }
    }

    /// Records the signed-in customer's own choice per channel. It is theirs to make: only call it when they chose.
    ///
    /// - Parameter channels: For example `[.sms: false, .email: true]`. Channels you leave out are unchanged.
    /// - Returns: The ``ConsentResult`` after the change.
    /// - Throws: ``LoyaltteError/notSignedIn``, ``LoyaltteError/sessionEnded``, ``LoyaltteError/noConnection``.
    ///
    /// ```swift
    /// try await Loyaltte.setChannelConsent([.sms: false, .whatsapp: true])
    /// ```
    @discardableResult
    public static func setChannelConsent(_ channels: [ConsentChannel: Bool]) async throws -> ConsentResult {
        try await requireCore().setChannelConsent(channels)
    }

    /// `setChannelConsent(_:)` with a completion handler, called on the main queue.
    public static func setChannelConsent(_ channels: [ConsentChannel: Bool], completion: @escaping (Result<ConsentResult, LoyaltteError>) -> Void) {
        bridge(completion) { try await setChannelConsent(channels) }
    }

    /// Turns pushes to this install on or off. Works offline: the choice is kept and sent when possible.
    ///
    /// - Parameter enabled: `false` stops pushes to this install (it stays registered).
    public static func setPushEnabled(_ enabled: Bool) async { await currentCore()?.setPushConsent(enabled) }

    /// Whether ``Loyaltte/optOut()`` is in force on this install.
    public static var isOptedOut: Bool { !(currentCore()?.trackingEnabled.value ?? true) }

    /// The customer opts out of Loyaltte on this install: pushes stop (the server is told, offline too), no more events are
    /// collected and queued events are deleted. It survives restarts. ``Loyaltte/optIn()`` undoes it.
    ///
    /// ```swift
    /// await Loyaltte.optOut()
    /// ```
    public static func optOut() async { await currentCore()?.optOut() }
    /// Reverses ``Loyaltte/optOut()``: events are collected again and pushes can resume.
    public static func optIn() async { await currentCore()?.optIn() }
    /// `optOut()` with a completion handler, called on the main queue.
    public static func optOut(completion: (() -> Void)? = nil) { finishing(completion) { await optOut() } }
    /// `optIn()` with a completion handler, called on the main queue.
    public static func optIn(completion: (() -> Void)? = nil) { finishing(completion) { await optIn() } }

    // MARK: config

    /// What the server last said about this SDK: whether this version is supported, and the account's feature switches.
    /// `nil` until the first answer.
    public static var config: SDKStatus? { currentCore()?.configBox.value }

    /// Reads the server's config now (batch size, flush interval, retry numbers, feature switches, minimum supported
    /// version). It is also read at start and at most once an hour afterwards, and the last answer is kept when offline.
    ///
    /// - Returns: The ``SDKStatus``.
    /// - Throws: ``LoyaltteError/noConnection``, ``LoyaltteError/invalidKey``.
    @discardableResult
    public static func refreshConfig() async throws -> SDKStatus { try await requireCore().refreshConfig() }

    /// `refreshConfig()` with a completion handler, called on the main queue.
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
