import Foundation

/// The version of this SDK, sent on every call as `X-Loyaltte-SDK: ios/<version>`.
public enum LoyaltteVersion {
    public static let current = "1.1.0"
    static let identifier = "ios/\(current)"
}

/// The old, misspelled name of ``LoyaltteVersion`` (three t's). Kept so existing code still compiles; it will be removed in 2.0.
@available(*, deprecated, renamed: "LoyaltteVersion")
public typealias LoyalttteVersion = LoyaltteVersion

public enum LoyaltteLogLevel: Int, Sendable {
    case off = 0, error = 1, debug = 2
}

/// Optional settings for `Loyaltte.configure`.
public struct LoyaltteOptions: Sendable {
    /// Sent with the push registration. Defaults to the app's `CFBundleShortVersionString`.
    public var appVersion: String?
    /// Debug logging, off by default. Logs never contain the key, a session, the install secret or event properties.
    public var logLevel: LoyaltteLogLevel = .off
    /// Receives each log line (in addition to the system log) when `logLevel` is not `.off`.
    public var logHandler: (@Sendable (LoyaltteLogLevel, String) -> Void)?
    /// An App Group shared with your Notification Service Extension: the SDK keeps its state there so the
    /// extension can send delivery receipts. Leave nil if you have no extension.
    public var appGroup: String?
    /// A Keychain access group shared with the extension (same team prefix as the app's own). nil: the app's default.
    public var keychainAccessGroup: String?
    /// Flush when the app goes to the background and refresh when it comes back (UIApplication notifications).
    /// Turn off only if you call `Loyaltte.flush()` yourself.
    public var observesAppLifecycle = true

    public init() {}
}

/// Tells your app what the SDK can't fix by itself. All methods are optional and are called on the main queue.
public protocol LoyaltteDelegate: AnyObject {
    /// Something failed and was not retried: a call the server refused, an event that was dropped, an argument
    /// that was wrong. Failures of calls you made with `async`/completion also come back to you directly.
    func loyaltte(didFail error: LoyaltteError)
    /// Something the SDK was doing is paused or resumed (see `LoyaltteStopReason`: invalid key, events off, push off,
    /// opted out). Nothing is lost: events stay queued.
    func loyaltte(pausedStateChanged reason: LoyaltteStopReason, isPaused: Bool)
    /// The session ended: show your sign-in again and call `identify` with a fresh signature.
    func loyaltteSessionEnded()
    /// This SDK version is older than the oldest the platform owner supports. It keeps working: update soon.
    func loyaltte(unsupportedVersion minimum: String?)
}

public extension LoyaltteDelegate {
    func loyaltte(didFail error: LoyaltteError) {}
    func loyaltte(pausedStateChanged reason: LoyaltteStopReason, isPaused: Bool) {}
    func loyaltteSessionEnded() {}
    func loyaltte(unsupportedVersion minimum: String?) {}
}

/// What the core reports upward (the facade turns these into delegate calls).
enum CoreEvent: Sendable {
    case failed(LoyaltteError)
    case paused(LoyaltteStopReason)
    case resumed(LoyaltteStopReason)
    case sessionEnded
    case unsupported(minimum: String?)
}
