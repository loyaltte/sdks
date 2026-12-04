import CryptoKit
import Foundation
import XCTest

@testable import LoyaltteSDK

// MARK: fakes

/// A clock tests move by hand: `sleep` returns only when `advance` has gone far enough.
final class FakeClock: LoyaltteClock, @unchecked Sendable {
    private let lock = NSLock()
    private var elapsed: Double = 0
    private let start: Date
    private var sleepers: [(id: Int, deadline: Double, cont: CheckedContinuation<Void, Error>)] = []
    private var nextId = 0

    init(start: Date = Date()) { self.start = start }

    func now() -> Date { lock.lock(); defer { lock.unlock() }; return start.addingTimeInterval(elapsed) }

    var sleeperCount: Int { lock.lock(); defer { lock.unlock() }; return sleepers.count }

    private func newId() -> Int { lock.lock(); defer { lock.unlock() }; nextId += 1; return nextId }
    private func add(_ id: Int, _ ms: Int, _ c: CheckedContinuation<Void, Error>) {
        lock.lock(); sleepers.append((id, elapsed + Double(ms) / 1000, c)); lock.unlock()
    }
    private func cancel(_ id: Int) {
        lock.lock()
        let hit = sleepers.firstIndex { $0.id == id }.map { sleepers.remove(at: $0) }
        lock.unlock()
        hit?.cont.resume(throwing: CancellationError())
    }

    func sleep(milliseconds: Int) async throws {
        let id = newId()
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in add(id, milliseconds, c) }
        } onCancel: { cancel(id) }
    }

    /// Seconds until the earliest sleeper is due (nil: nobody is sleeping).
    var nextDeadlineIn: Double? {
        lock.lock(); defer { lock.unlock() }
        return sleepers.map { $0.deadline - elapsed }.min()
    }

    func advance(seconds: Double) {
        lock.lock()
        elapsed += seconds
        let due = sleepers.filter { $0.deadline <= elapsed }
        sleepers.removeAll { $0.deadline <= elapsed }
        lock.unlock()
        due.forEach { $0.cont.resume() }
    }
}

final class FakeNetwork: NetworkMonitoring, @unchecked Sendable {
    private let lock = NSLock()
    private var online = true
    private var handler: (@Sendable () -> Void)?
    var isOnline: Bool { lock.lock(); defer { lock.unlock() }; return online }
    func onRegained(_ handler: @escaping @Sendable () -> Void) { lock.lock(); self.handler = handler; lock.unlock() }
    func set(online now: Bool) {
        lock.lock(); let was = online; online = now; let h = handler; lock.unlock()
        if now, !was { h?() }
    }
}

/// Repeatable "randomness": a fixed value, or a seeded sequence.
final class FixedRandom: RandomSource, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [Double]
    private var index = 0
    init(_ values: [Double]) { self.values = values }
    func unit() -> Double {
        lock.lock(); defer { lock.unlock() }
        defer { index += 1 }
        return values[index % values.count]
    }
}

struct FixedPermission: PermissionProviding {
    var value: PushPermission = .granted
    func current() async -> PushPermission { value }
}

/// A transport that answers like the server unless a test overrides a route; records every request.
final class ScriptedTransport: HTTPTransport, @unchecked Sendable {
    struct Recorded {
        let op: String
        let headers: [String: String]
        let body: [String: Any]
    }

    private let lock = NSLock()
    private var recorded: [Recorded] = []
    /// Per route (path after /sdk/), called for each request; return nil for the default answer.
    var override: (@Sendable (_ op: String, _ body: [String: Any], _ n: Int) -> HTTPOutcome?)?
    private var counts: [String: Int] = [:]

    var requests: [Recorded] { lock.lock(); defer { lock.unlock() }; return recorded }
    func requests(_ op: String) -> [Recorded] { requests.filter { $0.op == op } }

    static func json(_ status: Int, _ object: Any, headers: [String: String] = [:]) -> HTTPOutcome {
        .response(status: status, headers: headers, body: (try? JSONSerialization.data(withJSONObject: object)) ?? Data())
    }

    static func problem(_ status: Int, _ code: String, _ message: String = "problem", headers: [String: String] = [:]) -> HTTPOutcome {
        json(status, ["error": ["code": code, "message": message, "requestId": "req_test"]], headers: headers)
    }

    private func record(_ r: Recorded) -> Int {
        lock.lock(); defer { lock.unlock() }
        recorded.append(r)
        counts[r.op, default: 0] += 1
        return counts[r.op]!
    }

