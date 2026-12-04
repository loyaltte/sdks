package com.loyaltte.sdk

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** contract/rules/identity.json: the HMAC vectors (what the brand's server computes), and what the SDK does with the result. */
class IdentityTest {
    private val rules = JSONObject(resource("rules/identity.json"))
    private val secret = rules.getString("secret")

    @Test fun `the brand-server signer reproduces every HMAC vector (plain and install-bound, UTF-8)`() {
        val vs = rules.getJSONArray("vectors")
        for (i in 0 until vs.length()) {
            val v = vs.getJSONObject(i)
            val c = v.getString("customer_id"); val ts = v.getLong("timestamp"); val inst = v.getString("install_id")
            assertEquals(v.getString("plain"), BrandSigner.hmac(secret, "$c:$ts"))
            assertEquals(v.getString("install_bound"), BrandSigner.installBound(secret, c, ts, inst))
        }
    }

    private fun signedInTransport(): ScriptedTransport = ScriptedTransport { req ->
        when {
            req.url.endsWith("/devices") -> reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true,"device_secret":"dsec_abcdef"}""")
            req.url.endsWith("/identify") -> reply(200, """{"status":"signed_in","session":"sess-1","expires_at":"2027-01-01T00:00:00Z","first_name":"Asha"}""")
            req.url.endsWith("/sign-out") -> reply(200, """{"status":"signed_out"}""")
            req.url.endsWith("/member") -> reply(200, """{"first_name":"Asha","points_balance":1240,"points_value":"310.00","currency":"INR","points_expiring_soon":200,"tier":{"name":"Gold"},"rewards":[],"vouchers":[],"session_expires_at":"2027-01-01T00:00:00Z","member_card":{"code":"K7MPQ-3XR9T","qr":{"token":"LYT1.X","expires_at":"2027-01-01T00:00:00Z","refresh_after":"2027-01-01T00:00:00Z"}}}""")
            else -> reply(200, """{"accepted":0,"duplicates":0,"rejected":[],"dropped_properties":0}""")
        }
    }

    @Test fun `identify passes the brand's values on untouched, bound to this install, with the install secret`() = runBlocking {
        val t = signedInTransport()
        val h = Harness(t)
        val ts = h.clock.now / 1000
        val sig = BrandSigner.installBound(secret, "KAV-1029", ts, h.core.installId)
        val r = h.core.identify("KAV-1029", sig, ts)
        assertTrue(r.signedIn); assertEquals("Asha", r.firstName)
        val body = t.bodies("identify").single()
        assertEquals("install", body.getString("bind"))
        assertEquals(sig, body.getString("signature"))
        assertEquals(ts, body.getLong("timestamp"))
        assertEquals(h.core.installId, body.getString("install_id"))
        // the secret handed out at registration is sent as a header, and never the identify secret
        assertEquals("dsec_abcdef", t.to("identify").single().headers["X-Loyaltte-Device-Secret"])
        assertFalse(t.requests.any { (it.body ?: "").contains(secret) })
        assertTrue(h.core.hasSession())
    }

    @Test fun `the first registration asks for an install secret and every call names the SDK and key`() = runBlocking {
        val t = signedInTransport()
        val h = Harness(t, sdkVersion = "1.2.0")
        h.core.start()
        assertTrue(t.bodies("devices").first().getBoolean("request_device_secret"))
        h.core.setPushToken("fcm-token-0123456789", PushProvider.FCM); h.core.idle()
        assertFalse(t.bodies("devices").last().has("request_device_secret")) // already holds one
        h.core.track("a", emptyMap()); h.core.flush()
        for (req in t.requests) {
            assertEquals("android/1.2.0", req.headers["X-Loyaltte-SDK"])
            assertEquals("lak_test_key_0000000001", req.headers["X-Loyaltte-Key"])
        }
    }

    @Test fun `bad input never reaches the network and offline fails fast`() = runBlocking {
        val t = signedInTransport()
        val h = Harness(t)
        for (bad in listOf("abc", "G".repeat(64), "A".repeat(64))) {
            try { h.core.identify("x", bad, 1); fail() } catch (e: LoyaltteException) { assertEquals(ErrorCode.VALIDATION, e.code) }
        }
        h.device.online = false
        try { h.core.identify("x", "a".repeat(64), 1); fail() } catch (e: LoyaltteException) { assertEquals(ErrorCode.NO_CONNECTION, e.code) }
        assertEquals(0, t.requests.size)
    }

    @Test fun `a 404 on a session read ends the session once, tells the app, and does not retry`() = runBlocking {
        val t = signedInTransport()
        val h = Harness(t)
        h.core.identify("KAV", "a".repeat(64), 1)
        t.handler = { reply(404, """{"error":{"code":"NOT_FOUND","message":"Signed out."}}""") }
        try { h.core.member(); fail() } catch (e: LoyaltteException) { assertEquals(ErrorCode.SESSION_ENDED, e.code) }
        assertEquals(1, t.to("member").size)
        assertFalse(h.core.hasSession())
        assertTrue(h.callbacks.contains("session_ended"))
        try { h.core.member(); fail() } catch (e: LoyaltteException) { assertEquals(ErrorCode.NOT_SIGNED_IN, e.code) }
    }

    @Test fun `sign out clears the session first and keeps the server call when offline, then sends it later`() = runBlocking {
        val t = signedInTransport()
        val h = Harness(t)
        h.core.identify("KAV", "a".repeat(64), 1)
        h.device.online = false
        h.core.signOut()
        assertFalse(h.core.hasSession())
        assertEquals(0, t.to("sign-out").size)
        h.device.online = true
        h.core.onConnectivityChanged(true); h.core.idle()
        assertEquals(1, t.to("sign-out").size)
        assertEquals("sess-1", t.bodies("sign-out").single().getString("session"))
        // and it is not sent twice
        h.core.syncState()
        assertEquals(1, t.to("sign-out").size)
    }

    @Test fun `the session and the install secret never go to disk in plain text`() = runBlocking {
        val t = signedInTransport()
        val kv = com.loyaltte.sdk.internal.MemoryKeyValueStore()
        val h = Harness(t, kv = kv)
        h.core.identify("KAV", "a".repeat(64), 1)
        h.core.signOut() // puts the session into the pending sign-out list (secret store) while offline? online: sent
        for (key in listOf("session", "device_secret", "pending_signouts", "outbox", "state")) {
            val v = kv.get(key)
            assertTrue("$key leaked: $v", v == null || (!v.contains("sess-1") && !v.contains("dsec_abcdef")))
        }
        assertNotNull(h.core.installId)
    }

    @Test fun `a wrong install secret (403) makes a new install and registers again, not a loop`() = runBlocking {
        var forbidden = true
        val t = ScriptedTransport { req ->
            when {
                req.url.endsWith("/events") && forbidden -> { forbidden = false; reply(403, """{"error":{"code":"FORBIDDEN","message":"secret"}}""") }
                req.url.endsWith("/devices") -> reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true,"device_secret":"dsec_two"}""")
                else -> reply(200, """{"accepted":1,"duplicates":0,"rejected":[],"dropped_properties":0}""")
            }
        }
        val h = Harness(t)
        h.core.start()
        val first = h.core.installId
        h.core.track("a", emptyMap()); h.core.flush()
        assertTrue(h.core.installId != first)
        assertEquals(1, h.core.queueLength()) // still queued
        h.core.flush()
        assertEquals(0, h.core.queueLength())
        assertEquals(2, t.to("devices").size)
    }
}
