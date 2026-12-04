package com.loyaltte.sdk

import com.loyaltte.sdk.internal.Privacy
import com.loyaltte.sdk.internal.UrlRules
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class PrivacyAndUrlTest {
    @Test fun `personal keys are dropped, at any depth, any case, whole words or not`() {
        val c = Privacy.clean(
            mapOf(
                "sku" to "K-1", "email" to "a@b.c", "Phone" to "9876500001", "customer_name" to "Asha", "mobile_no" to "1",
                "shipping_address" to "x", "Password" to "p", "device_token" to "t", "price" to 99,
                "items" to listOf(mapOf("sku" to "A", "phone" to "1")),
            ),
        )
        assertEquals(setOf("sku", "price", "items"), c.json.keys().asSequence().toSet())
        assertEquals(8, c.droppedKeys)
        assertFalse(c.json.toString().contains("9876500001"))
        assertFalse(c.json.getJSONArray("items").getJSONObject(0).has("phone"))
    }

    @Test fun `reserved names are the ones the server reserves`() {
        for (n in listOf("push_opened", "PUSH_delivered", "app_signed_in", "app_uninstalled", "web.page_viewed")) assertTrue(n, Privacy.isReservedEventName(n))
        for (n in listOf("product_viewed", "app_opened", "cart_added")) assertFalse(n, Privacy.isReservedEventName(n))
    }

    @Test fun `track never queues a reserved name, an empty name or an over-4KB event, and says why`() = runBlocking {
        val t = ScriptedTransport { reply(200) }
        val h = Harness(t)
        h.core.track("push_opened", emptyMap()); h.core.track("  ", emptyMap()); h.core.track("big", mapOf("p" to "x".repeat(5000)))
        h.core.track("ok", mapOf("email" to "a@b.c", "sku" to "K-1"))
        assertEquals(1, h.core.queueLength())
        assertEquals(3, h.callbacks.count { it == "error:EVENT_REJECTED" })
        h.core.flush()
        val sent = t.requests.filter { it.url.endsWith("/events") }.joinToString { it.body!! }
        assertFalse(sent.contains("a@b.c")); assertTrue(sent.contains("K-1"))
    }

    @Test fun `opt-out empties the queue, stops collection, survives a restart, and opt-in resumes`() = runBlocking {
        val t = ScriptedTransport { reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true,"push":{"opted_out":true,"reachable":false},"accepted":1,"duplicates":0,"rejected":[],"dropped_properties":0}""") }
        val h = Harness(t)
        h.core.track("a", emptyMap())
        h.core.optOut()
        assertEquals(0, h.core.queueLength())
        h.core.track("b", emptyMap())
        assertEquals(0, h.core.queueLength())
        assertTrue(h.core.isPaused(PausedReason.OPTED_OUT))
        assertEquals(false, t.bodies("consent").last().getBoolean("push"))
        val h2 = Harness(t, kv = h.kv, secrets = h.secrets, events = h.events) // restart
        h2.core.track("c", emptyMap())
        assertEquals(0, h2.core.queueLength())
        h2.core.optIn()
        h2.core.track("d", emptyMap())
        assertEquals(1, h2.core.queueLength())
    }

    @Test fun `only https is accepted, plus http to the emulator host in a debuggable build`() {
        assertEquals("https://api.loyaltte.com", UrlRules.validateBaseUrl("https://api.loyaltte.com/", debuggable = false))
        assertEquals("http://10.0.2.2:4011", UrlRules.validateBaseUrl("http://10.0.2.2:4011", debuggable = true))
        for ((u, dbg) in listOf("http://api.loyaltte.com" to true, "http://10.0.2.2:4011" to false, "ftp://x.y" to true, "https://u:p@x.y" to false, "api.loyaltte.com" to false)) {
            try { UrlRules.validateBaseUrl(u, dbg); fail(u) } catch (_: IllegalArgumentException) {}
        }
    }

    @Test fun `a secret key in an app is refused with a clear message`() {
        try { UrlRules.validateKey("lyt_live_abcdef"); fail() } catch (e: IllegalArgumentException) { assertTrue(e.message!!.contains("SECRET")) }
        try { UrlRules.validateKey("nonsense"); fail() } catch (_: IllegalArgumentException) {}
        UrlRules.validateKey("lak_good_key_0001")
    }

    @Test fun `a real server-made key (token_urlsafe, with - and _) is accepted`() {
        // The server makes keys as "lak_" + secrets.token_urlsafe(24): letters, digits, '-' and '_'.
        UrlRules.validateKey("lak_3Xa-9bQ_kZ-p0vW7mN2yR5tL8cDe")
        UrlRules.validateKey("lak_-leading-dash_and_underscore")
    }

    @Test fun `the config object never prints the key`() {
        assertFalse(LoyaltteConfig("lak_secretish_key").toString().contains("lak_"))
    }
}
