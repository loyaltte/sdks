import XCTest

@testable import LoyaltteSDK

final class EventRulesTests: XCTestCase {
    func testPersonalKeysAreDroppedAtAnyDepth() {
        let (p, dropped) = EventRules.sanitize([
            "email": "a@b.com", "Phone": "1", "mobile_number": "2", "customer_name": "A", "home_address": "x", "password": "p", "push_token": "t",
            "sku": "K-1", "price": 499.5, "items": [["sku": "a", "email": "z@z.com"]], "in_stock": true,
        ])
        guard case .object(let o) = p else { return XCTFail() }
        XCTAssertEqual(Set(o.keys), ["sku", "price", "items", "in_stock"])
        XCTAssertEqual(o["items"], .array([.object(["sku": .string("a")])]))
        XCTAssertGreaterThanOrEqual(dropped, 8)
    }

    func testKeysTheServerWouldDropAreDroppedHere() {
        let (p, _) = EventRules.sanitize(["Sku": "x", "9lives": 1, "ok_key": 1, String(repeating: "a", count: 41): 1])
        XCTAssertEqual(p, .object(["ok_key": .number(1)]))
    }

    func testStringsAreCappedAt200AndNonJSONIsDropped() {
        let (p, _) = EventRules.sanitize(["note": String(repeating: "é", count: 500), "when": Date(), "n": Double.nan])
        XCTAssertEqual(p["note"]?.stringValue?.count, 200)
        XCTAssertNil(p["when"])
        XCTAssertNil(p["n"])
    }

    func testBoolsStayBoolsAndNumbersStayNumbers() throws {
        let (p, _) = EventRules.sanitize(["flag": true, "count": 3, "ratio": 0.5])
        let json = String(data: try JSONEncoder().encode(p), encoding: .utf8)!
        XCTAssertTrue(json.contains("\"flag\":true"))
        XCTAssertTrue(json.contains("\"count\":3"))
        XCTAssertTrue(json.contains("\"ratio\":0.5"))
    }

    func testAtMost4KBAndTwentyProperties() throws {
        var props: [String: Any] = [:]
        for i in 0..<40 { props[String(format: "k%02d", i)] = String(repeating: "x", count: 190) }
        let (p, dropped) = EventRules.sanitize(props)
        XCTAssertLessThanOrEqual(try JSONEncoder().encode(p).count, 4096)
        XCTAssertGreaterThanOrEqual(dropped, 20)
        guard case .object(let o) = p else { return XCTFail() }
        XCTAssertLessThanOrEqual(o.count, 20)
    }

    func testReservedAndMalformedNamesAreRefused() {
        for name in ["push_delivered", "Push_Opened", "app_signed_in", "app_uninstalled", "web.page_viewed", "", "Cart", "1abc", "has space", "ünï", String(repeating: "a", count: 65)] {
            XCTAssertNotNil(EventRules.validate(name: name), name)
        }
        for name in ["app_opened", "product_viewed", "a", "cart_added_2"] { XCTAssertNil(EventRules.validate(name: name), name) }
    }

    func testABadNameIsNeverQueuedAndTheAppIsToldViaTheDelegate() async throws {
        let h = Harness(transport: ScriptedTransport())
        await h.core.start()
        h.core.track("push_opened", properties: [:])
        h.core.track("Bad Name", properties: [:])
        h.core.track("good_name", properties: [:])
        await h.settle()
        let q = await h.core.queuedEvents()
        XCTAssertEqual(q.map(\.type), ["good_name"])
        XCTAssertEqual(h.events.filter { if case .failed(let e) = $0 { return e.code == "INVALID_ARGUMENT" } else { return false } }.count, 2)
    }

    func testWireEventHasIdTypeTimeAndProperties() async throws {
        let t = ScriptedTransport()
        let h = Harness(transport: t)
        await h.core.start()
        h.core.track("product_viewed", properties: ["sku": "K-1", "email": "no@no.com"])
        await h.settle()
        await h.core.flush()
        let e = (t.requests("events").first!.body["events"] as! [[String: Any]])[0]
        XCTAssertNotNil(UUID(uuidString: e["id"] as! String))
        XCTAssertEqual(e["type"] as? String, "product_viewed")
        XCTAssertEqual((e["properties"] as! [String: Any])["sku"] as? String, "K-1")
        XCTAssertNil((e["properties"] as! [String: Any])["email"])
        let at = ISODate.parse(e["occurred_at"] as! String)
        XCTAssertNotNil(at, "ISO 8601 with offset")
        XCTAssertLessThan(abs(at!.timeIntervalSince(h.clock.now())), 2)
        XCTAssertNil(e["customer"], "an SDK never says who the customer is")
    }
}

final class ConfigureValidationTests: XCTestCase {
    func testSecretKeysAreRefused() {
        XCTAssertThrowsError(try Loyaltte.validate(publishableKey: "lyt_live_abcdefgh", baseURL: URL(string: "https://api.loyaltte.com")!)) {
            XCTAssertEqual(($0 as? LoyaltteError)?.code, "INVALID_CONFIGURATION")
            XCTAssertTrue(($0 as? LoyaltteError)?.localizedDescription.contains("secret key") ?? false)
        }
    }

