package com.loyaltte.reactnative

import com.loyaltte.sdk.ChannelConsent
import com.loyaltte.sdk.Consent
import com.loyaltte.sdk.ErrorCode
import com.loyaltte.sdk.IdentifyResult
import com.loyaltte.sdk.Inbox
import com.loyaltte.sdk.InboxMessage
import com.loyaltte.sdk.LoyaltteConfig
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.LoyaltteListener
import com.loyaltte.sdk.LoyaltteNotification
import com.loyaltte.sdk.Member
import com.loyaltte.sdk.MemberTier
import com.loyaltte.sdk.PausedReason
import com.loyaltte.sdk.PushConsent
import com.loyaltte.sdk.PushProvider
import com.loyaltte.sdk.RemoteConfig
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/** A stand-in for the SDK that records what the bridge asked and answers from a script. */
private class FakeBackend : Backend {
    val calls = mutableListOf<String>()
    var failWith: LoyaltteException? = null
    var registered: LoyaltteListener? = null
    var token: String? = "unset"
    var provider: PushProvider? = null
    var signedIn = false
    var optedOut = false
    var openedLink: String? = "https://example.com/x"
    var consentPush: PushConsent? = PushConsent(optedOut = false, reachable = true)
    var configured: LoyaltteConfig? = null
    val handled = mutableListOf<Map<String, String>>()
    var initError: IllegalArgumentException? = null

    override fun init(config: LoyaltteConfig) {
        calls += "init(${config.baseUrl})"
        initError?.let { throw it }
        configured = config
    }
    override fun setListener(listener: LoyaltteListener?) { registered = listener }
    override val installId = "inst_fake0000000001"
    override val isSignedIn get() = signedIn
    override val isOptedOut get() = optedOut
    override var config = RemoteConfig(supported = true, minSupportedVersion = "0.1.0", features = mapOf("events" to true))
    override val sdkVersion = "0.1.1"

    private fun fail() { failWith?.let { throw it } }

    override suspend fun identify(customerId: String, signature: String, timestamp: Long): IdentifyResult {
        calls += "identify($customerId,$signature,$timestamp)"
        fail()
        return IdentifyResult(signedIn = true, firstName = "Asha", sessionExpiresAt = null)
    }
    override suspend fun signOut() { calls += "signOut" }
    override fun track(name: String, properties: Map<String, Any?>) {
        calls += "track($name)"
        fail()
    }
    override suspend fun flush() { calls += "flush"; fail() }
    override fun setPushToken(token: String?, provider: PushProvider) { calls += "setPushToken"; this.token = token; this.provider = provider }
    override fun unregisterPush() { calls += "unregisterPush"; token = null }
    override fun refreshPushPermission() { calls += "refreshPushPermission" }
    override fun handlePush(data: Map<String, String>): LoyaltteNotification? { calls += "handlePush"; handled += data; return null }
    override fun handleNotificationOpen(data: Map<String, String>, action: String?): String? { calls += "open(${action ?: "-"})"; handled += data; return openedLink }
    override fun handleNotificationDismissed(data: Map<String, String>): LoyaltteNotification? { calls += "dismissed"; return null }
    override suspend fun inbox(before: String?): Inbox {
        calls += "inbox(${before ?: "-"})"
        fail()
        return Inbox(
            listOf(InboxMessage("m1", "Hi", "Body", null, "kaveri://x", mapOf("offer" to "42"), "a1b2c3d4e5f6", "2026-12-01T10:00:00.123456+00:00", false)),
            unread = 1, more = true,
        )
    }
    override suspend fun markRead(ids: List<String>?): Int { calls += "markRead(${ids?.joinToString(",") ?: "all"})"; return ids?.size ?: 7 }
    override suspend fun delete(ids: List<String>?): Int { calls += "delete(${ids?.joinToString(",") ?: "all"})"; return ids?.size ?: 7 }
    override suspend fun member(): Member {
        calls += "member"
        fail()
        return Member("Asha", 1200, "120.00", "INR", null, MemberTier("Gold", mapOf("name" to "Gold", "level" to 2)), emptyList(), emptyList(), "K7MPQ-3XR9T", "qr-payload", "2026-12-01T10:05:00Z", "2026-12-01T10:03:00Z", null)
    }
    override suspend fun consent(): Consent { calls += "consent"; fail(); return Consent(consentPush, emptyList()) }
    override suspend fun setChannelConsent(channels: Map<String, Boolean>): Consent {
        calls += "setChannelConsent(${channels.toSortedMap().entries.joinToString(",") { "${it.key}=${it.value}" }})"
        return Consent(null, listOf(ChannelConsent("sms", false, "opted_out")))
    }
    override suspend fun setPushEnabled(enabled: Boolean) { calls += "setPushEnabled($enabled)" }
    override suspend fun optOut() { calls += "optOut"; optedOut = true }
    override suspend fun optIn() { calls += "optIn"; optedOut = false }
    override suspend fun refreshConfig(): RemoteConfig { calls += "refreshConfig"; return config }
}

