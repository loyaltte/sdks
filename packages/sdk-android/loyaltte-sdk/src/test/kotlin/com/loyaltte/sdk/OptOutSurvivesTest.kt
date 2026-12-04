package com.loyaltte.sdk

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server makes a new device record opted IN; while the customer is opted out the core must say "no pushes" again. */
class OptOutSurvivesTest {
    private val ok = """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true,"device_secret":"dsec_one","push":{"opted_out":true,"reachable":false},"accepted":1}"""

    private fun consents(t: ScriptedTransport) = t.bodies("consent").map { it.getBoolean("push") }

    @Test fun `opt out, then register with a new token, and the server ends opted out`() = runBlocking {
        val t = ScriptedTransport { reply(200, ok) }
        val h = Harness(t)
        h.core.optOut()
        assertEquals(listOf(false), consents(t))
        h.core.setPushToken("tok-2", PushProvider.FCM)
        h.core.idle(); h.core.syncState()
        assertEquals(listOf(false, false), consents(t))
        val order = t.requests.map { it.url.substringAfter("/sdk/") }.filter { it == "devices" || it == "consent" }
        assertEquals("devices", order[order.size - 2]); assertEquals("consent", order.last())
        h.core.setPushToken("tok-3", PushProvider.FCM)
        h.core.idle(); h.core.syncState()
        assertEquals(3, consents(t).size)
        assertTrue(consents(t).none { it })
    }

    @Test fun `a confirmed opt-out is not sent again on every sync`() = runBlocking {
        val t = ScriptedTransport { reply(200, ok) }
        val h = Harness(t)
        h.core.optOut()
        h.core.syncState(); h.core.syncState()
        assertEquals(1, consents(t).size)
    }

    @Test fun `an opt-out the server never confirmed is retried after a restart`() = runBlocking {
        var down = true
        val t = ScriptedTransport { req -> if (down && req.url.endsWith("/consent")) fail() else reply(200, ok) }
        val h = Harness(t)
        h.core.optOut() // the registration went through, the opt-out did not
        down = false
        val h2 = Harness(t, kv = h.kv, secrets = h.secrets, events = h.events) // restart
        h2.core.syncState()
        assertEquals(false, consents(t).last())
        val after = consents(t).size
        h2.core.syncState()
        assertEquals("confirmed now, not sent again", after, consents(t).size)
    }

    @Test fun `an opt-out the server could not apply, because it lost the install, is sent after registering again`() = runBlocking {
        var lost = true
        val t = ScriptedTransport { req -> if (lost && req.url.endsWith("/consent")) reply(404, """{"error":{"code":"NOT_FOUND","message":"x"}}""") else reply(200, ok) }
        val h = Harness(t)
        h.core.optOut()
        lost = false
        h.core.syncState()
        h.core.syncState()
        assertEquals(2, t.to("devices").size)
        assertEquals(false, consents(t).last())
    }

    @Test fun `push on never overrides an opt-out`() = runBlocking {
        val t = ScriptedTransport { reply(200, ok) }
        val h = Harness(t)
        h.core.optOut()
        h.core.setPushEnabled(true)
        assertTrue(consents(t).none { it })
        h.core.optIn()
        assertEquals(true, consents(t).last())
    }

    @Test fun `a receipt is refused after opt-out, and one queued before it is never sent`() = runBlocking {
        val t = ScriptedTransport { reply(200, ok) }
        val h = Harness(t)
        h.device.online = false
        val n = h.core.parsePush(mapOf("lyt_mid" to "msg-123456"))!!
        h.core.receipt("delivered", n, null)
        h.core.optOut()
        h.device.online = true
        h.core.receipt("delivered", n, null)
        h.core.idle(); h.core.syncState()
        assertEquals(0, t.to("receipts").size)
    }

    @Test fun `a registration made while opted out carries opted_out, one made opted in omits it`() = runBlocking {
        val t = ScriptedTransport { reply(200, ok) }
        val h = Harness(t)
        h.core.syncState()
        assertTrue(t.bodies("devices").none { it.has("opted_out") })
        h.core.optOut()
        h.core.setPushToken("tok-2", PushProvider.FCM)
        h.core.idle(); h.core.syncState()
        assertEquals(true, t.bodies("devices").last().getBoolean("opted_out"))
        h.core.optIn()
        h.core.setPushToken("tok-3", PushProvider.FCM)
        h.core.idle(); h.core.syncState()
        assertTrue(!t.bodies("devices").last().has("opted_out"))
    }

    @Test fun `the follow-up opt-out still runs after a registration that carried opted_out`() = runBlocking {
        var down = true
        val t = ScriptedTransport { req -> if (down && req.url.endsWith("/consent")) fail() else reply(200, ok) }
        val h = Harness(t)
        h.core.optOut()
        h.core.setPushToken("tok-2", PushProvider.FCM)
        h.core.idle(); h.core.syncState()
        assertEquals(true, t.bodies("devices").last().getBoolean("opted_out"))
        down = false
        h.core.syncState()
        assertEquals(false, consents(t).last())
        val after = consents(t).size
        h.core.syncState()
        assertEquals("confirmed now, not sent again", after, consents(t).size)
    }
}
