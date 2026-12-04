import CryptoKit
import XCTest

@testable import LoyaltteSDK

/// The wire vectors (contract/vectors/*.json) interpreted in Swift against the mock: requests, answers, errors,
/// batching, idempotency. A port of contract/run.mjs, the reference interpreter.
final class ContractVectorTests: XCTestCase {
    override func setUp() async throws { try await MockServer.requireRunning() }

    func testEveryWireVectorPasses() async throws {
        let spec = try JSONSerialization.jsonObject(with: Data(contentsOf: ContractFiles.directory.deletingLastPathComponent().appendingPathComponent("openapi.json"))) as! [String: Any]
        var operations: [String: (method: String, path: String)] = [:]
        for (path, item) in spec["paths"] as! [String: [String: Any]] {
            for (method, op) in item { if let id = (op as? [String: Any])?["operationId"] as? String { operations[id] = (method.uppercased(), path) } }
        }
        var total = 0, failed = 0
        for file in try ContractFiles.names("vectors") {
            let vector = try ContractFiles.json("vectors/\(file)")
            try await MockServer.reset()
            var interpreter = VectorInterpreter(operations: operations)
            let results = await interpreter.run(vector)
            for r in results {
                total += 1
                if !r.problems.isEmpty {
                    failed += 1
                    XCTFail("\(vector["name"] ?? file) > \(r.name): \(r.problems.joined(separator: " | "))")
                }
            }
        }
        print("CONTRACT VECTORS: \(total - failed)/\(total) steps passed")
        XCTAssertGreaterThan(total, 50)
        XCTAssertEqual(failed, 0)
    }
}

struct VectorInterpreter {
    let operations: [String: (method: String, path: String)]
    var vars: [String: Any] = [:]

    init(operations: [String: (method: String, path: String)]) {
        self.operations = operations
        vars = [
            "key": MockServer.key, "identify_secret": MockServer.identifySecret, "customer": MockServer.member,
            "unknown_customer": MockServer.unknownCustomer, "run": String(UUID().uuidString.prefix(8)).lowercased(),
        ]
    }

    struct StepResult { var name: String; var problems: [String] }

    // MARK: templates

    private func call(_ name: String, _ args: [String]) throws -> Any {
        let secret = vars["identify_secret"] as! String
        func get(_ a: String) -> String { vars[a].map { "\($0)" } ?? a }
        let now = vars["now"] as? Int ?? Int(Date().timeIntervalSince1970)
        switch name {
        case "now": return Int(Date().timeIntervalSince1970) + (Int(args.first ?? "0") ?? 0)
        case "uuid": return UUID().uuidString.lowercased()
        case "iso_now":
            let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return f.string(from: Date().addingTimeInterval(Double(args.first ?? "0") ?? 0))
        case "sign": return BrandServer.sign(secret: secret, text: "\(get(args[0])):\(args.count > 1 ? get(args[1]) : "\(now)")")
        case "sign_bound": return BrandServer.sign(secret: secret, text: "\(get(args[0])):\(args.count > 2 ? get(args[2]) : "\(now)"):\(get(args[1]))")
        default: throw NSError(domain: "vector", code: 1, userInfo: [NSLocalizedDescriptionKey: "unknown template function \(name)"])
        }
    }

    private func one(_ expr: String) throws -> Any {
        let parts = expr.trimmingCharacters(in: .whitespaces).split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        if parts.count == 1, let v = vars[parts[0]] { return v }
        return try call(parts[0], Array(parts.dropFirst()))
    }

    func render(_ value: Any) throws -> Any {
        if let a = value as? [Any] { return try a.map(render) }
        if let o = value as? [String: Any] {
            if let rep = o["$repeat"] as? [String: Any] {
                let count = rep["count"] as! Int
                return try (0..<count).map { i -> Any in
                    var inner = self
                    inner.vars["i"] = String(format: "%04d", i)
                    return try inner.render(rep["item"]!)
                }
            }
            return try o.mapValues(render)
        }
        guard let s = value as? String else { return value }
        let regex = try NSRegularExpression(pattern: "\\{\\{([^}]+)\\}\\}")
        let ns = s as NSString
        let matches = regex.matches(in: s, range: NSRange(location: 0, length: ns.length))
        if matches.count == 1, matches[0].range.length == ns.length { return try one(ns.substring(with: matches[0].range(at: 1))) }
        var out = s
        for m in matches.reversed() {
            let replacement = "\(try one(ns.substring(with: m.range(at: 1))))"
            out = (out as NSString).replacingCharacters(in: m.range, with: replacement)
        }
        return out
    }

    // MARK: matching

