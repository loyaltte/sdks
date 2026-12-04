import Foundation

/// The numbers the server hands every SDK (`GET /sdk/config`), with the contract's fallbacks
/// (`rules/batching.json`, `rules/retry.json`) for when it can't be reached.
struct RemoteConfig: Codable, Equatable, Sendable {
    var configVersion: Int = 0
    var batchSize = 20
    var flushIntervalSeconds = 30
    var maxBatchSize = 100
    var maxQueueSize = 1000
    var maxBodyBytes = 65536
    var maxEventAgeDays = 7
    var retry = RetryPolicy.fallback
    var features: [String: Bool] = [:]
    var supported: Bool?
    var minSupportedVersion: String?

    static let fallback = RemoteConfig()

    var effectiveBatchSize: Int { max(1, min(batchSize, maxBatchSize)) }
    func isOn(_ feature: String) -> Bool { features[feature] ?? true }

    /// Reads the server's answer leniently: a missing or odd field keeps its fallback.
    init(json: [String: Any]) {
        func int(_ d: [String: Any]?, _ k: String) -> Int? {
            guard let n = (d?[k] as? NSNumber)?.doubleValue, n.isFinite else { return nil }
            return Int(min(max(n, 0), 1_000_000_000))
        }
        let events = json["events"] as? [String: Any]
        configVersion = int(json, "config_version") ?? 0
        batchSize = int(events, "batch_size") ?? batchSize
        flushIntervalSeconds = max(1, int(events, "flush_interval_seconds") ?? flushIntervalSeconds)
        maxBatchSize = int(events, "max_batch_size") ?? maxBatchSize
        maxQueueSize = int(events, "max_queue_size") ?? maxQueueSize
        maxBodyBytes = int(events, "max_body_bytes") ?? maxBodyBytes
        maxEventAgeDays = int(events, "max_event_age_days") ?? maxEventAgeDays
        if let r = json["retry"] as? [String: Any] { retry = RetryPolicy(json: r) }
        for (k, v) in (json["features"] as? [String: Any]) ?? [:] { if let b = v as? Bool { features[k] = b } }
        let sdk = json["sdk"] as? [String: Any]
        supported = sdk?["supported"] as? Bool
        minSupportedVersion = sdk?["min_supported_version"] as? String
    }

    init() {}
}

/// When and how long to wait between attempts (`rules/retry.json`): full jitter, `Retry-After` honoured.
struct RetryPolicy: Codable, Equatable, Sendable {
    var baseMs = 1000
    var maxMs = 60_000
    var multiplier = 2.0
    var maxAttempts = 8
    var retryStatuses: Set<Int> = [408, 425, 429, 500, 502, 503, 504]
    var honourRetryAfter = true

    static let fallback = RetryPolicy()
    static let retryAfterCapMs = 3_600_000

    init() {}

    init(json: [String: Any]) {
        func num(_ k: String, _ lo: Double, _ hi: Double) -> Double? {
            guard let n = (json[k] as? NSNumber)?.doubleValue, n.isFinite else { return nil }
            return min(max(n, lo), hi)
        }
        baseMs = Int(num("base_ms", 100, 3_600_000) ?? Double(baseMs))
        maxMs = Int(num("max_ms", 100, 3_600_000) ?? Double(maxMs))
        multiplier = num("multiplier", 1, 10) ?? multiplier
        maxAttempts = Int(num("max_attempts", 1, 20) ?? Double(maxAttempts))
        if let s = json["retry_statuses"] as? [Int] { retryStatuses = Set(s) }
        honourRetryAfter = (json["honour_retry_after"] as? Bool) ?? honourRetryAfter
    }

    /// The most the wait can be for this retry (`attempt` 1 is the first retry).
    func ceilingMs(attempt: Int) -> Int {
        let raw = Double(baseMs) * pow(multiplier, Double(max(0, attempt - 1)))
        return Int(min(Double(maxMs), raw))
    }

    /// `unit` is a random number in [0, 1): the jitter. On 429 and 503 a `Retry-After` (seconds) is a floor.
    func delayMs(attempt: Int, status: Int?, retryAfterSeconds: Int?, unit: Double) -> Int {
        let jitter = Int(Double(ceilingMs(attempt: attempt)) * min(max(unit, 0), 0.999_999))
        if honourRetryAfter, let ra = retryAfterSeconds, ra > 0, status == 429 || status == 503 {
            return min(max(min(ra, 3600) * 1000, jitter), Self.retryAfterCapMs)
        }
        return jitter
    }

    func isRetryable(status: Int) -> Bool { retryStatuses.contains(status) }
}
