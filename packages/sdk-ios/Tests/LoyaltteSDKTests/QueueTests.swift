import XCTest

@testable import LoyaltteSDK

final class QueueTests: XCTestCase {
    private func offlineHarness() async -> (Harness, ScriptedTransport) {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.network.set(online: false)
        return (h, t)
    }

    func testEventsKeepTheirIdsAndOrderThroughARestart() async throws {
        let (h, t) = await offlineHarness()
        for i in 0..<7 { h.core.track("product_viewed", properties: ["n": i]) }
        await h.settle()
        let before = await h.core.queuedEvents()
        await h.restart()
        let after = await h.core.queuedEvents()
        XCTAssertEqual(after, before, "the queue survives a restart unchanged (same ids, same times)")
        XCTAssertEqual(after.map { $0.properties["n"]?.intValue }, Array(0..<7))
        XCTAssertEqual(Set(after.map(\.id)).count, 7)
        h.network.set(online: true)
        await h.settle()
        await h.core.flush()
        let sentIds = t.requests("events").flatMap { ($0.body["events"] as! [[String: Any]]).map { $0["id"] as! String } }
        XCTAssertEqual(sentIds, before.map(\.id))
    }

    func testFullQueueDropsTheOldestAndCountsThem() async {
        let (h, _) = await offlineHarness()
        for i in 0..<1100 { h.core.track("page_viewed", properties: ["n": i]) }
        await h.settle()
        let q = await h.core.queuedEvents()
        let d = await h.core.diagnostics()
        XCTAssertEqual(q.count, 1000)
        XCTAssertEqual(d.droppedOldest, 100)
        XCTAssertEqual(q.first?.properties["n"]?.intValue, 100, "the newest 1000 are kept")
        XCTAssertEqual(q.last?.properties["n"]?.intValue, 1099)
    }

    func testEventsOlderThanSevenDaysAreDroppedBeforeSending() async {
        let (h, t) = await offlineHarness()
        h.core.track("old_event", properties: [:])
        await h.settle()
        h.clock.advance(seconds: 8 * 86_400)
        h.core.track("new_event", properties: [:])
        await h.settle()
        h.network.set(online: true)
        await h.settle()
        await h.core.flush()
        let types = t.requests("events").flatMap { ($0.body["events"] as! [[String: Any]]).map { $0["type"] as! String } }
        XCTAssertEqual(types, ["new_event"])
        let d = await h.core.diagnostics()
        XCTAssertEqual(d.droppedAged, 1)
    }

    func testACorruptQueueFileIsDroppedNotCrashedOn() async throws {
        let (h, _) = await offlineHarness()
        h.core.track("a_event", properties: [:])
        await h.settle()
        await h.core.shutdown()
        try Data("{not json".utf8).write(to: h.directory.appendingPathComponent("events.json"))
        h.core = h.makeCore()
        let q = await h.core.queuedEvents()
        XCTAssertTrue(q.isEmpty)
        h.core.track("b_event", properties: [:])
        await h.settle()
        let q2 = await h.core.queuedEvents()
        XCTAssertEqual(q2.map(\.type), ["b_event"])
    }

    func testConcurrentTracksLoseNothingAndKeepEachThreadsOrder() async {
        let (h, _) = await offlineHarness()
        let core = h.core!
        await withTaskGroup(of: Void.self) { group in
            for thread in 0..<8 {
                group.addTask {
                    for i in 0..<100 { core.track("page_viewed", properties: ["t": thread, "i": i]) }
                }
            }
        }
        await h.settle()
        let q = await core.queuedEvents()
        XCTAssertEqual(q.count, 800)
        XCTAssertEqual(Set(q.map(\.id)).count, 800)
        for thread in 0..<8 {
            let seq = q.filter { $0.properties["t"]?.intValue == thread }.compactMap { $0.properties["i"]?.intValue }
            XCTAssertEqual(seq, Array(0..<100), "thread \(thread) stays in order")
        }
    }

    func testTheQueueFileCarriesNoPersonalDataOrSecrets() async throws {
        let (h, _) = await offlineHarness()
        h.core.track("cart_added", properties: ["sku": "K-1", "email": "a@b.com", "phone": "9876500001", "customer_name": "Asha"])
        await h.settle()
        for name in ["events.json", "state.json"] {
            let text = (try? String(contentsOf: h.directory.appendingPathComponent(name), encoding: .utf8)) ?? ""
            XCTAssertFalse(text.contains("a@b.com"), name)
            XCTAssertFalse(text.contains("9876500001"), name)
            XCTAssertFalse(text.contains("Asha"), name)
            XCTAssertFalse(text.contains("lds_test_secret"), name)
        }
    }

    func testTheSameEventIsNeverSentUnderTwoIds() async {
        let t = ScriptedTransport()
        t.override = { op, _, n in op == "events" && n == 1 ? .failure("dropped") : nil }
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("app_opened", properties: [:])
        await h.settle()
        let flush = Task { await h.core.flush() }
        _ = await waitFor { h.clock.sleeperCount == 1 }
        h.clock.advance(seconds: 60)
        await flush.value
        let ids = t.requests("events").map { ($0.body["events"] as! [[String: Any]])[0]["id"] as! String }
        XCTAssertEqual(ids.count, 2)
        XCTAssertEqual(Set(ids).count, 1)
    }
}
