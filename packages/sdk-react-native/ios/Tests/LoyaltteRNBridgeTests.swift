import XCTest
@testable import LoyaltteSDK
@testable import LoyaltteReactNativeBridge

/// A stand-in for the SDK that records what the bridge asked and answers from a script.
final class FakeBackend: LoyaltteBackend {
    var calls: [String] = []
    var installId: String? = "inst_fake0000000001"
    var isSignedIn = false
    var isOptedOut = false
    var status: SDKStatus?
    var sdkVersion = "1.0.0"
    var failWith: Error?
    var pushToken: Data?
    var pushPermission: PushPermission?
    var consentResult = ConsentResult(pushOptedOut: false, pushReachable: true, channels: [])
    var openedLink: String? = "https://example.com/x"
    var received: [[AnyHashable: Any]] = []

    func configure(appKey: String, endpoint: String, debug: Bool, appVersion: String?, appGroup: String?, keychainAccessGroup: String?, delegate: LoyaltteDelegate) throws {
        calls.append("configure(\(endpoint))")
        if let failWith { throw failWith }
    }
    func identify(customerId: String, signature: String, timestamp: Int) async throws -> IdentifyResult {
        calls.append("identify(\(customerId),\(timestamp))")
        if let failWith { throw failWith }
        return IdentifyResult(status: .signedIn, firstName: "Asha", sessionExpiresAt: nil)
    }
    func signOut() async { calls.append("signOut") }
    func track(_ name: String, properties: [String: Any]) { calls.append("track(\(name))") }
    func flush() async { calls.append("flush") }
    func setPushToken(_ token: Data, permission: PushPermission?) { calls.append("setPushToken"); pushToken = token; pushPermission = permission }
    func unregisterPush() { calls.append("unregisterPush") }
    func refreshPushPermission() async { calls.append("refreshPushPermission") }
    func received(_ userInfo: [AnyHashable: Any]) async throws { calls.append("received"); received.append(userInfo) }
    func opened(_ userInfo: [AnyHashable: Any], action: String?) async throws -> String? { calls.append("opened(\(action ?? "-"))"); return openedLink }
    func dismissed(_ userInfo: [AnyHashable: Any]) async throws { calls.append("dismissed") }
    func inbox(before: String?) async throws -> Inbox {
        calls.append("inbox(\(before ?? "-"))")
        if let failWith { throw failWith }
        let m = InboxMessage(id: "m1", title: "Hi", body: "Body", imageURL: nil, deepLink: "kaveri://x", data: ["offer": .string("42")], messageId: "a1b2c3d4e5f6", createdAt: nil, read: false, createdAtRaw: "2026-12-01T10:00:00.123456+00:00")
        return Inbox(messages: [m], unread: 1, more: true)
    }
    func markRead(_ ids: [String]?) async throws -> Int { calls.append("markRead(\(ids?.joined(separator: ",") ?? "all"))"); return ids?.count ?? 7 }
    func delete(_ ids: [String]?) async throws -> Int { calls.append("delete(\(ids?.joined(separator: ",") ?? "all"))"); return ids?.count ?? 7 }
    func member() async throws -> MemberCard {
        calls.append("member")
        if let failWith { throw failWith }
        return MemberCard(firstName: "Asha", pointsBalance: 1200, pointsValue: "120.00", currency: "INR", pointsExpiringSoon: nil, tierName: "Gold", memberCode: "K7MPQ-3XR9T", qr: .init(payload: "qr-payload", expiresAt: nil, refreshAfter: Date(timeIntervalSince1970: 1_800_000_000)), rewards: [], vouchers: [], sessionExpiresAt: nil)
    }
    func consent() async throws -> ConsentResult { calls.append("consent"); if let failWith { throw failWith }; return consentResult }
    func setChannelConsent(_ channels: [ConsentChannel: Bool]) async throws -> ConsentResult {
        calls.append("setChannelConsent(\(channels.map { "\($0.key.rawValue)=\($0.value)" }.sorted().joined(separator: ",")))")
        return ConsentResult(pushOptedOut: nil, pushReachable: nil, channels: [ChannelConsent(channel: "sms", subscribed: false, status: "opted_out")])
    }
    func setPushEnabled(_ enabled: Bool) async { calls.append("setPushEnabled(\(enabled))") }
    func optOut() async { calls.append("optOut"); isOptedOut = true }
    func optIn() async { calls.append("optIn"); isOptedOut = false }
    func refreshConfig() async throws -> SDKStatus { calls.append("refreshConfig"); return SDKStatus(isSupported: true, minSupportedVersion: "0.9.0", features: ["events": true]) }
}

