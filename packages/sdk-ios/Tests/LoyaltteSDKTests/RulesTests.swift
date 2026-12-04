import XCTest

@testable import LoyaltteSDK

/// The numbers of contract/rules/*.json, turned into tests (the same worked examples every SDK uses).
final class RetryRulesTests: XCTestCase {
    func testBackoffCeilingsMatchTheContractExamples() throws {
        let rules = try ContractFiles.json("rules/retry.json")
        let policy = RetryPolicy.fallback
        for example in rules["examples"] as! [[String: Any]] {
            let attempt = example["attempt"] as! Int
            let ceiling = example["max_ms"] as! Int
            XCTAssertEqual(policy.ceilingMs(attempt: attempt), ceiling, "attempt \(attempt)")
            XCTAssertEqual(policy.delayMs(attempt: attempt, status: 503, retryAfterSeconds: nil, unit: 0), example["min_ms"] as! Int)
            XCTAssertLessThanOrEqual(policy.delayMs(attempt: attempt, status: 503, retryAfterSeconds: nil, unit: 0.999999), ceiling)
        }
    }

    func testFullJitterSpreadsOverTheWholeRange() {
        let p = RetryPolicy.fallback
        let delays = stride(from: 0.0, to: 1.0, by: 0.05).map { p.delayMs(attempt: 3, status: nil, retryAfterSeconds: nil, unit: $0) }
        XCTAssertEqual(delays.first, 0)
        XCTAssertTrue(delays.last! > 3500 && delays.last! <= 4000)
        XCTAssertEqual(delays, delays.sorted())
    }

    func testRetryAfterIsAFloorAndCapped() throws {
        let rules = try ContractFiles.json("rules/retry.json")
        let p = RetryPolicy.fallback
        for e in rules["retry_after_examples"] as! [[String: Any]] {
            // jitter_ms is what the jitter would give: pick the unit that produces it.
            let attempt = e["attempt"] as! Int
            let jitter = Double(e["jitter_ms"] as! Int)
            let unit = jitter / Double(p.ceilingMs(attempt: attempt)) + 0.000_000_1
            let got = p.delayMs(attempt: attempt, status: 429, retryAfterSeconds: e["retry_after_seconds"] as? Int, unit: min(unit, 0.9999))
            XCTAssertEqual(got, e["wait_ms"] as! Int, "\(e)")
        }
    }

    func testRetryAfterIsIgnoredOnOtherStatuses() {
        XCTAssertEqual(RetryPolicy.fallback.delayMs(attempt: 1, status: 500, retryAfterSeconds: 30, unit: 0), 0)
    }

    func testPolicyComesFromConfig() {
        let c = RemoteConfig(json: ["retry": ["base_ms": 200, "max_ms": 900, "multiplier": 3, "max_attempts": 4, "retry_statuses": [503], "honour_retry_after": false]])
        XCTAssertEqual(c.retry.ceilingMs(attempt: 1), 200)
        XCTAssertEqual(c.retry.ceilingMs(attempt: 2), 600)
        XCTAssertEqual(c.retry.ceilingMs(attempt: 3), 900)
        XCTAssertEqual(c.retry.maxAttempts, 4)
        XCTAssertTrue(c.retry.isRetryable(status: 503))
        XCTAssertFalse(c.retry.isRetryable(status: 500))
        XCTAssertEqual(c.retry.delayMs(attempt: 1, status: 503, retryAfterSeconds: 99, unit: 0), 0)
    }

    func testRetryableStatusesAreTheContractsOnes() throws {
        let rules = try ContractFiles.json("rules/retry.json")
        XCTAssertEqual(rules["retryable"] != nil, true)
        for status in [408, 425, 429, 500, 502, 503, 504] { XCTAssertTrue(RetryPolicy.fallback.isRetryable(status: status)) }
        for status in [400, 401, 403, 404, 409, 413] { XCTAssertFalse(RetryPolicy.fallback.isRetryable(status: status)) }
    }
}