class LoyaltteBridgeTest {
    private lateinit var backend: FakeBackend
    private lateinit var bridge: LoyaltteBridge
    private val events = mutableListOf<Map<String, Any?>>()
    private var safe = true

    @Before
    fun setUp() {
        backend = FakeBackend()
        events.clear()
        bridge = LoyaltteBridge(backend, { safe }, { events += it })
    }

    private suspend fun errorOf(block: suspend () -> Any?): BridgeError {
        try {
            block()
        } catch (e: BridgeError) {
            return e
        }
        fail("expected a BridgeError")
        throw AssertionError()
    }

    // ---- errors keep the native codes -------------------------------------------------------------

    @Test fun `an SDK failure rejects with its native code, status and server code`() = runTest {
        backend.failWith = LoyaltteException(ErrorCode.SESSION_ENDED, "ended", 404, "NOT_FOUND")
        val e = errorOf { bridge.inbox(null) }
        assertEquals("SESSION_ENDED", e.code)
        assertEquals(404, e.status)
        assertEquals("NOT_FOUND", e.serverCode)
        assertEquals("NO_CONNECTION", run { backend.failWith = LoyaltteException(ErrorCode.NO_CONNECTION, "offline"); errorOf { bridge.member() }.code })
        assertEquals("FORBIDDEN", run { backend.failWith = LoyaltteException(ErrorCode.FORBIDDEN, "bad", 403); errorOf { bridge.identify("c", "s", 1.0) }.code })
    }

    @Test fun `init errors from a bad key or address are INVALID_CONFIGURATION`() {
        backend.initError = IllegalArgumentException("Loyaltte: that is a SECRET key")
        try {
            bridge.init("lak_x", "https://api", false)
            fail("expected an error")
        } catch (e: BridgeError) {
            assertEquals("INVALID_CONFIGURATION", e.code)
        }
    }

    @Test fun `init hands the core the key and address and points the listener at the bridge`() {
        bridge.init("lak_test_key_1", "https://api.example", true)
        assertEquals("lak_test_key_1", backend.configured?.publishableKey)
        assertEquals("https://api.example", backend.configured?.baseUrl)
        assertTrue(backend.configured?.debug == true)
        assertTrue(backend.registered != null)
    }

    // ---- identify stays verified ------------------------------------------------------------------

    @Test fun `identify passes the server's signature through untouched`() = runTest {
        val r = bridge.identify("9876500001", "a".repeat(64), 1_800_000_000.0)
        assertEquals("signed_in", r["status"])
        assertEquals("Asha", r["firstName"])
        assertEquals(listOf("identify(9876500001,${"a".repeat(64)},1800000000)"), backend.calls)
    }

    // ---- events -----------------------------------------------------------------------------------

    @Test fun `track never throws`() {
        backend.failWith = LoyaltteException(ErrorCode.UNKNOWN, "boom")
        bridge.track("product_viewed", mapOf("sku" to "K-1"))
        assertEquals(listOf("track(product_viewed)"), backend.calls)
    }

    // ---- push -------------------------------------------------------------------------------------

    @Test fun `registerPush gives the core an FCM token by default and reports reachable`() = runTest {
        val r = bridge.registerPush("fcm-token", null, "granted")
        assertEquals("fcm-token", backend.token)
        assertEquals(PushProvider.FCM, backend.provider)
        assertEquals(true, r["reachable"])
        assertEquals(false, r["linked"])
        assertEquals("inst_fake0000000001", r["installId"])
    }

    @Test fun `registerPush takes HMS, forgets a blank token and refuses APNs`() = runTest {
        bridge.registerPush("hms-token", "hms", null)
        assertEquals(PushProvider.HMS, backend.provider)
        bridge.registerPush("  ", "fcm", null)
        assertNull(backend.token)
        assertTrue("a blank token must tell the server to forget it", "unregisterPush" in backend.calls)
        assertEquals("UNSUPPORTED", errorOf { bridge.registerPush("abcd", "apns", null) }.code)
        assertEquals("INVALID_ARGUMENT", errorOf { bridge.registerPush("abcd", "carrier-pigeon", null) }.code)
    }

    @Test fun `reachable is null when the install cannot be asked`() = runTest {
        backend.failWith = LoyaltteException(ErrorCode.NO_CONNECTION, "offline")
        val r = bridge.registerPush("fcm-token", null, null)
        assertNull(r["reachable"])
        assertEquals("fcm-token", backend.token) // the core keeps the registration and sends it later
    }