    func testKeyShape() {
        let url = URL(string: "https://api.loyaltte.com")!
        for bad in ["", "abc", "lak_", "lak_ spaced key", "xyz_abcdefgh"] { XCTAssertThrowsError(try Loyaltte.validate(publishableKey: bad, baseURL: url), bad) }
        XCTAssertNoThrow(try Loyaltte.validate(publishableKey: "lak_abc123_XYZ-9", baseURL: url))
    }

    func testOnlyHTTPSAddressesAreAccepted() {
        let key = "lak_abc123_XYZ-9"
        XCTAssertThrowsError(try Loyaltte.validate(publishableKey: key, baseURL: URL(string: "http://api.loyaltte.com")!))
        XCTAssertThrowsError(try Loyaltte.validate(publishableKey: key, baseURL: URL(string: "ftp://api.loyaltte.com")!))
        XCTAssertThrowsError(try Loyaltte.validate(publishableKey: key, baseURL: URL(string: "api.loyaltte.com")!))
        // the debug-only mock exception: loopback only
        XCTAssertNoThrow(try Loyaltte.validate(publishableKey: key, baseURL: URL(string: "http://127.0.0.1:4012")!))
        XCTAssertNoThrow(try Loyaltte.validate(publishableKey: key, baseURL: URL(string: "http://localhost:4012")!))
        XCTAssertThrowsError(try Loyaltte.validate(publishableKey: key, baseURL: URL(string: "http://10.0.0.5:4012")!))
        XCTAssertThrowsError(try Loyaltte.validate(publishableKey: key, baseURL: URL(string: "http://evil.example/localhost")!))
    }

    func testTheAddressIsNormalised() throws {
        let u = try Loyaltte.validate(publishableKey: "lak_abc123_XYZ-9", baseURL: URL(string: "https://user:pw@api.loyaltte.com/base/?q=1#f")!)
        XCTAssertEqual(u.absoluteString, "https://api.loyaltte.com/base")
    }
}

final class NotificationParsingTests: XCTestCase {
    func testParsesLoyaltteFields() {
        let n = LoyaltteNotification(userInfo: [
            "aps": ["alert": "x"], "lyt_mid": "msg-123456", "lyt_link": "app://offers", "lyt_image": "https://media.loyaltte.com/a.jpg",
            "lyt_buttons": "[{\"id\":\"b1\",\"label\":\"Shop\",\"deepLink\":\"app://shop\"},{\"id\":\"b2\",\"label\":\"Later\",\"deep_link\":\"\"}]", "campaign": "diwali",
        ])
        XCTAssertEqual(n?.messageId, "msg-123456")
        XCTAssertEqual(n?.deepLink, "app://offers")
        XCTAssertEqual(n?.imageURL?.host, "media.loyaltte.com")
        XCTAssertEqual(n?.buttons.map(\.id), ["b1", "b2"])
        XCTAssertEqual(n?.data, ["campaign": "diwali"])
        XCTAssertEqual(n?.destination(forAction: "b1"), "app://shop")
        XCTAssertEqual(n?.destination(forAction: "b2"), "app://offers", "a button without a link falls back to the push's own")
        XCTAssertEqual(n?.destination(forAction: nil), "app://offers")
        XCTAssertEqual(n?.isSilent, false)
    }

    func testIgnoresPushesThatAreNotLoyaltteOnesAndBadButtons() {
        XCTAssertNil(LoyaltteNotification(userInfo: ["aps": ["alert": "x"]]))
        XCTAssertNil(LoyaltteNotification(userInfo: ["lyt_mid": ""]))
        XCTAssertEqual(LoyaltteNotification(userInfo: ["lyt_mid": "abcdefg", "lyt_buttons": "not json"])?.buttons.count, 0)
        XCTAssertEqual(LoyaltteNotification(userInfo: ["lyt_mid": "abcdefg", "lyt_silent": "1"])?.isSilent, true)
    }

    func testOnlyHTTPSOrTheAppsOwnSchemeIsASafeDestination() {
        func link(_ l: String) -> LoyaltteNotification? { LoyaltteNotification(userInfo: ["lyt_mid": "abcdefg", "lyt_link": l]) }
        XCTAssertEqual(link("https://shop.example/x")?.safeDestination(forAction: nil), "https://shop.example/x")
        for bad in ["http://shop.example", "tel:100", "javascript:alert(1)", "evil://x", "sms:1"] {
            XCTAssertNil(link(bad)?.safeDestination(forAction: nil), bad)
        }
    }

    func testTokenIsLowerCaseHex() {
        XCTAssertEqual(hexString(Data([0x00, 0x0A, 0xFF, 0x10])), "000aff10")
    }
}

final class SecretStoreTests: XCTestCase {
    func testKeychainRoundTripAndRemoval() throws {
        let store = KeychainSecretStore()
        let account = "test.\(UUID().uuidString)"
        // A bare test bundle on the simulator has no keychain entitlement: that is the environment, not the SDK.
        guard store.set("one", for: account) else { throw XCTSkip("no Keychain access in this test host") }
        XCTAssertEqual(store.get(account), "one")
        XCTAssertTrue(store.set("two", for: account))
        XCTAssertEqual(store.get(account), "two", "set replaces")
        store.remove(account)
        XCTAssertNil(store.get(account))
    }
}
