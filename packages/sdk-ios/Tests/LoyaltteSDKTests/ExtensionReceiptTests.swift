import XCTest

@testable import LoyaltteSDK

/// The Notification Service Extension's receipt rules (it runs in another process, reading the app's shared state).
final class ExtensionReceiptTests: XCTestCase {
    private func note() -> LoyaltteNotification { LoyaltteNotification(userInfo: ["lyt_mid": "msg-123456"])! }

    private func files(_ h: Harness) -> FileStore { FileStore(directory: h.directory, log: SDKLogger(level: .off)) }

    private func started() async -> Harness {
        let h = Harness(transport: ScriptedTransport())
        await h.core.start()
        await h.settle()
        return h
    }

    func testAReceiptIsBuiltForANormalInstall() async throws {
        let h = await started()
        let r = ExtensionReceipt.request(for: note(), files: files(h), secrets: h.secrets)
        XCTAssertNotNil(r)
        XCTAssertEqual(r?.url.path, "/api/v1/sdk/receipts")
    }

    func testOptedOutMeansNoReceipt() async throws {
        let h = await started()
        await h.core.optOut()
        XCTAssertNil(ExtensionReceipt.request(for: note(), files: files(h), secrets: h.secrets))
        await h.core.optIn()
        XCTAssertNotNil(ExtensionReceipt.request(for: note(), files: files(h), secrets: h.secrets), "opting back in restores receipts")
    }

    func testUnreadableStateMeansNoReceipt() async throws {
        let h = await started()
        try Data("{ not json".utf8).write(to: h.directory.appendingPathComponent(FileStore.stateFile))
        XCTAssertNil(ExtensionReceipt.request(for: note(), files: files(h), secrets: h.secrets))
    }

    func testMissingStateMeansNoReceipt() throws {
        // an extension with no (or the wrong) App Group sees an empty folder
        let empty = FileStore(directory: FileManager.default.temporaryDirectory.appendingPathComponent("lyt-ext-\(UUID().uuidString)"), log: SDKLogger(level: .off))
        XCTAssertNil(ExtensionReceipt.request(for: note(), files: empty, secrets: MemorySecretStore()))
    }

    func testAStateThatLacksTheOptOutFieldMeansNoReceipt() async throws {
        let h = await started()
        let url = h.directory.appendingPathComponent(FileStore.stateFile)
        var json = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        json.removeValue(forKey: "trackingOptedOut")
        try JSONSerialization.data(withJSONObject: json).write(to: url)
        XCTAssertNil(ExtensionReceipt.request(for: note(), files: files(h), secrets: h.secrets), "if the flag cannot be read, fail safe")
    }
}
