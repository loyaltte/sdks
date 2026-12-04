import Flutter
import LoyaltteSDK

/// Codes shared with the Android bridge and the Dart `LoyaltteErrorCode`.
enum BridgeCode {
    static let unsupported = "UNSUPPORTED"
    static let unknown = "UNKNOWN"
}

/// Maps the iOS core's errors onto the shared code set; the core's own code, status and server code travel along.
struct ErrorMapping: Equatable {
    var code: String
    var nativeCode: String
    var status: Int?
    var serverCode: String?
}

func mapError(_ error: LoyaltteError) -> ErrorMapping {
    let native = error.code
    switch error {
    case .notConfigured: return ErrorMapping(code: "NOT_INITIALIZED", nativeCode: native)
    case .invalidConfiguration: return ErrorMapping(code: "INVALID_CONFIGURATION", nativeCode: native)
    case .noConnection, .network: return ErrorMapping(code: "NO_CONNECTION", nativeCode: native)
    case .notSignedIn: return ErrorMapping(code: "NOT_SIGNED_IN", nativeCode: native)
    case .sessionEnded: return ErrorMapping(code: "SESSION_ENDED", nativeCode: native)
    case .invalidKey: return ErrorMapping(code: "INVALID_KEY", nativeCode: native)
    case .moduleOff: return ErrorMapping(code: "MODULE_OFF", nativeCode: native)
    case .forbidden: return ErrorMapping(code: "FORBIDDEN", nativeCode: native)
    case .conflict: return ErrorMapping(code: "CONFLICT", nativeCode: native)
    case .rejected(let status, let code, _):
        let mapped = status == 429 ? "RATE_LIMITED" : (status == 400 || status == 422 ? "VALIDATION" : "UNKNOWN")
        return ErrorMapping(code: mapped, nativeCode: native, status: status, serverCode: code)
    case .server(let status, let code, _):
        return ErrorMapping(code: status == 429 ? "RATE_LIMITED" : "SERVER_ERROR", nativeCode: native, status: status, serverCode: code)
    case .invalidArgument: return ErrorMapping(code: "INVALID_ARGUMENT", nativeCode: native)
    case .cancelled: return ErrorMapping(code: "CANCELLED", nativeCode: native)
    }
}

func flutterError(_ error: LoyaltteError) -> PigeonError {
    let m = mapError(error)
    var details: [String: Any?] = ["nativeCode": m.nativeCode]
    details["status"] = m.status
    details["serverCode"] = m.serverCode
    // Server-supplied text never becomes the message (it could carry anything); the code and the server's own code are in details.
    let message: String
    switch error {
    case .rejected, .server: message = "The server refused the request (\(m.code))."
    default: message = error.errorDescription ?? m.code
    }
    return PigeonError(code: m.code, message: message, details: details)
}

/// Runs a core call and turns whatever it throws into a `PigeonError` (never a raw system message).
func guarded<T>(_ body: () async throws -> T) async throws -> T {
    do { return try await body() }
    catch let e as LoyaltteError { throw flutterError(e) }
    catch let e as PigeonError { throw e }
    catch is CancellationError { throw PigeonError(code: "CANCELLED", message: "Cancelled.", details: ["nativeCode": "CancellationError"]) }
    catch { throw PigeonError(code: BridgeCode.unknown, message: "Unexpected error.", details: ["nativeCode": String(describing: type(of: error))]) }
}
