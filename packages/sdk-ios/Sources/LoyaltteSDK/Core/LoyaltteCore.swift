import Foundation

/// A value several threads read (small, lock-protected).
final class Box<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: T
    init(_ value: T) { stored = value }
    var value: T {
        get { lock.lock(); defer { lock.unlock() }; return stored }
        set { lock.lock(); stored = newValue; lock.unlock() }
    }
}

/// Events tracked since the core last looked: `track()` appends here synchronously (so order and the track time
/// are exact, and the caller never waits), the core moves them into the persisted queue.
final class TrackBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var events: [QueuedEvent] = []
    func append(_ e: QueuedEvent) { lock.lock(); events.append(e); lock.unlock() }
    func drain() -> [QueuedEvent] { lock.lock(); defer { lock.unlock() }; let out = events; events = []; return out }
    var isEmpty: Bool { lock.lock(); defer { lock.unlock() }; return events.isEmpty }
}

struct CoreSettings: Sendable {
    var publishableKey: String
    var baseURL: URL
    /// `ios/1.0.0`
    var sdkIdentifier: String
    var appVersion: String?
    var osVersion: String?
    var locale: String?
    /// The flush-interval timer (tests turn it off to drive time themselves).
    var runsTimer = true
}

struct CoreDependencies: Sendable {
    var transport: HTTPTransport
    var clock: LoyaltteClock
    var random: RandomSource
    var secrets: SecretStore
    var files: FileStore
    var network: NetworkMonitoring
    var permission: PermissionProviding
    var background: BackgroundRunning
    var log: SDKLogger
}

/// Numbers the tests read to check behaviour the contract scenarios describe.
struct CoreDiagnostics: Sendable {
    var queueLength: Int
    var droppedOldest: Int
    var droppedAged: Int
    var waitsMs: [Int]
    var hasSession: Bool
    var paused: Set<LoyaltteStopReason>
    var lastError: LoyaltteError?
    var installId: String
    var hasDeviceSecret: Bool
    var pendingReceipts: Int
}