final class IdsRulesTests: XCTestCase {
    func testInstallIdMatchesTheContractFormat() throws {
        let rules = try ContractFiles.json("rules/ids.json")
        let pattern = (rules["install_id"] as! [String: Any])["format"] as! String
        let ids = (0..<50).map { _ in LoyaltteCore.makeInstallId() }
        XCTAssertEqual(Set(ids).count, 50)
        for id in ids {
            XCTAssertNotNil(id.range(of: pattern, options: .regularExpression), id)
            XCTAssertTrue(id.hasPrefix("inst_"))
            XCTAssertGreaterThanOrEqual(id.count - 5, 22)
        }
    }
}

final class IdentityVectorTests: XCTestCase {
    /// The brand's server makes the signature; these are the contract's vectors for it (the SDK only passes it on).
    func testHMACVectors() throws {
        let rules = try ContractFiles.json("rules/identity.json")
        let secret = rules["secret"] as! String
        for v in rules["vectors"] as! [[String: Any]] {
            let customer = v["customer_id"] as! String, ts = v["timestamp"] as! Int, install = v["install_id"] as! String
            XCTAssertEqual(BrandServer.plain(secret: secret, customer: customer, timestamp: ts), v["plain"] as? String, customer)
            XCTAssertEqual(BrandServer.installBound(secret: secret, customer: customer, timestamp: ts, install: install), v["install_bound"] as? String, customer)
        }
    }

    func testIdentifySendsTheSignatureBoundToTheInstall() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        let install = h.core.installIdBox.value
        let sig = BrandServer.installBound(secret: "s", customer: "KAV-1029", timestamp: 1_794_000_000, install: install)
        let result = try await h.core.identify(customerId: "KAV-1029", signature: sig, timestamp: 1_794_000_000)
        XCTAssertEqual(result.status, .signedIn)
        XCTAssertEqual(result.firstName, "Asha")
        let sent = t.requests("identify").first!.body
        XCTAssertEqual(sent["bind"] as? String, "install")
        XCTAssertEqual(sent["install_id"] as? String, install)
        XCTAssertEqual(sent["signature"] as? String, sig)
        XCTAssertEqual(sent["timestamp"] as? Int, 1_794_000_000)
        XCTAssertNil(sent["app_key"], "the key travels in a header, never the body")
    }

    func testIdentifyRefusesAMalformedSignatureWithoutSendingIt() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        for bad in ["", "abc", String(repeating: "Z", count: 64), String(repeating: "A", count: 64)] {
            do { _ = try await h.core.identify(customerId: "c1", signature: bad, timestamp: 1); XCTFail("accepted \(bad)") }
            catch let e as LoyaltteError { XCTAssertEqual(e.code, "INVALID_ARGUMENT") }
        }
        XCTAssertTrue(t.requests("identify").isEmpty)
    }

    func testIdentifyFailsFastOfflineAndNeverQueues() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        let before = t.requests.count
        do { _ = try await h.core.identify(customerId: "c1", signature: String(repeating: "a", count: 64), timestamp: 1); XCTFail() }
        catch let e as LoyaltteError { XCTAssertEqual(e, .noConnection) }
        XCTAssertEqual(t.requests.count, before)
    }

    func testRefusedSignatureIsReportedAsSuch() async throws {
        let t = ScriptedTransport()
        t.override = { op, _, _ in op == "identify" ? ScriptedTransport.problem(403, "FORBIDDEN", "The signature doesn't match.") : nil }
        let h = Harness(transport: t)
        await h.core.start()
        do { _ = try await h.core.identify(customerId: "c1", signature: String(repeating: "a", count: 64), timestamp: 1); XCTFail() }
        catch let e as LoyaltteError { XCTAssertEqual(e.code, "FORBIDDEN") }
        let d = await h.core.diagnostics()
        XCTAssertFalse(d.hasSession)
    }
}

