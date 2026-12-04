import XCTest

@testable import LoyaltteSDK

final class CoreBehaviourTests: XCTestCase {
    // MARK: headers, key, install secret

    func testEveryRequestCarriesTheKeyAndSDKHeaders() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        await h.core.flush()
        XCTAssertGreaterThanOrEqual(t.requests.count, 3)
        for r in t.requests {
            XCTAssertEqual(r.headers["X-Loyaltte-Key"], "lak_test_key_0001", r.op)
            XCTAssertEqual(r.headers["X-Loyaltte-SDK"], "ios/\(LoyaltteVersion.current)", r.op)
            XCTAssertNil(r.body["app_key"], "the key is a header, not in the body")
        }
    }

    func testFirstRegistrationAsksForTheInstallSecretAndLaterCallsSendIt() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        let first = t.requests("devices").first!
        XCTAssertEqual(first.body["request_device_secret"] as? Bool, true)
        XCTAssertEqual(first.body["platform"] as? String, "ios")
        XCTAssertEqual(first.body["provider"] as? String, "apns")
        XCTAssertNil(first.headers["X-Loyaltte-Device-Secret"])
        let d = await h.core.diagnostics()
        XCTAssertTrue(d.hasDeviceSecret)
        XCTAssertEqual(h.secrets.get(SecretAccount.deviceSecret(d.installId)), "lds_test_secret", "kept in the secret store (Keychain in production)")
        h.core.track("app_opened", properties: [:])
        await h.settle()
        await h.core.flush()
        XCTAssertEqual(t.requests("events").first?.headers["X-Loyaltte-Device-Secret"], "lds_test_secret")
        // and not on disk in plain text
        let state = try? String(contentsOf: h.directory.appendingPathComponent("state.json"), encoding: .utf8)
        XCTAssertFalse(state?.contains("lds_test_secret") ?? true)
    }

    func testTheSecretSurvivesARestartAndIsNotAskedForAgain() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        let install = h.core.installIdBox.value
        await h.restart()
        XCTAssertEqual(h.core.installIdBox.value, install)
        XCTAssertEqual(t.requests("devices").count, 1, "already registered: nothing to say again")
    }

    func testALostSecretMakesANewInstall() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        let install = h.core.installIdBox.value
        h.secrets.removeAll()  // the Keychain item is gone
        await h.restart()
        XCTAssertNotEqual(h.core.installIdBox.value, install)
        XCTAssertEqual(t.requests("devices").count, 2)
        XCTAssertEqual(t.requests("devices").last?.body["request_device_secret"] as? Bool, true)
    }

    func testAServerSideSecretMismatchResetsTheInstallAndKeepsTheEvents() async throws {
        let t = ScriptedTransport()
        let bad = Box(true)
        t.override = { op, _, _ in op == "events" && bad.value ? { bad.value = false; return ScriptedTransport.problem(403, "FORBIDDEN", "This install's secret is missing or wrong.") }() : nil }
        let h = Harness(transport: t)
        await h.core.start()
        let install = h.core.installIdBox.value
        h.core.track("app_opened", properties: [:])
        await h.settle()
        await h.core.flush()
        XCTAssertNotEqual(h.core.installIdBox.value, install)
        let d = await h.core.diagnostics()
        XCTAssertEqual(d.queueLength, 0, "the event was delivered under the new install")
        XCTAssertEqual(t.requests("events").count, 2)
    }

    func testAnOtherwiseUnexplained403DoesNotWipeTheInstall() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in op == "events" ? ScriptedTransport.problem(403, "FORBIDDEN", "Blocked by proxy") : nil }
        let h = Harness(transport: t)
        await h.core.start()
        let install = h.core.installIdBox.value
        h.core.track("app_opened", properties: [:])
        await h.settle()
        await h.core.flush()
        XCTAssertEqual(h.core.installIdBox.value, install)
        XCTAssertNotNil(h.secrets.get(SecretAccount.deviceSecret(install)))
    }

    func testHugeServerNumbersAreClampedNotTrapped() {
        let c = RemoteConfig(json: ["events": ["batch_size": 1e30, "flush_interval_seconds": 9.2e18], "retry": ["max_attempts": 1e30, "base_ms": 0, "max_ms": 1e30]])
        XCTAssertLessThanOrEqual(c.retry.maxAttempts, 20)
        XCTAssertGreaterThanOrEqual(c.retry.baseMs, 100)
        XCTAssertEqual(RetryPolicy.fallback.delayMs(attempt: 1, status: 429, retryAfterSeconds: Int.max, unit: 0), 3_600_000)
    }

    // MARK: pushes

    func testPushTokenIsRegisteredAsHexWithThePermission() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.setPushToken(hex: hexString(Data([0xAB, 0x01, 0xFF])), permission: .provisional)
        let last = t.requests("devices").last!
        XCTAssertEqual(last.body["token"] as? String, "ab01ff")
        XCTAssertEqual(last.body["push_permission"] as? String, "provisional")
        XCTAssertEqual(last.body["app_version"] as? String, "2.3.4")
        XCTAssertNil(last.body["request_device_secret"], "already has the secret")
        await h.core.setPushToken(hex: "ab01ff", permission: .provisional)
        XCTAssertEqual(t.requests("devices").count, 2, "an unchanged token sends nothing")
    }

    func testPushStateCallsWaitOfflineAndOnlyTheLatestIsSent() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        await h.core.setPushToken(hex: "aa", permission: .granted)
        await h.core.setPushToken(hex: "bb", permission: .granted)
        await h.core.setPushToken(hex: "cc", permission: .denied)
        XCTAssertEqual(t.requests("devices").count, 1)
        h.network.set(online: true)
        _ = await waitFor { t.requests("devices").count == 2 }
        await h.settle()
        XCTAssertEqual(t.requests("devices").count, 2)
        XCTAssertEqual(t.requests("devices").last?.body["token"] as? String, "cc")
        XCTAssertEqual(t.requests("devices").last?.body["push_permission"] as? String, "denied")
    }

    func testReceiptsAreKeptUntilSentAndCappedAt200() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        for i in 0..<230 { await h.core.recordReceipt(kind: "delivered", messageId: String(format: "msg-%06d", i), action: nil) }
        var d = await h.core.diagnostics()
        XCTAssertEqual(d.pendingReceipts, 200)
        h.network.set(online: true)
        _ = await waitFor { t.requests("receipts").count == 200 }
        XCTAssertEqual(t.requests("receipts").count, 200)
        XCTAssertEqual(t.requests("receipts").first?.body["message_id"] as? String, "msg-000030", "the oldest 30 were dropped")
        d = await h.core.diagnostics()
        XCTAssertEqual(d.pendingReceipts, 0)
    }

    func testAReceiptWithAnUnusableMessageIdIsIgnored() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.recordReceipt(kind: "opened", messageId: "../etc", action: "b1")
        await h.core.recordReceipt(kind: "opened", messageId: "msg-123456", action: "b1")
        XCTAssertEqual(t.requests("receipts").count, 1)
        XCTAssertEqual(t.requests("receipts").first?.body["action"] as? String, "b1")
    }

    // MARK: server answers

    func testServerErrorsAreRetriedWithBackoffThenTheBatchStaysQueued() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in op == "events" ? ScriptedTransport.problem(503, "UNAVAILABLE") : nil }
        let h = Harness(transport: t, random: FixedRandom([0.99]))
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        let flush = Task { await h.core.flush() }
        for expected in 1...7 {
            _ = await waitFor { h.clock.sleeperCount == 1 && t.requests("events").count == expected }
            h.clock.advance(seconds: 61)
        }
        await flush.value
        XCTAssertEqual(t.requests("events").count, 8, "max_attempts is 8")
        let d = await h.core.diagnostics()
        XCTAssertEqual(d.queueLength, 1, "never dropped because of server trouble")
        XCTAssertEqual(d.waitsMs.count, 7)
        for (i, w) in d.waitsMs.enumerated() { XCTAssertLessThanOrEqual(w, RetryPolicy.fallback.ceilingMs(attempt: i + 1)) }
        XCTAssertEqual(d.waitsMs.last, Int(Double(60_000) * 0.99))
    }

    func testRetryAfterIsHonoured() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, n in op == "events" && n == 1 ? ScriptedTransport.problem(429, "TOO_MANY_REQUESTS", headers: ["retry-after": "30"]) : nil }
        let h = Harness(transport: t, random: FixedRandom([0.1]))
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        let flush = Task { await h.core.flush() }
        _ = await waitFor { h.clock.sleeperCount == 1 }
        h.clock.advance(seconds: 29)
        try? await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(t.requests("events").count, 1, "still waiting at 29 s")
        h.clock.advance(seconds: 2)
        await flush.value
        XCTAssertEqual(t.requests("events").count, 2)
        let d = await h.core.diagnostics()
        XCTAssertEqual(d.waitsMs, [30_000])
    }

    func testAPoisonBatchIsDroppedAndTheRestGoesOn() async throws {
        let t = ScriptedTransport()
        t.override = { op, body, _ in
            guard op == "events" else { return nil }
            let types = (body["events"] as? [[String: Any]])?.map { $0["type"] as! String } ?? []
            return types.contains("poison") ? ScriptedTransport.problem(400, "VALIDATION_ERROR", "bad") : nil
        }
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("poison", properties: [:])
        await h.settle()
        await h.core.flush()
        h.core.track("fine", properties: [:])
        await h.settle()
        await h.core.flush()
        XCTAssertEqual(t.requests("events").count, 2, "the 400 was not retried")
        let d = await h.core.diagnostics()
        XCTAssertEqual(d.queueLength, 0)
        XCTAssertEqual(d.lastError?.code, "VALIDATION_ERROR")
        XCTAssertTrue(h.events.contains { if case .failed = $0 { return true } else { return false } }, "the app is told")
    }

    func testPerEventRejectsInA200AreDroppedNotRetried() async throws {
        let t = ScriptedTransport()
        t.override = { op, body, _ in
            guard op == "events" else { return nil }
            return ScriptedTransport.json(200, ["accepted": 1, "duplicates": 0, "rejected": [["index": 0, "id": "x", "reason": "no"]], "dropped_properties": 0])
        }
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("a_event", properties: [:]); h.core.track("b_event", properties: [:])
        await h.settle()
        await h.core.flush()
        XCTAssertEqual(t.requests("events").count, 1)
        let d = await h.core.diagnostics()
        XCTAssertEqual(d.queueLength, 0)
    }

    func testModuleOffPausesEventsUntilConfigSaysOtherwise() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in op == "events" ? ScriptedTransport.problem(403, "MODULE_OFF", "off") : nil }
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        await h.core.flush()
        var d = await h.core.diagnostics()
        XCTAssertTrue(d.paused.contains(.eventsOff))
        XCTAssertEqual(d.queueLength, 1, "nothing lost")
        XCTAssertTrue(h.events.contains { if case .paused(.eventsOff) = $0 { return true } else { return false } })
        await h.core.flush()
        XCTAssertEqual(t.requests("events").count, 1, "no more sends while paused")
        t.override = nil
        _ = try? await h.core.refreshConfig()  // features.events is true again
        d = await h.core.diagnostics()
        XCTAssertTrue(d.paused.isEmpty)
        await h.core.flush()
        let after = await h.core.diagnostics()
        XCTAssertEqual(after.queueLength, 0)
    }

    func testARejectedKeyStopsEverything() async throws {
        let t = ScriptedTransport()
        t.override = { _, _, _ in ScriptedTransport.problem(404, "NOT_FOUND", "This app key isn't active.") }
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        await h.core.flush()
        let d = await h.core.diagnostics()
        XCTAssertTrue(d.paused.contains(.invalidKey))
        let n = t.requests.count
        await h.core.flush()
        XCTAssertEqual(t.requests.count, n, "a rejected key is not hammered")
        do { _ = try await h.core.refreshConfig(); XCTFail() } catch let e as LoyaltteError { XCTAssertEqual(e, .invalidKey) }
    }

    func testUnsupportedVersionIsToldToTheApp() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in
            op == "config" ? ScriptedTransport.json(200, ["config_version": 1, "sdk": ["supported": false, "min_supported_version": "1.2.0"], "features": [String: Bool](),
                "events": [String: Any](), "retry": [String: Any](), "identity": [String: Any](), "push": [String: Any]()]) : nil
        }
        let h = Harness(transport: t)
        await h.core.start()
        let status = await h.core.currentStatus()
        XCTAssertEqual(status.isSupported, false)
        XCTAssertEqual(status.minSupportedVersion, "1.2.0")
        XCTAssertTrue(h.events.contains { if case .unsupported("1.2.0") = $0 { return true } else { return false } })
    }

    // MARK: session

    private func signedIn(_ t: ScriptedTransport) async -> Harness {
        let h = Harness(transport: t)
        await h.core.start()
        _ = try? await h.core.identify(customerId: "9876500001", signature: String(repeating: "a", count: 64), timestamp: 1)
        return h
    }

    func testSessionReadsNeedASignIn() async throws {
        let h = Harness(transport: ScriptedTransport())
        await h.core.start()
        do { _ = try await h.core.member(); XCTFail() } catch let e as LoyaltteError { XCTAssertEqual(e, .notSignedIn) }
    }

    func testASessionThatEndedIsDroppedAndTheAppToldWithoutRetrying() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in
            if op == "inbox" { return ScriptedTransport.problem(404, "NOT_FOUND", "Signed out. Call identify again.") }
            return nil  // config (the key check) is fine
        }
        let h = await signedIn(t)
        let key = SecretAccount.session(h.core.installIdBox.value)
        XCTAssertNotNil(h.secrets.get(key), "the session lives in the secret store")
        do { _ = try await h.core.inbox(before: nil); XCTFail() } catch let e as LoyaltteError { XCTAssertEqual(e, .sessionEnded) }
        XCTAssertEqual(t.requests("inbox").count, 1, "no retry")
        XCTAssertNil(h.secrets.get(key))
        let d = await h.core.diagnostics()
        XCTAssertFalse(d.hasSession)
        XCTAssertTrue(h.events.contains { if case .sessionEnded = $0 { return true } else { return false } })
    }

    func testSignOutClearsLocallyEvenWhenTheServerCannotBeReached() async throws {
        let t = ScriptedTransport()
        let h = await signedIn(t)
        let install = h.core.installIdBox.value
        t.override = { op, _, _ in op == "sign-out" ? .failure("offline") : nil }
        let task = Task { await h.core.signOut() }
        for _ in 1...2 {
            _ = await waitFor { h.clock.sleeperCount == 1 }
            h.clock.advance(seconds: 61)
        }
        await task.value
        var d = await h.core.diagnostics()
        XCTAssertFalse(d.hasSession, "forgotten at once")
        XCTAssertNil(h.secrets.get(SecretAccount.session(install)))
        XCTAssertEqual(h.secrets.get(SecretAccount.pendingSignOut(install)), "sess_test", "the server call is retried later, kept in the Keychain")
        t.override = nil
        await h.core.flush()
        XCTAssertNil(h.secrets.get(SecretAccount.pendingSignOut(install)))
        let last = t.requests("sign-out").last!
        XCTAssertEqual(last.body["session"] as? String, "sess_test")
        XCTAssertNil(last.body["install_id"], "a retry must not unlink whoever signed in since")
        d = await h.core.diagnostics()
        XCTAssertFalse(d.hasSession)
    }

    func testInboxAndMemberAreParsed() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in
            switch op {
            case "inbox":
                return ScriptedTransport.json(200, ["messages": [["id": "m1", "title": "Hi", "body": "There", "image_url": NSNull(), "deep_link": "app://x", "data": ["k": "v", "n": 2], "message_id": "mid1", "created_at": "2026-12-01T10:00:00+00:00", "read": false]], "unread": 1, "more": true])
            case "member":
                return ScriptedTransport.json(200, ["first_name": "Asha", "points_balance": 1240, "points_value": "310.00", "currency": "INR", "points_expiring_soon": 200, "tier": ["name": "Gold"], "rewards": [["id": "r1"]], "vouchers": [Any](),
                    "member_card": ["code": "K7MPQ-3XR9T", "qr": ["token": "LYT1.abc", "expires_at": "2026-12-03T10:15:00+00:00", "refresh_after": "2026-12-03T10:05:00+00:00"]]])
            default: return nil
            }
        }
        let h = await signedIn(t)
        let inbox = try await h.core.inbox(before: nil)
        XCTAssertEqual(inbox.unread, 1)
        XCTAssertEqual(inbox.messages.first?.title, "Hi")
        XCTAssertEqual(inbox.messages.first?.data["n"]?.intValue, 2)
        XCTAssertNotNil(inbox.messages.first?.createdAt)
        XCTAssertEqual(inbox.nextPageCursor, "2026-12-01T10:00:00+00:00")
        let card = try await h.core.member()
        XCTAssertEqual(card.pointsBalance, 1240)
        XCTAssertEqual(card.tierName, "Gold")
        XCTAssertEqual(card.memberCode, "K7MPQ-3XR9T")
        XCTAssertEqual(card.qr?.payload, "LYT1.abc")
        XCTAssertNotNil(card.qr?.refreshAfter)
        XCTAssertEqual(card.rewards.count, 1)
    }

    // MARK: consent and opt-out

    func testOptOutStopsCollectionDeletesTheQueueAndTellsTheServer() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        h.core.track("a_event", properties: [:])
        await h.settle()
        await h.core.optOut()
        h.core.track("b_event", properties: [:])
        await h.settle()
        var d = await h.core.diagnostics()
        XCTAssertEqual(d.queueLength, 0)
        h.network.set(online: true)
        _ = await waitFor { !t.requests("opt-out").isEmpty }
        XCTAssertEqual(t.requests("opt-out").last?.body["opted_out"] as? Bool, true)
        await h.settle()
        XCTAssertTrue(t.requests("events").isEmpty, "nothing collected while opted out")
        await h.core.optIn()
        XCTAssertEqual(t.requests("opt-out").last?.body["opted_out"] as? Bool, false)
        h.core.track("c_event", properties: [:])
        await h.settle()
        d = await h.core.diagnostics()
        XCTAssertEqual(d.queueLength, 1)
    }

    func testOptOutStopsPushReceipts() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.optOut()
        await h.core.recordReceipt(kind: "delivered", messageId: "msg-123456", action: nil)
        await h.settle()
        XCTAssertTrue(t.requests("receipts").isEmpty, "no receipt leaves the phone while opted out")
    }

    func testOptOutSurvivesARestart() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.optOut()
        await h.restart()
        h.core.track("a_event", properties: [:])
        await h.settle()
        let d = await h.core.diagnostics()
        XCTAssertEqual(d.queueLength, 0)
    }

    /// The server makes a new device record (a new token, a lost install, a repeated registration) opted IN: the core
    /// must say "opted out" again right after, by itself.
    func testOptOutIsReassertedAfterEveryReRegistration() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.optOut()
        XCTAssertEqual(t.requests("opt-out").count, 1)
        // a new push token while opted out
        await h.core.setPushToken(hex: String(repeating: "ab", count: 32), permission: .granted)
        await h.settle()
        XCTAssertEqual(t.requests("opt-out").count, 2, "the new registration is followed by the opt-out")
        XCTAssertEqual(t.requests("opt-out").last?.body["opted_out"] as? Bool, true)
        let order = t.requests.map(\.op).filter { $0 == "devices" || $0 == "opt-out" }
        XCTAssertEqual(Array(order.suffix(2)), ["devices", "opt-out"])
        // and again for yet another token
        await h.core.setPushToken(hex: String(repeating: "cd", count: 32), permission: .granted)
        await h.settle()
        XCTAssertEqual(t.requests("opt-out").count, 3)
    }

    /// The registration itself carries `opted_out: true` while the customer is opted out (so the server never holds
    /// the install as opted in), and omits the field otherwise; the follow-up opt-out still runs.
    func testRegistrationWhileOptedOutCarriesTheFlagAndOptedInOmitsIt() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        XCTAssertNil(t.requests("devices").last?.body["opted_out"], "opted in: the field is omitted")
        await h.core.optOut()
        await h.core.setPushToken(hex: String(repeating: "ab", count: 32), permission: .granted)
        await h.settle()
        XCTAssertEqual(t.requests("devices").last?.body["opted_out"] as? Bool, true)
        XCTAssertEqual(t.requests("opt-out").last?.body["opted_out"] as? Bool, true, "the follow-up still runs")
        await h.core.optIn()
        await h.core.setPushToken(hex: String(repeating: "cd", count: 32), permission: .granted)
        await h.settle()
        XCTAssertNil(t.requests("devices").last?.body["opted_out"], "opted in again: omitted, never false")
    }

    func testTheFollowUpOptOutIsRetriedUntilConfirmedEvenWhenTheRegistrationCarriedTheFlag() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.optOut()
        t.override = { op, _, _ in op == "opt-out" ? .failure("offline") : nil }
        let task = Task { await h.core.setPushToken(hex: String(repeating: "ab", count: 32), permission: .granted) }
        _ = await waitFor { h.clock.sleeperCount == 1 }
        h.clock.advance(seconds: 61)
        await task.value
        XCTAssertEqual(t.requests("devices").last?.body["opted_out"] as? Bool, true)
        t.override = nil
        await h.core.shutdown()
        let before = t.requests("opt-out").count
        await h.restart()
        _ = await waitFor { t.requests("opt-out").count > before }
        XCTAssertGreaterThan(t.requests("opt-out").count, before)
    }

    func testOptOutIsReassertedWhenTheServerLosesTheInstall() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.optOut()
        // the server forgets the install: the next call about it answers 404
        let lost = Box(true)
        t.override = { op, _, _ in op == "consent" && lost.value ? ScriptedTransport.problem(404, "NOT_FOUND") : nil }
        await h.core.setPushConsent(false)
        lost.value = false
        await h.core.flush()
        await h.settle()
        let order = t.requests.map(\.op).filter { $0 == "devices" || $0 == "opt-out" || $0 == "consent" }
        XCTAssertEqual(order.last, "opt-out", "after registering again the opt-out follows")
        XCTAssertGreaterThanOrEqual(t.requests("devices").count, 2)
    }

    func testUnconfirmedOptOutIsRetriedAfterARestart() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        await h.core.optOut()
        XCTAssertTrue(t.requests("opt-out").isEmpty)
        await h.core.shutdown()
        h.network.set(online: true)
        await h.restart()
        _ = await waitFor { !t.requests("opt-out").isEmpty }
        XCTAssertEqual(t.requests("opt-out").last?.body["opted_out"] as? Bool, true)
    }

    func testOptOutThatFailedMidRegistrationIsRetriedAfterARestart() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.optOut()
        // the registration goes through, the opt-out after it does not (offline spell / crash)
        t.override = { op, _, _ in op == "opt-out" ? .failure("offline") : nil }
        let task = Task { await h.core.setPushToken(hex: String(repeating: "ab", count: 32), permission: .granted) }
        _ = await waitFor { h.clock.sleeperCount == 1 }
        h.clock.advance(seconds: 61)  // the one retry also fails
        await task.value
        t.override = nil
        await h.core.shutdown()
        let before = t.requests("opt-out").count
        await h.restart()
        _ = await waitFor { t.requests("opt-out").count > before }
        XCTAssertGreaterThan(t.requests("opt-out").count, before)
        XCTAssertEqual(t.requests("opt-out").last?.body["opted_out"] as? Bool, true)
    }

    func testPushConsentOnNeverOverridesAnOptOut() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        await h.core.optOut()
        await h.core.setPushConsent(true)
        await h.settle()
        XCTAssertTrue(t.requests("consent").allSatisfy { $0.body["push"] as? Bool != true }, "no push:true while opted out")
    }

    func testReceiptsQueuedBeforeOptOutAreNotSent() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        await h.core.recordReceipt(kind: "delivered", messageId: "msg-123456", action: nil)
        await h.core.optOut()
        h.network.set(online: true)
        await h.core.flush()
        await h.settle()
        XCTAssertTrue(t.requests("receipts").isEmpty)
    }

    func testChannelConsentNeedsASession() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in op == "consent" ? ScriptedTransport.json(200, ["channels": [["channel": "sms", "subscribed": true, "status": "opted_in"]]]) : nil }
        let h = Harness(transport: t)
        await h.core.start()
        do { _ = try await h.core.setChannelConsent([.sms: true]); XCTFail() } catch let e as LoyaltteError { XCTAssertEqual(e, .notSignedIn) }
        _ = try? await h.core.identify(customerId: "c1", signature: String(repeating: "a", count: 64), timestamp: 1)
        let r = try await h.core.setChannelConsent([.sms: true])
        XCTAssertEqual(r.channels.first?.channel, "sms")
        XCTAssertEqual(t.requests("consent").last?.body["session"] as? String, "sess_test")
    }

    func testPushConsentIsQueuedUntilSent() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        await h.core.setPushConsent(false)
        XCTAssertTrue(t.requests("consent").isEmpty)
        h.network.set(online: true)
        _ = await waitFor { !t.requests("consent").isEmpty }
        XCTAssertEqual(t.requests("consent").first?.body["push"] as? Bool, false)
    }

    // MARK: config

    func testConfigIsCachedAndUsedWhenTheServerCannotBeReached() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in
            op == "config" ? ScriptedTransport.json(200, ["config_version": 5, "sdk": [String: Any](), "features": [String: Bool](),
                "events": ["batch_size": 3, "flush_interval_seconds": 9, "max_batch_size": 100, "max_queue_size": 1000, "max_body_bytes": 65536, "max_event_age_days": 7],
                "retry": [String: Any](), "identity": [String: Any](), "push": [String: Any]()]) : nil
        }
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        await h.restart()  // offline start: the stored config (batch of 3) applies
        h.network.set(online: true)
        for _ in 0..<3 { h.core.track("page_viewed", properties: [:]) }
        await h.settle()
        XCTAssertEqual(t.requests("events").map { ($0.body["events"] as! [Any]).count }, [3])
    }

    func testConfigIsReadAtMostOncePerHour() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        for _ in 0..<5 { await h.core.flush() }
        XCTAssertEqual(t.requests("config").count, 1)
        h.clock.advance(seconds: 3601)
        h.core.track("a_event", properties: [:])
        await h.core.flush()
        XCTAssertEqual(t.requests("config").count, 2)
    }

    func testAMissingConfigFallsBackToTheContractNumbers() {
        let c = RemoteConfig(json: [:])
        XCTAssertEqual(c.effectiveBatchSize, 20)
        XCTAssertEqual(c.flushIntervalSeconds, 30)
        XCTAssertEqual(c.maxQueueSize, 1000)
        XCTAssertEqual(c.maxBodyBytes, 65536)
        XCTAssertEqual(RemoteConfig(json: ["events": ["batch_size": 500, "max_batch_size": 100]]).effectiveBatchSize, 100, "batch_size is capped at max_batch_size")
    }

    func testBackgroundFlushSendsWhatIsQueued() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        h.core.appDidEnterBackground()
        _ = await waitFor { t.requests("events").count == 1 }
        XCTAssertEqual(t.requests("events").count, 1)
    }

    func testBackgroundTimeRunningOutStopsRetrying() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in op == "events" ? ScriptedTransport.problem(503, "UNAVAILABLE") : nil }
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        await h.core.flushForBackground(expired: { true })
        XCTAssertLessThanOrEqual(t.requests("events").count, 1, "when time is up there is no waiting for a retry")
        let d = await h.core.diagnostics()
        XCTAssertEqual(d.queueLength, 1)
    }
}
