import Foundation

/// What may be sent as an event, enforced before anything is queued, so nothing the server would reject
/// (and nothing personal) ever reaches the queue or the disk. Mirrors the server's rules (D-321).
enum EventRules {
    static let maxPropertiesBytes = 4096
    static let maxProperties = 20
    static let maxStringLength = 200
    /// Names Loyaltte writes itself.
    static let reservedPrefixes = ["push_", "web."]
    static let reservedNames: Set<String> = ["app_signed_in", "app_uninstalled"]
    /// Keys that hold personal data: dropped wherever they appear, whatever the value (as the server does).
    static let personalKeyParts = ["email", "phone", "mobile", "name", "address", "password", "token"]

    static func validate(name: String) -> LoyaltteError? {
        let lower = name.lowercased()
        if reservedNames.contains(lower) || reservedPrefixes.contains(where: { lower.hasPrefix($0) }) {
            return .invalidArgument("\"\(name)\" is a name Loyaltte writes itself; pick another.")
        }
        if name.range(of: "^[a-z][a-z0-9_]{0,63}$", options: .regularExpression) == nil {
            return .invalidArgument("An event name starts with a lower-case letter, then letters, digits or _ (at most 64).")
        }
        return nil
    }

    private static func isPersonal(_ key: String) -> Bool {
        let k = key.lowercased()
        return personalKeyParts.contains { k.contains($0) }
    }

    private static func clean(_ value: JSONValue, topLevel: Bool, depth: Int = 0, dropped: inout Int) -> JSONValue? {
        if depth > 8 { dropped += 1; return nil }
        switch value {
        case .null, .bool, .number: return value
        case .string(let s): return .string(topLevel ? String(s.prefix(maxStringLength)) : s)
        case .array(let a): return .array(a.compactMap { clean($0, topLevel: false, depth: depth + 1, dropped: &dropped) })
        case .object(let o):
            var out: [String: JSONValue] = [:]
            for (k, v) in o {
                if isPersonal(k) { dropped += 1; continue }
                if let c = clean(v, topLevel: false, depth: depth + 1, dropped: &dropped) { out[k] = c }
            }
            return .object(out)
        }
    }

    /// The properties that may be sent, and how many were dropped (personal, malformed or too many).
    static func sanitize(_ properties: [String: Any]) -> (properties: JSONValue, dropped: Int) {
        var dropped = 0
        var kept: [String: JSONValue] = [:]
        for key in properties.keys.sorted() {
            if isPersonal(key) || key.range(of: "^[a-z][a-z0-9_]{0,39}$", options: .regularExpression) == nil {
                dropped += 1
                continue
            }
            guard let raw = JSONValue(any: properties[key]!), let value = clean(raw, topLevel: true, dropped: &dropped) else {
                dropped += 1
                continue
            }
            if kept.count >= maxProperties { dropped += 1; continue }
            kept[key] = value
        }
        // Too big for one event (4 KB): drop the largest values until it fits.
        func size(_ v: [String: JSONValue]) -> Int { (try? JSONEncoder().encode(JSONValue.object(v)).count) ?? 0 }
        while size(kept) > maxPropertiesBytes, let biggest = kept.max(by: { size([$0.key: $0.value]) < size([$1.key: $1.value]) }) {
            kept[biggest.key] = nil
            dropped += 1
        }
        return (.object(kept), dropped)
    }
}
