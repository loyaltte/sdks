import CryptoKit
import XCTest

@testable import LoyaltteSDK

/// The scenario player: reads contract/scenarios/*.json, maps each neutral verb onto the SDK's engine
/// (real HTTP to the mock, fake clock and network), then compares the SDK with `/__mock/state` and `/__mock/requests`.
final class ContractScenarioTests: XCTestCase {
    private var sdkHarness: Harness!
    private var thrown: LoyaltteError?
    private var lastScenario = ""

    override func setUp() async throws {
        try await MockServer.requireRunning()
        try await MockServer.reset()
    }

    func testEveryScenarioPasses() async throws {
        let files = try ContractFiles.names("scenarios")
        XCTAssertGreaterThanOrEqual(files.count, 10)
        var passed = 0
        for file in files {
            let scenario = try ContractFiles.json("scenarios/\(file)")
            try await MockServer.reset()
            let problems = await play(scenario)
            if problems.isEmpty { passed += 1 } else { XCTFail("scenario \(file): \(problems.joined(separator: "; "))") }
            print("scenario \(problems.isEmpty ? "ok  " : "FAIL") \(scenario["name"] as! String)")
        }
        print("CONTRACT SCENARIOS: \(passed)/\(files.count) passed")
        XCTAssertEqual(passed, files.count)
    }

    // MARK: player

    private func sha256Hex(_ s: String) -> String { SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined() }

    private func play(_ scenario: [String: Any]) async -> [String] {
        var problems: [String] = []
        thrown = nil
        sdkHarness = nil
        for step in scenario["steps"] as! [[String: Any]] {
            let (verb, argument) = step.first!
            let args = argument as? [String: Any] ?? [:]
            do { try await run(verb, args) } catch { problems.append("\(verb): \(error)") }
        }
        if let h = sdkHarness {
            await h.settle()
            problems += await check(scenario["expect"] as? [String: Any] ?? [:], h)
            await h.core.shutdown()
        }
        return problems
    }

    private func run(_ verb: String, _ a: [String: Any]) async throws {
        switch verb {
        case "init":
            if let config = a["config"] as? [String: Any] { try await MockServer.post("__mock/config", config) }
            let h = Harness(transport: URLSessionTransport(), random: FixedRandom([0.5, 0.25, 0.9, 0.1]), sdk: a["sdk"] as! String,
                            runsTimer: false, baseURL: MockServer.baseURL, key: MockServer.key)
            sdkHarness = h
            await h.core.start()
        case "track":
            let h = sdkHarness!
            let count = a["count"] as? Int ?? 1
            for _ in 0..<count { h.core.track(a["name"] as! String, properties: a["properties"] as? [String: Any] ?? [:]) }
            await h.settle()
        case "flush":
            let h = sdkHarness!
            let task = Task { await h.core.flush() }
            await h.settle()
            _ = task  // may still be waiting out a backoff on the fake clock: advance_time finishes it
        case "network":
            sdkHarness.network.set(online: (a["state"] as! String) == "online")
            await sdkHarness.settle()
        case "restart_app":
            await sdkHarness.restart()
            await sdkHarness.settle()
        case "advance_time":
            await sdkHarness.advanceTime(seconds: Double(a["seconds"] as! Int))
        case "background":
            sdkHarness.core.appDidEnterBackground()
            await sdkHarness.settle()
        case "register_push":
            // the scenario's token is a string: make it a 64-character hex like an APNs token
            await sdkHarness.core.setPushToken(hex: sha256Hex(a["token"] as! String), permission: PushPermission(rawValue: a["permission"] as? String ?? "granted"))
            await sdkHarness.settle()
        case "identify":
            // The brand's server signs; the SDK only passes it on.
            let h = sdkHarness!
            let ts = Int(Date().timeIntervalSince1970)
            let customer = (a["customer"] as! String) == "unknown" ? MockServer.unknownCustomer : (a["customer"] as! String)
            let install = h.core.installIdBox.value
            let signature = (a["bind"] as? String) == "install"
                ? BrandServer.installBound(secret: MockServer.identifySecret, customer: customer, timestamp: ts, install: install)
                : BrandServer.plain(secret: MockServer.identifySecret, customer: customer, timestamp: ts)
            do { _ = try await h.core.identify(customerId: customer, signature: signature, timestamp: ts) }
            catch let e as LoyaltteError { thrown = e }
        case "sign_out":
            await sdkHarness.core.signOut()
        case "mock":
            try await MockServer.post("__mock/\(a["path"] as! String)", a["body"] as? [String: Any] ?? [:])
        case "call":
            do {
                switch a["name"] as! String {
                case "getInbox": _ = try await sdkHarness.core.inbox(before: nil)
                case "getMember": _ = try await sdkHarness.core.member()
                default: throw XCTSkip("unknown call \(a["name"] ?? "")")
                }
            } catch let e as LoyaltteError { thrown = e }
        default:
            throw NSError(domain: "scenario", code: 1, userInfo: [NSLocalizedDescriptionKey: "unknown verb \(verb)"])
        }
    }

