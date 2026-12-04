package com.loyaltte.sdk

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreBehaviourTest {
    private val registered = """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true,"device_secret":"dsec_one"}"""
    private val accepted = """{"accepted":1,"duplicates":0,"rejected":[],"dropped_properties":0}"""

    @Test fun `offline makes no request, keeps everything, and flushes at once when the network returns`() = runBlocking {
        val t = ScriptedTransport { req -> if (req.url.endsWith("/events")) reply(200, accepted.replace("1", "3")) else reply(200, registered) }
        val h = Harness(t)
        h.device.online = false
        repeat(3) { h.core.track("a", emptyMap()) }
        h.core.flush()
        assertEquals(0, t.requests.size)
        assertEquals(3, h.core.queueLength())
        h.device.online = true
        h.core.onConnectivityChanged(true); h.core.idle()
        h.core.flush()
        assertEquals(1, t.to("events").size)
        assertEquals(0, h.core.queueLength())
    }

    @Test fun `queued events survive a restart with the same ids`() = runBlocking {
        val t = ScriptedTransport { req -> if (req.url.endsWith("/events")) reply(200, accepted.replace("1", "2")) else reply(200, registered) }
        val h = Harness(t); h.device.online = false
        h.core.track("a", emptyMap()); h.core.track("b", emptyMap())
        val h2 = Harness(t, kv = h.kv, secrets = h.secrets, events = h.events)
        h2.core.track("c", emptyMap())
        h2.core.flush()
        val ids = t.bodies("events").single().getJSONArray("events").let { a -> (0 until a.length()).map { a.getJSONObject(it).getString("type") } }
        assertEquals(listOf("a", "b", "c"), ids)
    }

    @Test fun `a refused batch (400) is dropped and the rest goes on`() = runBlocking {
        var n = 0
        val t = ScriptedTransport { req ->
            if (req.url.endsWith("/events")) { if (++n == 1) reply(400, """{"error":{"code":"VALIDATION_ERROR","message":"bad"}}""") else reply(200, accepted) } else reply(200, registered)
        }
        val h = Harness(t)
        h.core.refreshConfig() // defaults
        repeat(2) { h.core.track("a", emptyMap()) }
        h.core.flush()
        assertEquals(0, h.core.queueLength())
        assertEquals(1, t.to("events").size) // dropped, not retried
        assertTrue(h.callbacks.contains("error:VALIDATION"))
    }

    @Test fun `per-event rejects in a 200 are dropped, not retried`() = runBlocking {
        val t = ScriptedTransport { req ->
            if (req.url.endsWith("/events")) reply(200, """{"accepted":1,"duplicates":0,"rejected":[{"index":1,"id":null,"reason":"bad"}],"dropped_properties":0}""") else reply(200, registered)
        }
        val h = Harness(t)
        h.core.track("a", emptyMap()); h.core.track("b", emptyMap()); h.core.flush()
        assertEquals(0, h.core.queueLength()); assertEquals(1, t.to("events").size)
    }

    @Test fun `MODULE_OFF pauses events (kept), tells the app, and a config refresh resumes them`() = runBlocking {
        var off = true
        val t = ScriptedTransport { req ->
            when {
                req.url.endsWith("/events") -> if (off) reply(403, """{"error":{"code":"MODULE_OFF","message":"off"}}""") else reply(200, accepted)
                req.url.endsWith("/config") -> reply(200, """{"config_version":1,"sdk":{},"features":{},"events":{},"retry":{},"identity":{},"push":{}}""")
                else -> reply(200, registered)
            }
        }
        val h = Harness(t)
        h.core.track("a", emptyMap()); h.core.flush()
        assertTrue(h.core.isPaused(PausedReason.EVENTS_OFF))
        assertEquals(1, h.core.queueLength())
        h.core.flush() // paused: no more calls
        assertEquals(1, t.to("events").size)
        off = false
        h.core.refreshConfig()
        assertFalse(h.core.isPaused(PausedReason.EVENTS_OFF))
        h.core.flush()
        assertEquals(0, h.core.queueLength())
        assertTrue(h.callbacks.containsAll(listOf("paused:EVENTS_OFF:true", "paused:EVENTS_OFF:false")))
    }

    @Test fun `an unknown key (404) pauses everything and surfaces a configuration error`() = runBlocking {
        val t = ScriptedTransport { reply(404, """{"error":{"code":"NOT_FOUND","message":"no key"}}""") }
        val h = Harness(t)
        h.core.track("a", emptyMap()); h.core.flush()
        assertTrue(h.core.isPaused(PausedReason.INVALID_KEY))
        assertEquals(1, h.core.queueLength())
        assertTrue(h.callbacks.contains("error:INVALID_KEY"))
    }

    @Test fun `an old SDK is told once and keeps working`() = runBlocking {
        val t = ScriptedTransport { req ->
            if (req.url.endsWith("/config")) reply(200, """{"config_version":1,"sdk":{"platform":"android","version":"0.9.0","min_supported_version":"1.0.0","supported":false},"features":{},"events":{},"retry":{},"identity":{},"push":{}}""")
            else reply(200, accepted)
        }
        val h = Harness(t)
        h.core.start()
        assertEquals(false, h.core.config.supported)
        assertTrue(h.callbacks.contains("unsupported:1.0.0"))
    }

    @Test fun `registration is re-sent only when something changed, and the token provider is passed (HMS)`() = runBlocking {
        val t = ScriptedTransport { reply(200, registered) }
        val h = Harness(t)
        h.core.start()
        assertEquals(1, t.to("devices").size)
        h.core.start()
        assertEquals(1, t.to("devices").size) // unchanged: not re-sent
        h.core.setPushToken("hms-token-0123456789", PushProvider.HMS); h.core.idle()
        assertEquals(2, t.to("devices").size)
        assertEquals("hms", t.bodies("devices").last().getString("provider"))
        h.device.permission = PushPermission.DENIED
        h.core.updateRegistration(); h.core.syncState()
        assertEquals(3, t.to("devices").size)
        assertEquals("denied", t.bodies("devices").last().getString("push_permission"))
    }

    @Test fun `receipts are queued, sent oldest first, survive offline, and are capped at 200`() = runBlocking {
        val t = ScriptedTransport { req -> if (req.url.endsWith("/receipts")) reply(200, """{"accepted":1}""") else reply(200, registered) }
        val h = Harness(t); h.core.start()
        h.device.online = false
        val n = h.core.parsePush(mapOf("lyt_mid" to "mid-aaaaaa", "lyt_link" to "app://x", "lyt_buttons" to """[{"id":"b1","label":"Go","deepLink":"app://go"}]""", "k" to "v"))!!
        assertEquals("app://go", n.deepLinkFor("b1")); assertEquals("app://x", n.deepLinkFor(null)); assertEquals(mapOf("k" to "v"), n.data)
        h.core.receipt("delivered", n, null); h.core.receipt("opened", n, "b1")
        assertEquals(0, t.to("receipts").size)
        h.device.online = true
        h.core.syncState()
        assertEquals(listOf("delivered", "opened"), t.bodies("receipts").map { it.getString("kind") })
        assertEquals("b1", t.bodies("receipts").last().getString("action"))
        h.device.online = false
        repeat(250) { h.core.receipt("delivered", n, null) }
        h.device.online = true
        h.core.syncState()
        assertEquals(2 + 200, t.to("receipts").size)
    }

    @Test fun `a push that is not Loyaltte's is ignored`() {
        val h = Harness(ScriptedTransport { reply(200) })
        assertEquals(null, h.core.parsePush(mapOf("foo" to "bar")))
        assertEquals(null, h.core.parsePush(null))
    }

    @Test fun `inbox, member and consent parse the wire shapes`() = runBlocking {
        val t = ScriptedTransport { req ->
            when {
                req.url.endsWith("/identify") -> reply(200, """{"status":"signed_in","session":"s","expires_at":null,"first_name":null}""")
                req.url.endsWith("/inbox") -> reply(200, """{"messages":[{"id":"1","title":"T","body":"B","image_url":null,"deep_link":"app://x","data":{"a":1},"message_id":"m","created_at":"2026-12-01T10:00:00+00:00","read":false}],"unread":1,"more":false}""")
                req.url.endsWith("/inbox/read") || req.url.endsWith("/inbox/delete") -> reply(200, """{"updated":1}""")
                req.url.endsWith("/member") -> reply(200, """{"first_name":"Asha","points_balance":1240,"points_value":"310.00","currency":"INR","points_expiring_soon":null,"tier":{"name":"Gold"},"rewards":[{"id":"r"}],"vouchers":[],"member_card":{"code":"K7","qr":{"token":"LYT1.Q","expires_at":"e","refresh_after":"r"}}}""")
                req.url.endsWith("/consent") -> reply(200, """{"push":{"opted_out":false,"reachable":true},"channels":[{"channel":"sms","subscribed":true,"status":"opted_in"}]}""")
                else -> reply(200, registered)
            }
        }
        val h = Harness(t)
        h.core.identify("c", "a".repeat(64), 1)
        val inbox = h.core.inbox(null)
        assertEquals("T", inbox.messages.single().title); assertEquals("app://x", inbox.messages.single().deepLink); assertEquals(null, inbox.messages.single().imageUrl); assertEquals(1, inbox.unread)
        assertEquals(1, h.core.markRead(listOf("1"))); assertEquals(1, h.core.markRead(null)); assertEquals(1, h.core.deleteMessages(null))
        assertEquals("all", t.bodies("inbox/read").last().getString("ids"))
        val m = h.core.member()
        assertEquals("Gold", m.tier?.name); assertEquals("K7", m.memberCode); assertEquals("LYT1.Q", m.qrPayload); assertEquals(1240, m.pointsBalance); assertEquals(null, m.pointsExpiringSoon)
        val c = h.core.consent()
        assertEquals(true, c.push?.reachable); assertEquals("sms", c.channels.single().channel)
    }
}