    func send(_ request: HTTPRequestSpec) async -> HTTPOutcome {
        let path = request.url.path.replacingOccurrences(of: "/api/v1/sdk/", with: "")
        let body = (request.body.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
        let n = record(Recorded(op: path, headers: request.headers, body: body))
        if let o = override?(path, body, n) { return o }
        switch path {
        case "config":
            return Self.json(200, ["config_version": 1, "sdk": [String: Any](), "features": ["events": true, "push": true],
                "events": ["batch_size": 20, "flush_interval_seconds": 30, "max_batch_size": 100, "max_queue_size": 1000, "max_body_bytes": 65536, "max_event_age_days": 7],
                "retry": ["base_ms": 1000, "max_ms": 60000, "multiplier": 2, "jitter": "full", "max_attempts": 8, "retry_statuses": [408, 425, 429, 500, 502, 503, 504], "honour_retry_after": true],
                "identity": [String: Any](), "push": [String: Any]()])
        case "devices":
            var out: [String: Any] = ["device_id": "dev-1", "status": "active", "created": true, "linked": false, "reachable": true]
            if body["request_device_secret"] as? Bool == true { out["device_secret"] = "lds_test_secret" }
            return Self.json(200, out)
        case "events":
            return Self.json(200, ["accepted": (body["events"] as? [Any])?.count ?? 0, "duplicates": 0, "rejected": [Any](), "dropped_properties": 0])
        case "receipts": return Self.json(200, ["accepted": 1])
        case "opt-out": return Self.json(200, ["opted_out": body["opted_out"] ?? true, "reachable": false])
        case "consent": return Self.json(200, ["push": ["opted_out": false, "reachable": true]])
        case "devices/unregister": return Self.json(200, ["unregistered": true, "reachable": false])
        case "identify":
            return Self.json(200, ["status": "signed_in", "session": "sess_test", "expires_at": "2026-12-30T00:00:00+00:00", "first_name": "Asha"])
        case "sign-out": return Self.json(200, ["status": "signed_out"])
        default: return Self.problem(404, "NOT_FOUND")
        }
    }
}

// MARK: harness

/// A core wired to fakes, over a temp folder (so a "restart" can open the same files).
final class Harness: @unchecked Sendable {
    let clock = FakeClock()
    let network = FakeNetwork()
    let random: RandomSource
    let secrets = MemorySecretStore()
    let transport: HTTPTransport
    let directory: URL
    let sdk: String
    let runsTimer: Bool
    let baseURL: URL
    private let lock = NSLock()
    private var collected: [CoreEvent] = []
    var core: LoyaltteCore!

    init(transport: HTTPTransport, random: RandomSource = FixedRandom([0.5]), sdk: String = LoyalttteVersion.identifier,
         runsTimer: Bool = false, baseURL: URL = URL(string: "https://example.test")!, key: String = "lak_test_key_0001") {
        self.transport = transport
        self.random = random
        self.sdk = sdk
        self.runsTimer = runsTimer
        self.baseURL = baseURL
        self.key = key
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("lyt-test-\(UUID().uuidString)")
        core = makeCore()
    }

    let key: String

    var events: [CoreEvent] { lock.lock(); defer { lock.unlock() }; return collected }

    func makeCore() -> LoyaltteCore {
        let log = SDKLogger(level: .off)
        let deps = CoreDependencies(
            transport: transport, clock: clock, random: random, secrets: secrets,
            files: FileStore(directory: directory, log: log), network: network, permission: FixedPermission(),
            background: ImmediateRunner(), log: log)
        let settings = CoreSettings(publishableKey: key, baseURL: baseURL, sdkIdentifier: sdk, appVersion: "2.3.4", osVersion: "27.2", locale: "en_IN", runsTimer: runsTimer)
        let c = LoyaltteCore(settings: settings, deps: deps) { [weak self] e in
            guard let self else { return }
            self.lock.lock(); self.collected.append(e); self.lock.unlock()
        }
        network.onRegained { Task { await c.networkRegained() } }
        return c
    }

    func restart() async {
        await core.shutdown()
        core = makeCore()
        await core.start()
    }

    /// Waits until the core has nothing in flight: idle, or waiting out a backoff on the fake clock.
    func settle(timeout: TimeInterval = 20) async {
        let end = Date().addingTimeInterval(timeout)
        var stable = 0
        while Date() < end {
            let idle = await core.isIdle()
            if idle || clock.sleeperCount > 0 { stable += 1 } else { stable = 0 }
            if stable >= 4 { return }
            try? await Task.sleep(nanoseconds: 15_000_000)
        }
    }

    /// Moves time forward the way it really passes: waking each sleeper in turn, letting what it triggers run
    /// (a retry that fails sleeps again, and that sleep can end inside the same stretch of time).
    func advanceTime(seconds: Double) async {
        var remaining = seconds
        while remaining > 0 {
            let step = min(remaining, max(clock.nextDeadlineIn ?? remaining, 0.001))
            clock.advance(seconds: step)
            remaining -= step
            await settle()
        }
    }

    deinit {
        try? FileManager.default.removeItem(at: directory)
    }
}

// MARK: the brand's server (test only: the SDK never signs)

enum BrandServer {
    static func sign(secret: String, text: String) -> String {
        let mac = HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: SymmetricKey(data: Data(secret.utf8)))
        return mac.map { String(format: "%02x", $0) }.joined()
    }
    static func plain(secret: String, customer: String, timestamp: Int) -> String { sign(secret: secret, text: "\(customer):\(timestamp)") }
    static func installBound(secret: String, customer: String, timestamp: Int, install: String) -> String {
        sign(secret: secret, text: "\(customer):\(timestamp):\(install)")
    }
}

// MARK: files of the contract

enum ContractFiles {
    /// packages/sdk-spec/contract, found from this file's place in the repository.
    static let directory: URL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("sdk-spec/contract")

    static func json(_ relative: String) throws -> [String: Any] {
        let data = try Data(contentsOf: directory.appendingPathComponent(relative))
        return try JSONSerialization.jsonObject(with: data) as! [String: Any]
    }

    static func names(_ folder: String) throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: directory.appendingPathComponent(folder).path).filter { $0.hasSuffix(".json") }.sorted()
    }
}

func waitFor(_ timeout: TimeInterval = 10, _ condition: @escaping () async -> Bool) async -> Bool {
    let end = Date().addingTimeInterval(timeout)
    while Date() < end {
        if await condition() { return true }
        try? await Task.sleep(nanoseconds: 10_000_000)
    }
    return false
}