final class LoyaltteRNBridgeTests: XCTestCase {
    var backend: FakeBackend!
    var logic: LoyaltteRNLogic!

    override func setUp() {
        backend = FakeBackend()
        logic = LoyaltteRNLogic(backend: backend)
    }

    private func failure(_ block: () async throws -> Any) async -> BridgeFailure? {
        do { _ = try await block(); return nil } catch let f as BridgeFailure { return f } catch { return BridgeFailure(error) }
    }

    // MARK: errors keep the native codes

    func testErrorsMapToTheSharedCodes() {
        XCTAssertEqual(BridgeFailure(LoyaltteError.notConfigured).code, "NOT_INITIALIZED")
        XCTAssertEqual(BridgeFailure(LoyaltteError.sessionEnded).code, "SESSION_ENDED")
        XCTAssertEqual(BridgeFailure(LoyaltteError.noConnection).code, "NO_CONNECTION")
        XCTAssertEqual(BridgeFailure(LoyaltteError.network("x")).code, "NO_CONNECTION")
        XCTAssertEqual(BridgeFailure(LoyaltteError.notSignedIn).code, "NOT_SIGNED_IN")
        XCTAssertEqual(BridgeFailure(LoyaltteError.invalidKey).code, "INVALID_KEY")
        let forbidden = BridgeFailure(LoyaltteError.forbidden("bad signature"))
        XCTAssertEqual(forbidden.code, "FORBIDDEN")
        XCTAssertEqual(forbidden.status, 403)
        XCTAssertEqual(forbidden.message, "bad signature")
        XCTAssertEqual(BridgeFailure(LoyaltteError.conflict("busy")).code, "CONFLICT")
        XCTAssertEqual(BridgeFailure(LoyaltteError.moduleOff("off")).code, "MODULE_OFF")
        let limited = BridgeFailure(LoyaltteError.server(status: 429, code: "TOO_MANY_REQUESTS", message: "slow"))
        XCTAssertEqual(limited.code, "RATE_LIMITED")
        XCTAssertEqual(limited.serverCode, "TOO_MANY_REQUESTS")
        XCTAssertEqual(BridgeFailure(LoyaltteError.server(status: 503, code: "X", message: "m")).code, "SERVER_ERROR")
        XCTAssertEqual(BridgeFailure(LoyaltteError.rejected(status: 422, code: "VALIDATION_ERROR", message: "m")).code, "VALIDATION")
        XCTAssertEqual(BridgeFailure(LoyaltteError.invalidArgument("x")).code, "INVALID_ARGUMENT")
        XCTAssertEqual(BridgeFailure(NSError(domain: "x", code: 1)).code, "UNKNOWN")
        let dict = forbidden.dictionary
        XCTAssertEqual(dict["code"] as? String, "FORBIDDEN")
        XCTAssertEqual(dict["status"] as? Int, 403)
    }

    func testAnSdkFailureReachesJsWithItsCode() async {
        backend.failWith = LoyaltteError.sessionEnded
        let f = await failure { try await self.logic.inbox(before: nil) }
        XCTAssertEqual(f?.code, "SESSION_ENDED")
        let g = await failure { try await self.logic.member() }
        XCTAssertEqual(g?.code, "SESSION_ENDED")
    }

    func testConfigureErrorsAreTyped() {
        backend.failWith = LoyaltteError.invalidConfiguration("That is a secret key.")
        XCTAssertThrowsError(try logic.configure(appKey: "lyt_live_x", endpoint: "https://api", debug: false, appVersion: nil, appGroup: nil, keychainAccessGroup: nil)) {
            XCTAssertEqual(($0 as? BridgeFailure)?.code, "INVALID_CONFIGURATION")
        }
    }

    // MARK: identify stays verified

