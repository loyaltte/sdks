import Foundation

/// Every error the SDK reports. Public methods only ever throw this type.
public enum LoyaltteError: Error, Sendable, Equatable, LocalizedError {
    /// `Loyaltte.configure` has not been called (or it failed).
    case notConfigured
    /// The key or address passed to `configure` is not usable.
    case invalidConfiguration(String)
    /// There is no connection: calls that need a session fail at once instead of queueing.
    case noConnection
    /// The call needs a signed-in customer: call `identify` first.
    case notSignedIn
    /// The session ended (30 days, or signed out elsewhere). The SDK dropped it: sign the customer in again.
    case sessionEnded
    /// The publishable key is wrong or turned off. The SDK stops sending until it is configured again.
    case invalidKey
    /// The account switched this part of Loyaltte off (event intake, push...).
    case moduleOff(String)
    /// The brand server's signature was refused (wrong secret, or the timestamp is stale).
    case forbidden(String)
    /// identify only: Loyaltte is busy or the app's sign-in is not set up (409). Don't loop.
    case conflict(String)
    /// The server refused one call: 4xx other than the cases above.
    case rejected(status: Int, code: String, message: String)
    /// The server failed, or kept answering 429, after the retries.
    case server(status: Int, code: String, message: String)
    /// No answer (timeout, connection reset, ...) after the retries.
    case network(String)
    /// An argument was wrong (bad signature format, empty id, ...). Nothing was sent.
    case invalidArgument(String)
    /// This call was cancelled.
    case cancelled

    /// A stable machine-readable code (`SESSION_ENDED`, `OFFLINE`, ...), the server's own for `rejected` and `server`.
    public var code: String {
        switch self {
        case .notConfigured: return "NOT_CONFIGURED"
        case .invalidConfiguration: return "INVALID_CONFIGURATION"
        case .noConnection: return "NO_CONNECTION"
        case .notSignedIn: return "NOT_SIGNED_IN"
        case .sessionEnded: return "SESSION_ENDED"
        case .invalidKey: return "INVALID_KEY"
        case .moduleOff: return "MODULE_OFF"
        case .forbidden: return "FORBIDDEN"
        case .conflict: return "CONFLICT"
        case .rejected(_, let code, _), .server(_, let code, _): return code
        case .network: return "NETWORK"
        case .invalidArgument: return "INVALID_ARGUMENT"
        case .cancelled: return "CANCELLED"
        }
    }

    public var errorDescription: String? {
        switch self {
        case .notConfigured: return "Loyaltte is not configured: call Loyaltte.configure(publishableKey:baseURL:) first."
        case .invalidConfiguration(let m), .invalidArgument(let m), .network(let m), .moduleOff(let m): return m
        case .noConnection: return "No connection."
        case .notSignedIn: return "No customer is signed in: call identify first."
        case .sessionEnded: return "The session ended: sign the customer in again."
        case .invalidKey: return "The publishable key is wrong or turned off."
        case .forbidden(let m), .conflict(let m): return m
        case .rejected(_, _, let m), .server(_, _, let m): return m
        case .cancelled: return "Cancelled."
        }
    }
}

/// Why the SDK stopped sending something. See `LoyaltteDelegate.loyaltteDidPause(_:)`.
public enum LoyaltteStopReason: String, Sendable {
    /// The key is wrong or off (404). Everything stops until the next `configure`.
    case invalidKey
    /// The account switched event intake off. Events stay queued until config says it is back on.
    case eventsOff
    /// The account switched push off.
    case pushOff
    /// The customer opted out (`optOut()`): no events, no pushes, until `optIn()`.
    case optedOut
}