/// The engine: persisted event queue, batching, retry, state calls, session. One instance per configured SDK.
///
/// Concurrency: an actor. `track` is the only entry that is not async (it only appends to a lock-protected buffer);
/// everything else runs one step at a time on the actor, and network waits are `await`s, so the app's threads are
/// never blocked.
actor LoyaltteCore {
    // Fixed after init: readable from any thread.
    nonisolated let settings: CoreSettings
    nonisolated let deps: CoreDependencies
    nonisolated let sink: @Sendable (CoreEvent) -> Void
    nonisolated let installIdBox: Box<String>
    nonisolated let trackingEnabled: Box<Bool>
    nonisolated let signedInBox: Box<Bool>
    nonisolated let configBox: Box<SDKStatus>
    private nonisolated let buffer = TrackBuffer()
    private let builder: RequestBuilder

    private var state: PersistedState
    private var queue: [QueuedEvent]
    private var config: RemoteConfig { didSet { configBox.value = Self.status(of: config) } }
    private var session: String? { didSet { signedInBox.value = session != nil } }
    private var deviceSecret: String?
    private var paused: Set<LoyaltteStopReason> = []
    private var flushTask: Task<Void, Never>?
    private var timerTask: Task<Void, Never>?
    private var gateBusy = false
    private var gateWaiters: [CheckedContinuation<Void, Never>] = []
    private var unsupportedNotified = false
    private var stopped = false

    // diagnostics
    private var waits: [Int] = []
    private var droppedAged = 0
    private var lastError: LoyaltteError?

    /// Interactive calls (identify, inbox, member...) give up sooner than background flushes: a person is waiting.
    static let interactiveAttempts = 3
    static let configMaxAge: TimeInterval = 3600
    static let maxReceipts = 200

    init(settings: CoreSettings, deps: CoreDependencies, sink: @escaping @Sendable (CoreEvent) -> Void) {
        self.settings = settings
        self.deps = deps
        self.sink = sink
        builder = RequestBuilder(baseURL: settings.baseURL, publishableKey: settings.publishableKey, sdkIdentifier: settings.sdkIdentifier)

        var st = deps.files.readState()
        if st == nil, !deps.files.exists(FileStore.stateFile) {
            // First start of this install (or its state was lost): nothing in the Keychain can belong to it.
            deps.secrets.removeAll()
            st = PersistedState(installId: Self.makeInstallId())
        } else if st == nil {
            // Unreadable, not missing: keep the Keychain, start a new install.
            st = PersistedState(installId: Self.makeInstallId())
        }
        var s = st!
        s.publishableKey = settings.publishableKey
        s.baseURL = settings.baseURL.absoluteString
        var secret = deps.secrets.get(SecretAccount.deviceSecret(s.installId))
        if s.registered, secret == nil {
            // The install was registered but its secret is gone: it can never act for itself again. Start over
            // as a new install (rules/ids.json: "if it is lost, make a new install id and register again").
            deps.secrets.remove(SecretAccount.session(s.installId))
            s.installId = Self.makeInstallId()
            s.registered = false
            s.pendingRegistration = s.lastRegistration ?? s.pendingRegistration
            secret = nil
        }
        if !s.registered, s.pendingRegistration == nil {
            s.pendingRegistration = PendingRegistration(token: nil, permission: .notDetermined, revision: 1)
        }
        state = s
        config = s.config ?? .fallback
        queue = deps.files.readEvents()
        deviceSecret = secret
        session = deps.secrets.get(SecretAccount.session(s.installId))
        installIdBox = Box(s.installId)
        trackingEnabled = Box(!s.trackingOptedOut)
        signedInBox = Box(session != nil)
        configBox = Box(Self.status(of: config))
        deps.files.writeState(s)
    }

    static func makeInstallId() -> String {
        "inst_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    }

    // MARK: start / stop

    /// Reads the config (when stale), tells Loyaltte about this install, sends whatever is queued.
    func start() async {
        if !state.registered, state.pendingRegistration?.token == nil, var p = state.pendingRegistration {
            p.permission = await deps.permission.current()
            state.pendingRegistration = p
            persistState()
        }
        await refreshConfigIfStale()
        drainBuffer()
        await flush()
        if settings.runsTimer { startTimer() }
    }

    func shutdown() {
        stopped = true
        timerTask?.cancel(); timerTask = nil
        flushTask?.cancel()
    }

    // MARK: track

    /// Queues one event. Never blocks, never throws: a bad name is reported to the delegate and dropped.
    nonisolated func track(_ name: String, properties: [String: Any]) {
        guard trackingEnabled.value else { deps.log.debug("track ignored: the customer opted out"); return }
        if let problem = EventRules.validate(name: name) {
            deps.log.error("event dropped: \(problem.code)")
            sink(.failed(problem))
            return
        }
        let (clean, dropped) = EventRules.sanitize(properties)
        if dropped > 0 { deps.log.debug("\(name): \(dropped) properties dropped (personal data, bad key or too big)") }
        buffer.append(QueuedEvent(
            id: UUID().uuidString.lowercased(), type: name,
            at: deps.clock.now().timeIntervalSince1970, properties: clean))
        Task { await self.afterTrack() }
    }

    private func afterTrack() async {
        drainBuffer()
        if queue.count >= config.effectiveBatchSize { kickFlush() }
    }

    /// Moves tracked events into the persisted queue: oldest dropped past `max_queue_size`, aged events dropped.
    private func drainBuffer() {
        let incoming = buffer.drain()
        guard !incoming.isEmpty else { return }
        queue.append(contentsOf: incoming)
        trimQueue()
        persistQueue()
    }

    private func trimQueue() {
        let maxSize = max(1, config.maxQueueSize)
        if queue.count > maxSize {
            let over = queue.count - maxSize
            queue.removeFirst(over)
            state.droppedOldest += over
            persistState()
            deps.log.debug("queue full: dropped \(over) oldest events")
        }
    }

    private func pruneAged() {
        let cutoff = deps.clock.now().timeIntervalSince1970 - Double(config.maxEventAgeDays) * 86_400
        let before = queue.count
        queue.removeAll { $0.at < cutoff }
        if queue.count != before {
            droppedAged += before - queue.count
            persistQueue()
            deps.log.debug("dropped \(before - queue.count) events older than \(config.maxEventAgeDays) days")
        }
    }

    // MARK: flush

    /// Sends what is queued: state calls first, then events in batches. Joins a flush already in flight.
    func flush() async {
        if let t = flushTask { await t.value; return }
        let t = Task { await self.flushPass(expired: { false }) }
        flushTask = t
        await t.value
        flushTask = nil
    }

    private func kickFlush() {
        guard flushTask == nil, deps.network.isOnline else { return }
        Task { await self.flush() }
    }

    /// `flush` on the way to the background: stops starting new work when the system says time is up.
    func flushForBackground(expired: @escaping @Sendable () -> Bool) async {
        if let t = flushTask { await t.value; return }
        let t = Task { await self.flushPass(expired: expired) }
        flushTask = t
        await t.value
        flushTask = nil
    }

    private func flushPass(expired: @escaping @Sendable () -> Bool) async {
        guard !stopped, !paused.contains(.invalidKey), deps.network.isOnline else {
            drainBuffer()
            return
        }
        await refreshConfigIfStale()
        drainBuffer()
        await syncState(attempts: config.retry.maxAttempts, expired: expired)
        await sendEvents(expired: expired)
    }

    private func sendEvents(expired: @escaping @Sendable () -> Bool) async {
        var recoveries = 0
        while !stopped, !expired() {
            guard !paused.contains(.eventsOff), !paused.contains(.invalidKey), config.isOn("events"), !state.trackingOptedOut else { return }
            drainBuffer()
            pruneAged()
            guard !queue.isEmpty else { return }
            let batch = nextBatch()
            let body: [String: Any] = ["install_id": state.installId, "events": batch.map(Self.wire)]
            let result = await call(.trackEvents, body, attempts: config.retry.maxAttempts, expired: expired)
            let ids = Set(batch.map(\.id))
            switch classify(result, op: .trackEvents, session: false) {
            case .done:
                queue.removeAll { ids.contains($0.id) }
                persistQueue()
            case .dropped:
                // A whole batch refused (400/413...): it would be refused again. Drop it so it can't block the queue.
                queue.removeAll { ids.contains($0.id) }
                persistQueue()
            case .secretLost where recoveries == 0:
                recoveries += 1
                await resetInstall()
                await syncState(attempts: config.retry.maxAttempts, expired: expired)
            case .deviceMissing where recoveries == 0:
                recoveries += 1
                if await keyIsRejected() { pause(.invalidKey); return }
                state.registered = false
                state.pendingRegistration = state.lastRegistration ?? PendingRegistration(token: nil, permission: .notDetermined, revision: 1)
                await syncState(attempts: config.retry.maxAttempts, expired: expired)
            default:
                return // offline, retries used up, paused: the batch stays at the front, unchanged
            }
        }
    }

    /// The next request's events: oldest first, at most `min(batch_size, max_batch_size)`, at most `max_body_bytes`.
    private func nextBatch() -> [QueuedEvent] {
        var batch = Array(queue.prefix(config.effectiveBatchSize))
        while batch.count > 1 {
            let body: [String: Any] = ["install_id": state.installId, "events": batch.map(Self.wire)]
            let size = (try? JSONSerialization.data(withJSONObject: body).count) ?? 0
            if size <= config.maxBodyBytes { break }
            batch.removeLast(max(1, batch.count / 4))
        }
        return batch
    }

    private static let isoFormatter = ISOFormatter([.withInternetDateTime, .withFractionalSeconds], timeZone: .current)

    static func wire(_ e: QueuedEvent) -> [String: Any] {
        [
            "id": e.id,
            "type": e.type,
            "occurred_at": isoFormatter.string(Date(timeIntervalSince1970: e.at)),
            "properties": e.properties.foundation,
        ]
    }

    // MARK: the HTTP call with retries

    enum CallResult {
        case ok([String: Any])
        case problem(ServerProblem)
        case network(String)
        case offline
        case cancelled
    }

    /// One call, retried per `rules/retry.json`: network errors and the configured statuses, full jitter,
    /// `Retry-After` as a floor on 429/503. Nothing is sent while the network is down.
    private func call(_ op: Operation, _ body: [String: Any]?, attempts: Int, expired: (@Sendable () -> Bool)? = nil) async -> CallResult {
        var attempt = 0
        while true {
            attempt += 1
            if Task.isCancelled || stopped { return .cancelled }
            guard deps.network.isOnline else { return .offline }
            let outcome = await deps.transport.send(builder.make(op, body: body, deviceSecret: deviceSecret))
            var last: CallResult
            var status: Int?
            var retryAfter: Int?
            switch outcome {
            case .response(let code, let headers, let data):
                if (200..<300).contains(code) {
                    let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
                    return .ok(json ?? [:])
                }
                let problem = ServerProblem(status: code, headers: headers, body: data)
                if !config.retry.isRetryable(status: code) { return .problem(problem) }
                status = code
                retryAfter = problem.retryAfter
                last = .problem(problem)
            case .failure(let message):
                last = .network(message)
            }
            if attempt >= attempts || (expired?() ?? false) { return last }
            let delay = config.retry.delayMs(attempt: attempt, status: status, retryAfterSeconds: retryAfter, unit: deps.random.unit())
            waits.append(delay)
            deps.log.debug("\(op.rawValue): retry \(attempt) in \(delay) ms")
            do { try await deps.clock.sleep(milliseconds: delay) } catch { return .cancelled }
        }
    }

    /// What a call's outcome means for whoever queued it.
    enum Verdict { case done, dropped, retryLater, stop, secretLost, deviceMissing, sessionEnded, invalidKey }

    /// Maps an outcome to what to do next, and reports what the app should hear. `session`: the call needed a session,
    /// so a 404 may mean it ended rather than the key being wrong (checked with the config call).
    private func classify(_ result: CallResult, op: Operation, session isSessionCall: Bool) -> Verdict {
        switch result {
        case .ok: return .done
        case .offline, .network, .cancelled: return .retryLater
        case .problem(let p):
            if config.retry.isRetryable(status: p.status) { return .retryLater }
            switch (p.status, p.code) {
            case (403, "MODULE_OFF"):
                // The account switched this part off: stop sending it until the next config says it is back on.
                pause(op == .trackEvents ? .eventsOff : .pushOff)
                return .stop
            case (403, _) where p.message.lowercased().contains("secret"):
                return .secretLost
            case (404, _):
                return isSessionCall ? .sessionEnded : .deviceMissing
            default:
                lastError = .rejected(status: p.status, code: p.code, message: p.message)
                deps.log.error("refused: \(p.status) \(p.code)")
                sink(.failed(lastError!))
                return .dropped
            }
        }
    }

    /// A 404 is either "this key is off" or "this thing isn't there": the config call tells which.
    private func keyIsRejected() async -> Bool {
        if case .problem(let p) = await call(.getConfig, nil, attempts: 1), p.status == 404 { return true }
        return false
    }

    private func pause(_ reason: LoyaltteStopReason) {
        if paused.insert(reason).inserted {
            deps.log.error("paused: \(reason.rawValue)")
            sink(.paused(reason))
        }
    }

    private func resume(_ reason: LoyaltteStopReason) {
        if paused.remove(reason) != nil { sink(.resumed(reason)) }
    }

    // MARK: config

    private func refreshConfigIfStale() async {
        let now = deps.clock.now().timeIntervalSince1970
        if let at = state.configFetchedAt, now - at < Self.configMaxAge, !paused.contains(.invalidKey) { return }
        _ = try? await fetchConfig(attempts: 3)
    }

    @discardableResult
    private func fetchConfig(attempts: Int) async throws -> SDKStatus {
        switch await call(.getConfig, nil, attempts: attempts) {
        case .ok(let json):
            let fresh = RemoteConfig(json: json)
            config = fresh
            state.config = fresh
            state.configFetchedAt = deps.clock.now().timeIntervalSince1970
            persistState()
            resume(.invalidKey)
            fresh.isOn("events") ? resume(.eventsOff) : pause(.eventsOff)
            fresh.isOn("push") ? resume(.pushOff) : pause(.pushOff)
            if fresh.supported == false, !unsupportedNotified {
                unsupportedNotified = true
                sink(.unsupported(minimum: fresh.minSupportedVersion))
            }
            return status()
        case .problem(let p) where p.status == 404:
            pause(.invalidKey)
            throw LoyaltteError.invalidKey
        case .problem(let p): throw LoyaltteError.server(status: p.status, code: p.code, message: p.message)
        case .network(let m): throw LoyaltteError.network(m)
        case .offline: throw LoyaltteError.noConnection
        case .cancelled: throw LoyaltteError.cancelled
        }
    }

    private func status() -> SDKStatus { Self.status(of: config) }

    nonisolated static func status(of config: RemoteConfig) -> SDKStatus {
        SDKStatus(isSupported: config.supported, minSupportedVersion: config.minSupportedVersion, features: config.features)
    }

    /// Reads the config now (not only hourly). Throws when it can't be reached: the last one keeps being used.
    func refreshConfig() async throws -> SDKStatus {
        try await fetchConfig(attempts: Self.interactiveAttempts)
    }

    func currentStatus() -> SDKStatus { status() }

    // MARK: state calls (queued until sent)

    private func lockGate() async {
        if gateBusy { await withCheckedContinuation { gateWaiters.append($0) } } else { gateBusy = true }
    }

    private func unlockGate() {
        if gateWaiters.isEmpty { gateBusy = false } else { gateWaiters.removeFirst().resume() }
    }

    /// Sends the calls that only need to arrive eventually, in order: registration, unregister, push consent and
    /// opt-out (the latest wins), a sign-out the server hasn't heard, then receipts. Stops at the first that can't be sent.
    private func syncState(attempts: Int, expired: (@Sendable () -> Bool)? = nil) async {
        await lockGate()
        defer { unlockGate() }
        guard deps.network.isOnline, !paused.contains(.invalidKey) else { return }
        let pushOn = config.isOn("push")
        var recovered = false

        func note(_ v: Verdict) async -> Bool {  // true: carry on with the next call
            switch v {
            case .done, .dropped: return true
            case .stop: return false
            case .secretLost where !recovered:
                recovered = true
                await resetInstall()
                return false
            case .deviceMissing:
                if await keyIsRejected() { pause(.invalidKey) }
                else { state.registered = false; state.pendingRegistration = state.lastRegistration ?? state.pendingRegistration }
                persistState()
                return false
            default: return false
            }
        }

        // 1. registration (also how the install secret is first obtained)
        if let p = state.pendingRegistration, pushOn || !state.registered {
            var body: [String: Any] = [
                "install_id": state.installId, "platform": "ios", "provider": "apns",
                "push_permission": p.permission.rawValue,
            ]
            if let t = p.token { body["token"] = t }
            if let v = settings.appVersion { body["app_version"] = String(v.prefix(32)) }
            if let v = settings.osVersion { body["os_version"] = String(v.prefix(32)) }
            if let v = settings.locale { body["locale"] = String(v.prefix(16)) }
            if deviceSecret == nil { body["request_device_secret"] = true }
            // While the customer is opted out the server stores this install opted out in the same call, so no
            // campaign can reach it before the follow-up opt-out below. Never sent as false.
            if state.trackingOptedOut { body["opted_out"] = true }
            let result = await call(.registerDevice, body, attempts: attempts, expired: expired)
            let verdict = classify(result, op: .registerDevice, session: false)
            if case .ok(let json) = result {
                if let secret = json["device_secret"] as? String, !secret.isEmpty {
                    if !deps.secrets.set(secret, for: SecretAccount.deviceSecret(state.installId)) {
                        // Without it the install can't be recognised after a restart and starts over as a new one.
                        deps.log.error("the install secret could not be stored in the Keychain (is the app signed?)")
                    }
                    deviceSecret = secret
                }
                state.registered = true
                state.lastRegistration = p
                if state.pendingRegistration?.revision == p.revision { state.pendingRegistration = nil }
                // A registration the server made (or made afresh) comes up opted in. While the customer is opted out,
                // queue "opted out" in the same write as the registration result, so a crash or an offline spell
                // right after it cannot lose it: it is sent below, in this same pass, and retried until confirmed.
                if state.trackingOptedOut { state.pendingOptOut = true }
                persistState()
            } else if verdict == .dropped {
                if state.pendingRegistration?.revision == p.revision { state.pendingRegistration = nil }
                persistState()
            }
            guard await note(verdict) else { return }
        }
        guard state.registered, pushOn else { return }

        // 2. unregister
        if state.pendingUnregister {
            let result = await call(.unregisterDevice, ["install_id": state.installId], attempts: attempts, expired: expired)
            let verdict = classify(result, op: .unregisterDevice, session: false)
            if verdict == .done || verdict == .dropped { state.pendingUnregister = false; persistState() }
            guard await note(verdict) else { return }
        }

        // 3. push consent, then opt-out
        if state.trackingOptedOut, state.pendingPushConsent == true {
            // "Pushes on" must never override an opt-out: the opt-out call below is the one that goes out.
            state.pendingPushConsent = nil
            persistState()
        }
        if let allow = state.pendingPushConsent {
            let result = await call(.setConsent, ["install_id": state.installId, "push": allow], attempts: attempts, expired: expired)
            let verdict = classify(result, op: .setConsent, session: false)
            if verdict == .done || verdict == .dropped, state.pendingPushConsent == allow { state.pendingPushConsent = nil; persistState() }
            guard await note(verdict) else { return }
        }
        if let out = state.pendingOptOut {
            let result = await call(.optOut, ["install_id": state.installId, "opted_out": out], attempts: attempts, expired: expired)
            let verdict = classify(result, op: .optOut, session: false)
            if verdict == .done || verdict == .dropped, state.pendingOptOut == out { state.pendingOptOut = nil; persistState() }
            guard await note(verdict) else { return }
        }

        // 4. a sign-out the server has not heard (the session is kept in the Keychain, never on disk)
        let pendingKey = SecretAccount.pendingSignOut(state.installId)
        if let old = deps.secrets.get(pendingKey) {
            // Session only: by now another customer may be signed in on this install, whose link must stay.
            let result = await call(.signOut, ["session": old], attempts: attempts, expired: expired)
            let verdict = classify(result, op: .signOut, session: false)
            if verdict == .done || verdict == .dropped || verdict == .deviceMissing { deps.secrets.remove(pendingKey) }
            if verdict == .retryLater { return }
        }

        // 5. receipts, oldest first (none while opted out: nothing about this install leaves the phone)
        if state.trackingOptedOut, !state.receipts.isEmpty { state.receipts.removeAll(); persistState() }
        while let r = state.receipts.first, !(expired?() ?? false), !state.trackingOptedOut {
            var body: [String: Any] = ["install_id": state.installId, "message_id": r.messageId, "kind": r.kind]
            if let a = r.action { body["action"] = a }
            let result = await call(.sendReceipt, body, attempts: attempts, expired: expired)
            let verdict = classify(result, op: .sendReceipt, session: false)
            if verdict == .done || verdict == .dropped, state.receipts.first == r { state.receipts.removeFirst(); persistState() }
            guard verdict == .done || verdict == .dropped else { _ = await note(verdict); return }
        }
    }

    /// The install's secret no longer fits: nothing but a new install can act again. Queued events stay.
    private func resetInstall() async {
        deps.log.error("install secret rejected: starting a new install")
        let old = state.installId
        deps.secrets.remove(SecretAccount.deviceSecret(old))
        deps.secrets.remove(SecretAccount.session(old))
        let oldPending = deps.secrets.get(SecretAccount.pendingSignOut(old)) ?? session
        deps.secrets.remove(SecretAccount.pendingSignOut(old))
        let hadSession = session != nil
        session = nil
        deviceSecret = nil
        state.installId = Self.makeInstallId()
        installIdBox.value = state.installId
        // The old session is still valid on the server: have it signed out once we can.
        if let oldPending { deps.secrets.set(oldPending, for: SecretAccount.pendingSignOut(state.installId)) }
        state.registered = false
        state.pendingRegistration = state.lastRegistration.map { PendingRegistration(token: $0.token, permission: $0.permission, revision: $0.revision + 1) }
            ?? PendingRegistration(token: nil, permission: .notDetermined, revision: 1)
        persistState()
        if hadSession { sink(.sessionEnded) }
    }

    // MARK: push

    func setPushToken(hex: String, permission: PushPermission?) async {
        let perm: PushPermission
        if let permission { perm = permission } else { perm = await deps.permission.current() }
        let last = state.lastRegistration
        if state.registered, state.pendingRegistration == nil, last?.token == hex, last?.permission == perm { return }
        let revision = max(state.pendingRegistration?.revision ?? 0, last?.revision ?? 0) + 1
        state.pendingRegistration = PendingRegistration(token: hex, permission: perm, revision: revision)
        state.pendingUnregister = false
        persistState()
        await syncState(attempts: 2)
    }

    func setPushPermission(_ permission: PushPermission) async {
        let token = state.pendingRegistration?.token ?? state.lastRegistration?.token
        if state.registered, state.pendingRegistration == nil, state.lastRegistration?.permission == permission { return }
        let revision = max(state.pendingRegistration?.revision ?? 0, state.lastRegistration?.revision ?? 0) + 1
        state.pendingRegistration = PendingRegistration(token: token, permission: permission, revision: revision)
        persistState()
        await syncState(attempts: 2)
    }

    func clearPushToken() async {
        state.pendingRegistration = nil
        state.lastRegistration?.token = nil
        state.pendingUnregister = true
        persistState()
        await syncState(attempts: 2)
    }

    /// Records a receipt (kept until the server has it: up to 200, oldest dropped) and tries to send it now.
    func recordReceipt(kind: String, messageId: String, action: String?) async {
        // opted out: nothing about this install leaves the phone (Android refuses receipts the same way)
        guard !state.trackingOptedOut else { return }
        guard messageId.range(of: "^[A-Za-z0-9-]{6,64}$", options: .regularExpression) != nil else {
            deps.log.error("receipt ignored: unusable message id")
            return
        }
        let safeAction = action.flatMap { $0.range(of: "^[A-Za-z0-9_.-]{1,32}$", options: .regularExpression) != nil ? $0 : nil }
        state.receipts.append(PendingReceipt(messageId: messageId, kind: kind, action: safeAction))
        if state.receipts.count > Self.maxReceipts { state.receipts.removeFirst(state.receipts.count - Self.maxReceipts) }
        persistState()
        await syncState(attempts: 2)
    }

    // MARK: consent and opt-out

    func setPushConsent(_ allow: Bool) async {
        state.pendingPushConsent = allow
        persistState()
        await syncState(attempts: 2)
    }

    /// Opts this install out: pushes stop (server) and no more events are collected (device). Queued events are deleted.
    func optOut() async {
        trackingEnabled.value = false
        sink(.paused(.optedOut))
        state.trackingOptedOut = true
        state.pendingOptOut = true
        queue.removeAll()
        state.receipts.removeAll()
        _ = buffer.drain()
        persistQueue()
        persistState()
        await syncState(attempts: 2)
    }

    func optIn() async {
        trackingEnabled.value = true
        sink(.resumed(.optedOut))
        state.trackingOptedOut = false
        state.pendingOptOut = false
        persistState()
        await syncState(attempts: 2)
    }

    /// This install's push state and, when signed in, the customer's consent per channel.
    func consent() async throws -> ConsentResult {
        var body: [String: Any] = ["install_id": state.installId]
        if let s = session { body["session"] = s }
        let json = try await online(.setConsent, body, session: session != nil)
        return Self.consentResult(json)
    }

    static func consentResult(_ json: [String: Any]) -> ConsentResult {
        let list = (json["channels"] as? [[String: Any]] ?? []).map {
            ChannelConsent(channel: $0["channel"] as? String ?? "", subscribed: $0["subscribed"] as? Bool ?? false, status: $0["status"] as? String ?? "")
        }
        let push = json["push"] as? [String: Any]
        return ConsentResult(pushOptedOut: push?["opted_out"] as? Bool, pushReachable: push?["reachable"] as? Bool, channels: list)
    }

    /// Channel consent for the signed-in customer (sms, whatsapp, email). Online only.
    func setChannelConsent(_ channels: [ConsentChannel: Bool]) async throws -> ConsentResult {
        let s = try requireSession()
        let body: [String: Any] = ["session": s, "channels": Dictionary(uniqueKeysWithValues: channels.map { ($0.key.rawValue, $0.value) })]
        return Self.consentResult(try await online(.setConsent, body, session: true))
    }

    // MARK: identity and the session reads

    private func requireSession() throws -> String {
        guard let s = session else { throw LoyaltteError.notSignedIn }
        return s
    }

    /// An interactive call: fails at once when offline, retries a few times, returns the JSON or throws.
    private func online(_ op: Operation, _ body: [String: Any], session isSessionCall: Bool) async throws -> [String: Any] {
        let result = await call(op, body, attempts: Self.interactiveAttempts)
        switch result {
        case .ok(let json): return json
        case .offline: throw LoyaltteError.noConnection
        case .network(let m): throw LoyaltteError.network(m)
        case .cancelled: throw LoyaltteError.cancelled
        case .problem(let p):
            let error = await map(p, op: op, isSessionCall: isSessionCall)
            lastError = error
            throw error
        }
    }

    private func map(_ p: ServerProblem, op: Operation, isSessionCall: Bool) async -> LoyaltteError {
        switch (p.status, p.code) {
        case (404, _):
            if await keyIsRejected() { pause(.invalidKey); return .invalidKey }
            if isSessionCall { dropSession(); return .sessionEnded }
            return .rejected(status: 404, code: p.code, message: p.message)
        case (403, "MODULE_OFF"): return .moduleOff(p.message)
        case (409, _) where op == .identify: return .conflict(p.message)
        case (403, _) where op == .identify: return .forbidden(p.message)
        case (400, _) where op == .identify: return .forbidden(p.message)
        case (let s, _) where s == 429 || s >= 500: return .server(status: s, code: p.code, message: p.message)
        default: return .rejected(status: p.status, code: p.code, message: p.message)
        }
    }

    private func dropSession() {
        session = nil
        deps.secrets.remove(SecretAccount.session(state.installId))
        sink(.sessionEnded)
    }

    /// Signs the customer in with a signature made by the brand's server (`rules/identity.json`).
    func identify(customerId: String, signature: String, timestamp: Int) async throws -> IdentifyResult {
        guard !customerId.isEmpty, customerId.count <= 256 else { throw LoyaltteError.invalidArgument("customerId is empty or too long.") }
        guard signature.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil else {
            throw LoyaltteError.invalidArgument("signature is 64 lower-case hex characters: HMAC-SHA256 made on your server.")
        }
        guard deps.network.isOnline else { throw LoyaltteError.noConnection }
        // Events tracked so far belong to whoever was signed in until now: send them first.
        if !queue.isEmpty || !buffer.isEmpty { await flush() }
        try await ensureRegistered()
        let body: [String: Any] = [
            "install_id": state.installId, "customer_id": customerId,
            "timestamp": timestamp, "signature": signature, "bind": "install",
        ]
        let json = try await online(.identify, body, session: false)
        let status = (json["status"] as? String) == "signed_in" ? IdentifyResult.Status.signedIn : .notMember
        if status == .signedIn, let s = json["session"] as? String, !s.isEmpty {
            session = s
            if !deps.secrets.set(s, for: SecretAccount.session(state.installId)) { deps.log.error("the session could not be stored in the Keychain") }
            deps.secrets.remove(SecretAccount.pendingSignOut(state.installId))
        }
        return IdentifyResult(
            status: status, firstName: json["first_name"] as? String,
            sessionExpiresAt: (json["expires_at"] as? String).flatMap(ISODate.parse))
    }

    /// Identify needs the install's secret: make sure the install is registered first.
    private func ensureRegistered() async throws {
        if state.registered { return }
        if state.pendingRegistration == nil { state.pendingRegistration = PendingRegistration(token: nil, permission: .notDetermined, revision: 1) }
        await syncState(attempts: Self.interactiveAttempts)
        if !state.registered { throw paused.contains(.invalidKey) ? LoyaltteError.invalidKey : LoyaltteError.network("The install could not be registered.") }
    }

    /// Clears the session on the device at once (even offline), then tells the server (retried later if it can't).
    func signOut() async {
        if deps.network.isOnline, !queue.isEmpty || !buffer.isEmpty { await flush() }
        let old = session
        session = nil
        deps.secrets.remove(SecretAccount.session(state.installId))
        var body: [String: Any] = ["install_id": state.installId]
        if let old { body["session"] = old }
        let result = await call(.signOut, body, attempts: Self.interactiveAttempts)
        switch result {
        case .ok: break
        case .problem(let p) where !config.retry.isRetryable(status: p.status): break
        default:
            if let old { deps.secrets.set(old, for: SecretAccount.pendingSignOut(state.installId)) }
        }
    }

    var isSignedIn: Bool { session != nil }

    func inbox(before: String?) async throws -> Inbox {
        var body: [String: Any] = ["session": try requireSession()]
        if let before { body["before"] = before }
        return Inbox(json: try await online(.listInbox, body, session: true))
    }

    func markRead(ids: [String]?) async throws -> Int {
        let json = try await online(.markInboxRead, ["session": try requireSession(), "ids": ids ?? "all"], session: true)
        return (json["updated"] as? Int) ?? 0
    }

    func deleteMessages(ids: [String]?) async throws -> Int {
        let json = try await online(.deleteInbox, ["session": try requireSession(), "ids": ids ?? "all"], session: true)
        return (json["updated"] as? Int) ?? 0
    }

    func member() async throws -> MemberCard {
        MemberCard(json: try await online(.getMember, ["session": try requireSession()], session: true))
    }

    // MARK: lifecycle

    nonisolated func appDidEnterBackground() {
        deps.background.run(name: "com.loyaltte.sdk.flush") { expired in
            await self.stopTimer()
            await self.flushForBackground(expired: expired)
        }
    }

    func appWillEnterForeground() async {
        if settings.runsTimer { startTimer() }
        await setPushPermission(await deps.permission.current())
        await refreshConfigIfStale()
        kickFlush()
    }

    func networkRegained() async {
        deps.log.debug("network regained: flushing")
        await flush()
    }

    func stopTimer() { timerTask?.cancel(); timerTask = nil }

    private func startTimer() {
        guard timerTask == nil, !stopped else { return }
        timerTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let seconds = await self.config.flushIntervalSeconds
                do { try await self.deps.clock.sleep(milliseconds: min(max(seconds, 1), 86_400) * 1000) } catch { return }
                await self.flush()
            }
        }
    }

    // MARK: persistence

    private func persistState() { deps.files.writeState(state) }
    private func persistQueue() { deps.files.writeEvents(queue) }

    // MARK: diagnostics (tests)

    func diagnostics() -> CoreDiagnostics {
        CoreDiagnostics(
            queueLength: queue.count + (buffer.isEmpty ? 0 : 1), droppedOldest: state.droppedOldest, droppedAged: droppedAged,
            waitsMs: waits, hasSession: session != nil, paused: paused, lastError: lastError, installId: state.installId,
            hasDeviceSecret: deviceSecret != nil, pendingReceipts: state.receipts.count)
    }

    func queuedEvents() -> [QueuedEvent] { drainBuffer(); return queue }

    /// True when nothing is tracked-but-unqueued and no flush is running (tests wait for this).
    func isIdle() -> Bool { flushTask == nil && buffer.isEmpty }
}