    @Test fun `receipts dispatch by kind and a push's own data is text`() {
        val data = mapOf<String, Any?>("lyt_mid" to "a1b2c3d4e5f6", "n" to 3, "ok" to true, "aps" to mapOf("x" to 1), "nothing" to null)
        assertNull(bridge.handleNotification("delivered", data, null))
        assertNull(bridge.handleNotification("dismissed", data, null))
        assertEquals("https://example.com/x", bridge.handleNotification("opened", data, "b1"))
        assertEquals("https://example.com/x", bridge.handleNotification("opened", data, ""))
        assertEquals(listOf("handlePush", "dismissed", "open(b1)", "open(-)"), backend.calls)
        assertEquals(mapOf("lyt_mid" to "a1b2c3d4e5f6", "n" to "3", "ok" to "true"), backend.handled.first())
        try {
            bridge.handleNotification("nope", data, null)
            fail("expected an error")
        } catch (e: BridgeError) {
            assertEquals("INVALID_ARGUMENT", e.code)
        }
    }

    @Test fun `an unsafe link from a push is not handed back`() {
        safe = false
        assertNull(bridge.handleNotification("opened", mapOf("lyt_mid" to "a1b2c3d4e5f6"), null))
        assertTrue(backend.calls.contains("open(-)")) // the receipt is still recorded
    }

    // ---- inbox, member card, consent --------------------------------------------------------------

    @Test fun `inbox keeps the paging cursor and the business data`() = runTest {
        val r = bridge.inbox(null)
        @Suppress("UNCHECKED_CAST") val m = (r["messages"] as List<Map<String, Any?>>).single()
        assertEquals("2026-12-01T10:00:00.123456+00:00", m["createdAt"])
        assertEquals(mapOf("offer" to "42"), m["data"])
        assertNull(m["imageUrl"])
        assertEquals(1, r["unread"])
        assertEquals(true, r["more"])
    }

    @Test fun `an unsafe inbox link or a non-https image never reaches JS`() = runTest {
        safe = false
        @Suppress("UNCHECKED_CAST") val m = (bridge.inbox(null)["messages"] as List<Map<String, Any?>>).single()
        assertNull(m["deepLink"])
        safe = true
        @Suppress("UNCHECKED_CAST") val ok = (bridge.inbox(null)["messages"] as List<Map<String, Any?>>).single()
        assertEquals("kaveri://x", ok["deepLink"])
    }

    @Test fun `markRead and delete take all or ids`() = runTest {
        assertEquals(2, bridge.markRead(listOf("a", "b")))
        assertEquals(7, bridge.markRead(null))
        assertEquals(1, bridge.deleteMessages(listOf("a")))
        assertEquals(7, bridge.deleteMessages(null))
    }

    @Test fun `the member card is flat and keeps the tier's own fields`() = runTest {
        val m = bridge.member()
        assertEquals(1200, m["pointsBalance"])
        assertEquals("Gold", m["tierName"])
        @Suppress("UNCHECKED_CAST") assertEquals(2, (m["tier"] as Map<String, Any?>)["level"])
        assertEquals("K7MPQ-3XR9T", m["memberCode"])
        assertEquals("qr-payload", m["qrPayload"])
        assertEquals("2026-12-01T10:03:00Z", m["qrRefreshAfter"])
    }

    @Test fun `consent and channel choices`() = runTest {
        @Suppress("UNCHECKED_CAST") assertEquals(true, (bridge.consent()["push"] as Map<String, Any?>)["reachable"])
        val s = bridge.setChannelConsent(mapOf("sms" to false, "email" to true))
        assertNull(s["push"])
        assertTrue(backend.calls.contains("setChannelConsent(email=true,sms=false)"))
        assertEquals("INVALID_ARGUMENT", errorOf { bridge.setChannelConsent(mapOf("sms" to "no")) }.code)
    }

    @Test fun `opt out is the core's opt out`() = runTest {
        bridge.optOut()
        assertTrue(backend.optedOut)
        assertEquals(true, bridge.status()["optedOut"])
        bridge.optIn()
        assertFalse(backend.optedOut)
    }

    @Test fun `status names the native core and the server's config`() = runTest {
        val s = bridge.refreshConfig()
        assertEquals("android/0.1.1", s["sdkVersion"])
        assertEquals(true, s["supported"])
        assertEquals("0.1.0", s["minSupportedVersion"])
        assertEquals(mapOf("events" to true), s["features"])
    }

    // ---- events from the core ---------------------------------------------------------------------

    @Test fun `listener callbacks become JS events`() {
        bridge.init("lak_test_key_1", "https://api.example", false)
        val l = backend.registered!!
        l.onSessionEnded()
        l.onPaused(PausedReason.OPTED_OUT, true)
        l.onUnsupportedVersion("2.0.0")
        l.onError(LoyaltteException(ErrorCode.SERVER_ERROR, "down", 503, "X"))
        assertEquals(listOf("sessionEnded", "paused", "unsupportedVersion", "error"), events.map { it["type"] })
        assertEquals("OPTED_OUT", events[1]["reason"])
        assertEquals(true, events[1]["paused"])
        assertEquals("2.0.0", events[2]["minSupportedVersion"])
        assertEquals("SERVER_ERROR", events[3]["code"])
        assertEquals(503, events[3]["status"])
    }
}
