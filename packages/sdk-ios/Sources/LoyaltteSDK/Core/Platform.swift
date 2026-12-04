import Foundation
#if canImport(Network)
import Network
#endif
#if canImport(UIKit) && !os(watchOS)
import UIKit
#endif
#if canImport(UserNotifications)
import UserNotifications
#endif
#if canImport(os)
import os
#endif

// The seams the core is tested through: a clock, a random source, a network monitor, a logger.
// Production uses the system ones below; tests pass fakes.

protocol LoyaltteClock: Sendable {
    func now() -> Date
    func sleep(milliseconds: Int) async throws
}

struct SystemClock: LoyaltteClock {
    func now() -> Date { Date() }
    func sleep(milliseconds: Int) async throws {
        try await Task.sleep(nanoseconds: UInt64(min(max(0, milliseconds), 86_400_000)) * 1_000_000)
    }
}

protocol RandomSource: Sendable { func unit() -> Double }
struct SystemRandom: RandomSource { func unit() -> Double { Double.random(in: 0..<1) } }

protocol NetworkMonitoring: AnyObject, Sendable {
    var isOnline: Bool { get }
    /// Called when the connection comes back after being down.
    func onRegained(_ handler: @escaping @Sendable () -> Void)
}

/// Reports whether the device has a usable network path (NWPathMonitor).
final class PathMonitor: NetworkMonitoring, @unchecked Sendable {
    private let lock = NSLock()
    private var online = true
    private var handler: (@Sendable () -> Void)?
    #if canImport(Network)
    private let monitor = NWPathMonitor()
    #endif

    init() {
        #if canImport(Network)
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let now = path.status == .satisfied
            self.lock.lock()
            let was = self.online
            self.online = now
            let callback = self.handler
            self.lock.unlock()
            if now, !was { callback?() }
        }
        monitor.start(queue: DispatchQueue(label: "com.loyaltte.sdk.network", qos: .utility))
        #endif
    }

    deinit {
        #if canImport(Network)
        monitor.cancel()
        #endif
    }

    var isOnline: Bool { lock.lock(); defer { lock.unlock() }; return online }
    func onRegained(_ handler: @escaping @Sendable () -> Void) {
        lock.lock(); self.handler = handler; lock.unlock()
    }
}

/// Debug logging, off by default. It never receives the key, a session, a device secret or event properties:
/// callers pass ids, counts and status codes only.
final class SDKLogger: @unchecked Sendable {
    private let lock = NSLock()
    private var level: LoyaltteLogLevel
    private let handler: (@Sendable (LoyaltteLogLevel, String) -> Void)?
    #if canImport(os)
    private let osLog = OSLog(subsystem: "com.loyaltte.sdk", category: "sdk")
    #endif

    init(level: LoyaltteLogLevel, handler: (@Sendable (LoyaltteLogLevel, String) -> Void)? = nil) {
        self.level = level
        self.handler = handler
    }

    func setLevel(_ new: LoyaltteLogLevel) { lock.lock(); level = new; lock.unlock() }
    var currentLevel: LoyaltteLogLevel { lock.lock(); defer { lock.unlock() }; return level }

    func debug(_ message: @autoclosure () -> String) { emit(.debug, message) }
    func error(_ message: @autoclosure () -> String) { emit(.error, message) }

    private func emit(_ at: LoyaltteLogLevel, _ message: () -> String) {
        lock.lock(); let current = level; lock.unlock()
        guard current != .off, at.rawValue <= current.rawValue else { return }
        let text = message()
        handler?(at, text)
        #if canImport(os)
        os_log("%{public}@", log: osLog, type: at == .error ? .error : .debug, text)
        #endif
    }
}

/// How the SDK asks "is the user allowing notifications?" (not available in unit tests: no app bundle).
protocol PermissionProviding: Sendable { func current() async -> PushPermission }

struct SystemPermission: PermissionProviding {
    func current() async -> PushPermission {
        #if canImport(UserNotifications)
        // UNUserNotificationCenter.current() traps in a process that is not an app or an extension (swift test).
        let ext = Bundle.main.bundleURL.pathExtension
        guard ext == "app" || ext == "appex" else { return .notDetermined }
        let settings = await withCheckedContinuation { (c: CheckedContinuation<UNNotificationSettings, Never>) in
            UNUserNotificationCenter.current().getNotificationSettings { c.resume(returning: $0) }
        }
        switch settings.authorizationStatus {
        case .authorized, .ephemeral: return .granted
        case .provisional: return .provisional
        case .denied: return .denied
        default: return .notDetermined
        }
        #else
        return .notDetermined
        #endif
    }
}

/// Runs work that should finish even if the app is suspended meanwhile (flush on background).
protocol BackgroundRunning: Sendable {
    /// `work` receives a flag that turns true when time runs out.
    func run(name: String, _ work: @escaping @Sendable (_ expired: @escaping @Sendable () -> Bool) async -> Void)
}

struct ImmediateRunner: BackgroundRunning {
    func run(name: String, _ work: @escaping @Sendable (@escaping @Sendable () -> Bool) async -> Void) {
        Task { await work { false } }
    }
}

#if canImport(UIKit) && !os(watchOS)
/// `beginBackgroundTask`: the system grants about 30 seconds after the app goes to the background.
/// Not usable from app extensions (UIApplication.shared), which is why the notification extension has its own path.
@available(iOSApplicationExtension, unavailable)
struct UIKitBackgroundRunner: BackgroundRunning {
    func run(name: String, _ work: @escaping @Sendable (@escaping @Sendable () -> Bool) async -> Void) {
        let box = BackgroundTaskBox()
        // Called from the app's background notification (main queue): the task starts before the app suspends.
        Task { @MainActor in
            box.id = UIApplication.shared.beginBackgroundTask(withName: name) {
                box.expire()
                box.end()
            }
            Task.detached {
                await work { box.isExpired }
                box.end()
            }
        }
    }
}

@available(iOSApplicationExtension, unavailable)
private final class BackgroundTaskBox: @unchecked Sendable {
    private let lock = NSLock()
    private var current: UIBackgroundTaskIdentifier = .invalid
    private var expired = false
    var id: UIBackgroundTaskIdentifier {
        get { lock.lock(); defer { lock.unlock() }; return current }
        set { lock.lock(); current = newValue; lock.unlock() }
    }
    var isExpired: Bool { lock.lock(); defer { lock.unlock() }; return expired }
    func expire() { lock.lock(); expired = true; lock.unlock() }
    func end() {
        lock.lock(); let taken = current; current = .invalid; lock.unlock()
        guard taken != .invalid else { return }
        Task { @MainActor in UIApplication.shared.endBackgroundTask(taken) }
    }
}
#endif