final class BatchingRulesTests: XCTestCase {
    /// Tracks `queued` events offline, then comes online and flushes: the requests must be the contract's.
    private func requests(queued: Int, batchSize: Int) async -> [Int] {
        let t = ScriptedTransport()
        t.override = { op, _, _ in
            op == "config" ? ScriptedTransport.json(200, ["config_version": 1, "sdk": [String: Any](), "features": [String: Bool](),
                "events": ["batch_size": batchSize, "flush_interval_seconds": 30, "max_batch_size": 100, "max_queue_size": 1000, "max_body_bytes": 65536, "max_event_age_days": 7],
                "retry": [String: Any](), "identity": [String: Any](), "push": [String: Any]()]) : nil
        }
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        for _ in 0..<queued { h.core.track("page_viewed", properties: [:]) }
        await h.settle()
        XCTAssertTrue(t.requests("events").isEmpty, "nothing is sent while offline")
        h.network.set(online: true)
        await h.settle()
        await h.core.flush()
        return t.requests("events").map { ($0.body["events"] as! [Any]).count }
    }

    func testContractExamples() async throws {
        let rules = try ContractFiles.json("rules/batching.json")
        for e in rules["examples"] as! [[String: Any]] {
            let queued = e["queued"] as! Int, size = e["batch_size"] as! Int
            let expected = e["requests"] as! [Int]
            if expected.isEmpty { continue }  // "no trigger has fired": covered by testBelowBatchSizeWaitsForATrigger
            let got = await requests(queued: queued, batchSize: size)
            XCTAssertEqual(got, expected, "\(queued) queued, batch_size \(size)")
        }
    }

    func testBelowBatchSizeWaitsForATrigger() async {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        for _ in 0..<19 { h.core.track("page_viewed", properties: [:]) }
        await h.settle()
        XCTAssertTrue(t.requests("events").isEmpty)
        h.core.track("page_viewed", properties: [:])  // the 20th reaches batch_size
        await h.settle()
        XCTAssertEqual(t.requests("events").map { ($0.body["events"] as! [Any]).count }, [20])
    }

    func testOneEventGoesOutOnFlush() async {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        XCTAssertTrue(t.requests("events").isEmpty)
        await h.core.flush()
        XCTAssertEqual(t.requests("events").count, 1)
    }

    func testIntervalTimerFlushesWhileInTheForeground() async {
        let t = ScriptedTransport()
        let h = Harness(transport: t, runsTimer: true)
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        XCTAssertTrue(t.requests("events").isEmpty)
        // the timer sleeps on the fake clock: 30 s later it flushes
        _ = await waitFor { h.clock.sleeperCount > 0 }
        h.clock.advance(seconds: 30)
        let sent = await waitFor { t.requests("events").count == 1 }
        XCTAssertTrue(sent)
        await h.core.shutdown()
    }

    func testABodyOverTheLimitIsSplit() async {
        let t = ScriptedTransport()
        t.override = { op, _, _ in
            op == "config" ? ScriptedTransport.json(200, ["config_version": 1, "sdk": [String: Any](), "features": [String: Bool](),
                "events": ["batch_size": 100, "flush_interval_seconds": 30, "max_batch_size": 100, "max_queue_size": 1000, "max_body_bytes": 4000, "max_event_age_days": 7],
                "retry": [String: Any](), "identity": [String: Any](), "push": [String: Any]()]) : nil
        }
        let h = Harness(transport: t)
        await h.core.start()
        for i in 0..<30 { h.core.track("page_viewed", properties: ["sku": String(repeating: "x", count: 150), "n": i]) }
        await h.settle()
        await h.core.flush()
        let sizes = t.requests("events").map { ($0.body["events"] as! [Any]).count }
        XCTAssertEqual(sizes.reduce(0, +), 30)
        XCTAssertTrue(sizes.count > 1)
        for r in t.requests("events") {
            XCTAssertLessThanOrEqual((try? JSONSerialization.data(withJSONObject: r.body).count) ?? 0, 4000)
        }
    }
}
