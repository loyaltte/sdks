import Flutter
import LoyaltteSDK
import Testing
import UIKit

@testable import loyaltte_sdk

// Unit tests of the Swift bridge: the pieces that translate between the iOS core and Dart. (The core itself, its queue,
// retries and Keychain, is tested in packages/sdk-ios.)
struct RunnerTests {

  @Test func errorsKeepTheCoreCodeAndMapToTheSharedSet() {
    #expect(mapError(.notConfigured).code == "NOT_INITIALIZED")
    #expect(mapError(.notConfigured).nativeCode == "NOT_CONFIGURED")
    #expect(mapError(.forbidden("bad")).code == "FORBIDDEN")
    #expect(mapError(.noConnection).code == "NO_CONNECTION")
    #expect(mapError(.network("reset")).code == "NO_CONNECTION")
    #expect(mapError(.sessionEnded).code == "SESSION_ENDED")
    let rejected = mapError(.rejected(status: 400, code: "VALIDATION_ERROR", message: "x"))
    #expect(rejected.code == "VALIDATION")
    #expect(rejected.status == 400)
    #expect(rejected.serverCode == "VALIDATION_ERROR")
    #expect(mapError(.server(status: 429, code: "RATE", message: "x")).code == "RATE_LIMITED")
    #expect(mapError(.server(status: 503, code: "DOWN", message: "x")).code == "SERVER_ERROR")
  }

  @Test func pigeonErrorCarriesDetails() {
    let e = flutterError(.rejected(status: 400, code: "VALIDATION_ERROR", message: "x"))
    #expect(e.code == "VALIDATION")
    let details = e.details as? [String: Any?]
    #expect(details?["serverCode"] as? String == "VALIDATION_ERROR")
  }

  @Test func guardedNeverLeaksARawMessage() async {
    struct Secret: Error, CustomStringConvertible { var description: String { "token=abc123" } }
    do {
      _ = try await guarded { () async throws -> Int in throw Secret() }
      Issue.record("should have thrown")
    } catch let e as PigeonError {
      #expect(e.code == "UNKNOWN")
      #expect(!(e.message ?? "").contains("abc123"))
    } catch {
      Issue.record("wrong error type")
    }
  }

  @Test func linksAreHttpsOrTheAppsOwnSchemeOnly() {
    let own: Set<String> = ["kaveri"]
    #expect(SafeLink.link("https://loyaltte.com/x", own: own) == "https://loyaltte.com/x")
    #expect(SafeLink.link("HTTPS://loyaltte.com/x", own: own) == "HTTPS://loyaltte.com/x")
    #expect(SafeLink.link("kaveri://rewards", own: own) == "kaveri://rewards")
    for bad in ["http://x.test", "tel:100", "javascript:alert(1)", "itms-apps://x", "file:///etc/passwd", "stranger://x", "https://", "https:///x", " https://x.test", "https://x.test/a\tb", ""] {
      #expect(SafeLink.link(bad, own: own) == nil, Comment(rawValue: bad))
    }
    #expect(SafeLink.link(nil, own: own) == nil)
    #expect(SafeLink.image("https://x.test/a.png") == "https://x.test/a.png")
    #expect(SafeLink.image("kaveri://a.png") == nil)
    #expect(SafeLink.image("http://x.test/a.png") == nil)
  }

  @Test func serverTextNeverBecomesTheErrorMessage() {
    let e = flutterError(.rejected(status: 400, code: "VALIDATION_ERROR", message: "token=abc123 for +91 98765"))
    #expect(!(e.message ?? "").contains("abc123"))
  }

  @Test func apnsTokenHexRoundTrips() {
    #expect(tokenData(hex: "00ff10") == Data([0x00, 0xff, 0x10]))
    #expect(tokenData(hex: "abc") == nil)
    #expect(tokenData(hex: "zz") == nil)
    #expect(tokenData(hex: "") == nil)
  }

  @Test func jsonBecomesPlainValues() {
    let v = JSONValue.object(["a": .number(3), "b": .number(1.5), "c": .array([.string("x"), .null]), "d": .bool(true)])
    let out = plain(v) as? [String: Any?]
    #expect(out?["a"] as? Int64 == 3)
    #expect(out?["b"] as? Double == 1.5)
    #expect(out?["d"] as? Bool == true)
  }

  @Test func permissionNamesMatchTheWire() {
    #expect(permission("granted") == .granted)
    #expect(permission("not_determined") == .notDetermined)
    #expect(permission("nonsense") == nil)
    #expect(permission(nil) == nil)
  }

  @Test func pausedReasonsUseTheSharedNames() {
    #expect(wireReason(.invalidKey) == "invalidKey")
    #expect(wireReason(.optedOut) == "optedOut")
  }
}