    // MARK: expectations

    private func check(_ expect: [String: Any], _ h: Harness) async -> [String] {
        var problems: [String] = []
        let state = (try? await MockServer.state()) ?? [:]
        let requests = (try? await MockServer.requests()) ?? []
        let d = await h.core.diagnostics()
        let status = await h.core.currentStatus()

        if let mock = expect["mock"] as? [String: Any] {
            let stored = state["events"] as? [[String: Any]] ?? []
            if let events = mock["events"] as? [String: Any] {
                if let n = events["count"] as? Int, stored.count != n { problems.append("mock stored \(stored.count) events, expected \(n)") }
                if events["ids_unique"] as? Bool == true, Set(stored.compactMap { $0["id"] as? String }).count != stored.count { problems.append("event ids not unique") }
            }
            for (op, want) in (mock["requests"] as? [String: Any]) ?? [:] {
                let w = want as! [String: Any]
                let mine = requests.filter { $0["operationId"] as? String == op }
                if let n = w["count"] as? Int, mine.count != n { problems.append("\(op): \(mine.count) requests, expected \(n)") }
                if let sizes = w["batch_sizes"] as? [Int] {
                    let got = mine.map { (($0["body"] as? [String: Any])?["events"] as? [Any])?.count ?? 0 }
                    if got != sizes { problems.append("\(op) batch sizes \(got), expected \(sizes)") }
                }
            }
            if let headers = mock["request_headers"] as? [String: String] {
                if requests.isEmpty { problems.append("no requests were made") }
                for r in requests {
                    if let pattern = headers["sdk"], (r["sdk"] as? String)?.range(of: pattern, options: .regularExpression) == nil {
                        problems.append("sdk header \(r["sdk"] ?? "nil") !~ \(pattern) on \(r["operationId"] ?? "")")
                    }
                    if let key = headers["key"], r["key"] as? String != key { problems.append("key header wrong on \(r["operationId"] ?? "")") }
                }
            }
        }
        if let sdk = expect["sdk"] as? [String: Any] {
            if let n = sdk["queue_length"] as? Int, d.queueLength != n { problems.append("queue_length \(d.queueLength), expected \(n)") }
            if let n = sdk["dropped_oldest"] as? Int, d.droppedOldest != n { problems.append("dropped_oldest \(d.droppedOldest), expected \(n)") }
            if let waits = sdk["waits_ms"] as? [[String: Any]] {
                if d.waitsMs.count != waits.count { problems.append("waits \(d.waitsMs), expected \(waits.count) entries") }
                else {
                    for (got, range) in zip(d.waitsMs, waits) where got < (range["min"] as! Int) || got > (range["max"] as! Int) {
                        problems.append("wait \(got) ms outside \(range)")
                    }
                }
            }
            if let s = sdk["session"] as? String, s == "absent", d.hasSession { problems.append("a session is still held") }
            if let code = sdk["error"] as? String, thrown?.code != code { problems.append("error \(thrown?.code ?? "none"), expected \(code)") }
            if let supported = sdk["supported"] as? Bool, status.isSupported != supported { problems.append("supported \(String(describing: status.isSupported))") }
            if let min = sdk["min_supported_version"] as? String, status.minSupportedVersion != min { problems.append("min_supported_version \(String(describing: status.minSupportedVersion))") }
        }
        return problems
    }
}