    func testIdentifyPassesTheSignatureFromTheServerUntouched() async throws {
        let r = try await logic.identify(customerId: "9876500001", signature: String(repeating: "a", count: 64), timestamp: 1_800_000_000)
        XCTAssertEqual(r["status"] as? String, "signed_in")
        XCTAssertEqual(r["firstName"] as? String, "Asha")
        XCTAssertEqual(backend.calls, ["identify(9876500001,1800000000)"])
    }

    func testInstallIdBeforeConfigureIsATypedError() {
        backend.installId = nil
        XCTAssertThrowsError(try logic.installId()) { XCTAssertEqual(($0 as? BridgeFailure)?.code, "NOT_INITIALIZED") }
    }

    // MARK: push

    func testHexTokensBecomeBytes() {
        XCTAssertEqual(LoyaltteRNLogic.data(fromHex: "00ff10Ab"), Data([0x00, 0xff, 0x10, 0xab]))
        XCTAssertNil(LoyaltteRNLogic.data(fromHex: "abc"))
        XCTAssertNil(LoyaltteRNLogic.data(fromHex: "zz"))
        XCTAssertNil(LoyaltteRNLogic.data(fromHex: ""))
    }

    func testRegisterPushSendsTheApnsTokenAndTheGivenPermission() async throws {
        let r = try await logic.registerPush(token: "ab" + String(repeating: "cd", count: 31), provider: nil, permission: "provisional")
        XCTAssertEqual(backend.pushToken?.count, 32)
        XCTAssertEqual(backend.pushPermission, .provisional)
        XCTAssertEqual(r["installId"] as? String, "inst_fake0000000001")
        XCTAssertEqual(r["reachable"] as? Bool, true)
        XCTAssertEqual(r["linked"] as? Bool, false)
    }

    func testRegisterPushWithoutATokenUnregisters() async throws {
        _ = try await logic.registerPush(token: nil, provider: "apns", permission: nil)
        XCTAssertTrue(backend.calls.contains("unregisterPush"))
        XCTAssertNil(backend.pushToken)
    }

    func testFcmAndHmsTokensAreRefusedOnIos() async {
        let f = await failure { try await self.logic.registerPush(token: "abcd", provider: "fcm", permission: nil) }
        XCTAssertEqual(f?.code, "UNSUPPORTED")
        let h = await failure { try await self.logic.registerPush(token: "abcd", provider: "hms", permission: nil) }
        XCTAssertEqual(h?.code, "UNSUPPORTED")
        let bad = await failure { try await self.logic.registerPush(token: "not hex", provider: nil, permission: nil) }
        XCTAssertEqual(bad?.code, "INVALID_ARGUMENT")
        let perm = await failure { try await self.logic.registerPush(token: "abcd", provider: nil, permission: "maybe") }
        XCTAssertEqual(perm?.code, "INVALID_ARGUMENT")
        XCTAssertNil(backend.pushToken)
    }

    func testReachableIsNullWhenTheInstallCannotBeAsked() async throws {
        backend.failWith = LoyaltteError.noConnection
        let r = try await logic.registerPush(token: "abcd", provider: nil, permission: nil)
        XCTAssertTrue(r["reachable"] is NSNull)
    }

    func testReceiptsDispatchByKind() async throws {
        let data: [String: Any] = ["lyt_mid": "a1b2c3d4e5f6"]
        let r1 = try await logic.handleNotification(kind: "delivered", data: data, action: nil)
        XCTAssertNil(r1)
        let r2 = try await logic.handleNotification(kind: "dismissed", data: data, action: nil)
        XCTAssertNil(r2)
        let r3 = try await logic.handleNotification(kind: "opened", data: data, action: "b1")
        XCTAssertEqual(r3, "https://example.com/x")
        let r4 = try await logic.handleNotification(kind: "opened", data: data, action: "")
        XCTAssertEqual(r4, "https://example.com/x")
        XCTAssertEqual(backend.calls, ["received", "dismissed", "opened(b1)", "opened(-)"])
        let f = await failure { try await self.logic.handleNotification(kind: "nope", data: data, action: nil) ?? "" }
        XCTAssertEqual(f?.code, "INVALID_ARGUMENT")
    }

    // MARK: inbox, member, consent

