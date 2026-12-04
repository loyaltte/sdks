import CryptoKit
import Foundation
import XCTest

@testable import LoyaltteSDK

/// The contract's mock server (node packages/sdk-spec/mock/server.mjs --port 4012), reached over HTTP.
/// The tests use it as it is: start it first (scripts/test.sh does). Set LOYALTTE_REQUIRE_MOCK=1 to fail, not skip, without it.
enum MockServer {
    static let baseURL = URL(string: ProcessInfo.processInfo.environment["LOYALTTE_MOCK_URL"] ?? "http://127.0.0.1:4012")!
    static let key = "lak_mock_publishable_key_0001"
    static let identifySecret = "lps_mock_identify_secret_0001"
    static let member = "9876500001"
    static let unknownCustomer = "0000000000"

    static func requireRunning() async throws {
        do {
            _ = try await get("__mock/state")
        } catch {
            if ProcessInfo.processInfo.environment["LOYALTTE_REQUIRE_MOCK"] == "1" {
                XCTFail("the contract mock is not running at \(baseURL): node packages/sdk-spec/mock/server.mjs --port 4012")
            }
            throw XCTSkip("the contract mock is not running at \(baseURL) (start it, or run scripts/test.sh)")
        }
    }

    @discardableResult
    static func post(_ path: String, _ body: [String: Any] = [:]) async throws -> Any {
        var r = URLRequest(url: baseURL.appendingPathComponent(path))
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, _) = try await HTTP.data(r)
        return (try? JSONSerialization.jsonObject(with: data)) ?? [:]
    }

    static func get(_ path: String) async throws -> Any {
        let (data, _) = try await HTTP.data(URLRequest(url: baseURL.appendingPathComponent(path)))
        return try JSONSerialization.jsonObject(with: data)
    }

    static func reset() async throws { try await post("__mock/reset") }
    static func state() async throws -> [String: Any] { try await get("__mock/state") as! [String: Any] }
    static func requests() async throws -> [[String: Any]] { try await get("__mock/requests") as! [[String: Any]] }
}

/// A continuation-based fetch, so the tests share one helper.
enum HTTP {
    static func data(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        try await withCheckedThrowingContinuation { c in
            URLSession.shared.dataTask(with: request) { data, response, error in
                if let http = response as? HTTPURLResponse { c.resume(returning: (data ?? Data(), http)) }
                else { c.resume(throwing: error ?? URLError(.badServerResponse)) }
            }.resume()
        }
    }
}