    static func matches(_ expected: Any, _ actual: Any?, _ path: String = "$") -> [String] {
        let shown = actual.map { String(describing: $0) } ?? "nil"
        if let e = expected as? String, e.hasPrefix("$") {
            let ok: Bool
            switch e {
            case "$any": ok = actual != nil
            case "$string": ok = actual is String
            case "$nonempty": ok = (actual as? String).map { !$0.isEmpty } ?? false
            case "$int": ok = (actual as? NSNumber).map { CFGetTypeID($0) != CFBooleanGetTypeID() && floor($0.doubleValue) == $0.doubleValue } ?? false
            case "$bool": ok = (actual as? NSNumber).map { CFGetTypeID($0) == CFBooleanGetTypeID() } ?? false
            case "$null": ok = actual is NSNull
            case "$uuid": ok = (actual as? String).flatMap { UUID(uuidString: $0) } != nil
            case "$iso": ok = (actual as? String)?.range(of: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}", options: .regularExpression) != nil
            case "$absent": ok = actual == nil
            case "$object": ok = actual is [String: Any]
            case "$array": ok = actual is [Any]
            default: return ["\(path): unknown matcher \(e)"]
            }
            return ok ? [] : ["\(path): expected \(e), got \(shown)"]
        }
        if let e = expected as? [String: Any] {
            if let re = e["$regex"] as? String {
                return (actual as? String)?.range(of: re, options: .regularExpression) != nil ? [] : ["\(path): \(shown) doesn't match /\(re)/"]
            }
            if let n = e["$length"] as? Int { return (actual as? [Any])?.count == n ? [] : ["\(path): expected \(n) items, got \(shown)"] }
            if let options = e["$oneOf"] as? [Any] {
                return options.contains { matches($0, actual, path).isEmpty } ? [] : ["\(path): \(shown) is none of \(options)"]
            }
            guard let a = actual as? [String: Any] else { return ["\(path): expected an object, got \(shown)"] }
            return e.flatMap { matches($0.value, a[$0.key], "\(path).\($0.key)") }
        }
        if let e = expected as? [Any] {
            guard let a = actual as? [Any], a.count == e.count else { return ["\(path): expected \(e.count) items, got \(shown)"] }
            return e.enumerated().flatMap { matches($0.element, a[$0.offset], "\(path)[\($0.offset)]") }
        }
        func canonical(_ v: Any?) -> String {
            guard let v, let d = try? JSONSerialization.data(withJSONObject: [v], options: [.sortedKeys]) else { return "nil" }
            return String(data: d, encoding: .utf8) ?? "?"
        }
        return canonical(expected) == canonical(actual) ? [] : ["\(path): expected \(canonical(expected)), got \(canonical(actual))"]
    }

    // MARK: running

    mutating func run(_ vector: [String: Any]) async -> [StepResult] {
        var results: [StepResult] = []
        for step in vector["steps"] as! [[String: Any]] {
            let request = step["request"] as? [String: Any]
            let name = (step["name"] as? String) ?? (request?["operation"] as? String) ?? "control"
            do {
                if let control = step["control"] as? [String: Any] {
                    try await MockServer.post("__mock/\(control["path"] as! String)", try render(control["body"] ?? [String: Any]()) as! [String: Any])
                    results.append(StepResult(name: name, problems: []))
                    continue
                }
                results.append(StepResult(name: name, problems: try await runRequest(step, name)))
            } catch {
                results.append(StepResult(name: name, problems: ["error: \(error)"]))
            }
        }
        return results
    }

    private mutating func runRequest(_ step: [String: Any], _ name: String) async throws -> [String] {
        let request = step["request"] as! [String: Any]
        let expect = step["expect"] as? [String: Any] ?? [:]
        for (k, v) in step["vars"] as? [String: Any] ?? [:] { vars[k] = try render(v) }
        guard let op = request["operation"] as? String, let target = operations[op] else { throw NSError(domain: "vector", code: 2, userInfo: [NSLocalizedDescriptionKey: "unknown operation"]) }
        if vars["now"] == nil { vars["now"] = Int(Date().timeIntervalSince1970) }
        var headers: [String: String] = ["Content-Type": "application/json"]
        var removed: Set<String> = []
        for (k, v) in (try render(request["headers"] ?? [String: Any]()) as! [String: Any]) {
            if v is NSNull { removed.insert(k.lowercased()) } else { headers[k] = "\(v)" }
        }
        var body: Any? = try request["body"].map(render)
        let auth = request["auth"] as? String ?? "header"
        if auth == "header", !headers.keys.contains("X-Loyaltte-Key"), !removed.contains("x-loyaltte-key") { headers["X-Loyaltte-Key"] = vars["key"] as? String }
        if auth == "bearer" { headers["Authorization"] = "Bearer \(vars["key"] as! String)" }
        if auth == "body", var b = body as? [String: Any] { b["app_key"] = vars["key"]; body = b }
        var r = URLRequest(url: MockServer.baseURL.appendingPathComponent(target.path))
        r.httpMethod = target.method
        for (k, v) in headers { r.setValue(v, forHTTPHeaderField: k) }
        if target.method != "GET" {
            if let raw = request["raw"] as? String { r.httpBody = Data(raw.utf8) }
            else { r.httpBody = try JSONSerialization.data(withJSONObject: body ?? [String: Any]()) }
        }
        let response: (Data, HTTPURLResponse)
        do { response = try await HTTP.data(r) }
        catch {
            // `expect.status: 0` is "the connection failed" (a lost reply).
            return (expect["status"] as? Int) == 0 ? [] : ["network error: \(error)"]
        }
        let (data, http) = response
        let json = data.isEmpty ? nil : try? JSONSerialization.jsonObject(with: data)
        var problems: [String] = []
        let wanted = expect["status"] as? Int ?? 200
        if http.statusCode != wanted { problems.append("status: expected \(wanted), got \(http.statusCode) \(String(decoding: data.prefix(200), as: UTF8.self))") }
        if let e = expect["body"] { problems += Self.matches(try render(e), json) }
        for (h, want) in expect["headers"] as? [String: Any] ?? [:] {
            problems += Self.matches(try render(want), http.value(forHTTPHeaderField: h), "header \(h)")
        }
        for (variable, field) in step["save"] as? [String: String] ?? [:] {
            vars[variable] = field.split(separator: ".").reduce(json) { ($0 as? [String: Any])?[String($1)] }
        }
        return problems
    }
}