    func testInboxKeepsThePagingCursorAndData() async throws {
        let r = try await logic.inbox(before: nil)
        let messages = r["messages"] as! [[String: Any]]
        XCTAssertEqual(messages.count, 1)
        XCTAssertEqual(messages[0]["createdAt"] as? String, "2026-12-01T10:00:00.123456+00:00")
        XCTAssertEqual((messages[0]["data"] as? [String: Any])?["offer"] as? String, "42")
        XCTAssertTrue(messages[0]["imageUrl"] is NSNull)
        XCTAssertEqual(r["unread"] as? Int, 1)
        XCTAssertEqual(r["more"] as? Bool, true)
    }

    func testMarkReadAndDeleteAcceptAllOrIds() async throws {
        let r5 = try await logic.markRead(ids: ["a", "b"])
        XCTAssertEqual(r5, 2)
        let r6 = try await logic.markRead(ids: nil)
        XCTAssertEqual(r6, 7)
        let r7 = try await logic.deleteMessages(ids: ["a"])
        XCTAssertEqual(r7, 1)
        let r8 = try await logic.deleteMessages(ids: nil)
        XCTAssertEqual(r8, 7)
    }

    func testMemberCardIsFlat() async throws {
        let m = try await logic.member()
        XCTAssertEqual(m["pointsBalance"] as? Int, 1200)
        XCTAssertEqual(m["tierName"] as? String, "Gold")
        XCTAssertEqual((m["tier"] as? [String: Any])?["name"] as? String, "Gold")
        XCTAssertEqual(m["memberCode"] as? String, "K7MPQ-3XR9T")
        XCTAssertEqual(m["qrPayload"] as? String, "qr-payload")
        XCTAssertNotNil(m["qrRefreshAfter"] as? String)
        XCTAssertTrue(m["qrExpiresAt"] is NSNull)
    }

    func testConsentAndChannels() async throws {
        let c = try await logic.consent()
        XCTAssertEqual((c["push"] as? [String: Any])?["reachable"] as? Bool, true)
        let s = try await logic.setChannelConsent(["sms": false, "email": true])
        XCTAssertTrue(s["push"] is NSNull)
        XCTAssertEqual((s["channels"] as? [[String: Any]])?.first?["channel"] as? String, "sms")
        XCTAssertTrue(backend.calls.contains("setChannelConsent(email=true,sms=false)"))
        let bad = await failure { try await self.logic.setChannelConsent(["fax": true]) }
        XCTAssertEqual(bad?.code, "INVALID_ARGUMENT")
        let notBool = await failure { try await self.logic.setChannelConsent(["sms": "no"]) }
        XCTAssertEqual(notBool?.code, "INVALID_ARGUMENT")
    }

    func testOptOutIsTheCoresOptOut() async {
        await logic.optOut()
        XCTAssertTrue(backend.isOptedOut)
        XCTAssertEqual(try? logic.status()["optedOut"] as? Bool, true)
        await logic.optIn()
        XCTAssertFalse(backend.isOptedOut)
    }

    func testStatusNamesTheNativeCore() async throws {
        let s = try await logic.refreshConfig()
        XCTAssertEqual(s["sdkVersion"] as? String, "ios/1.0.0")
        XCTAssertEqual(s["supported"] as? Bool, true)
        XCTAssertEqual(s["minSupportedVersion"] as? String, "0.9.0")
        XCTAssertEqual((s["features"] as? [String: Bool])?["events"], true)
    }

    // MARK: events

    func testDelegateCallbacksBecomeJsEvents() {
        var events: [[String: Any]] = []
        logic.forwarder.emit = { events.append($0) }
        logic.forwarder.loyaltteSessionEnded()
        logic.forwarder.loyaltte(pausedStateChanged: .optedOut, isPaused: true)
        logic.forwarder.loyaltte(unsupportedVersion: "2.0.0")
        logic.forwarder.loyaltte(didFail: .server(status: 503, code: "X", message: "down"))
        XCTAssertEqual(events.map { $0["type"] as? String }, ["sessionEnded", "paused", "unsupportedVersion", "error"])
        XCTAssertEqual(events[1]["reason"] as? String, "OPTED_OUT")
        XCTAssertEqual(events[1]["paused"] as? Bool, true)
        XCTAssertEqual(events[2]["minSupportedVersion"] as? String, "2.0.0")
        XCTAssertEqual(events[3]["code"] as? String, "SERVER_ERROR")
        XCTAssertEqual(events[3]["status"] as? Int, 503)
    }
}
