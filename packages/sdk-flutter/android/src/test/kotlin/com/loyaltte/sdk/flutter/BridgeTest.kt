package com.loyaltte.sdk.flutter

import com.loyaltte.sdk.Consent
import com.loyaltte.sdk.ChannelConsent
import com.loyaltte.sdk.ErrorCode
import com.loyaltte.sdk.Inbox
import com.loyaltte.sdk.InboxMessage
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.LoyaltteNotification
import com.loyaltte.sdk.PausedReason
import com.loyaltte.sdk.PushConsent
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

class ErrorsTest {
    @Test
    fun `core exception keeps its code, status and server code`() {
        val e = LoyaltteException(ErrorCode.FORBIDDEN, "bad signature", status = 403, serverCode = "FORBIDDEN")
        val f = e.toFlutterError()
        assertEquals("FORBIDDEN", f.code)
        @Suppress("UNCHECKED_CAST") val d = f.details as Map<String, Any?>
        assertEquals(403, d["status"])
        assertEquals("FORBIDDEN", d["serverCode"])
        assertEquals("FORBIDDEN", d["nativeCode"])
    }

    @Test
    fun `guarded maps the core exception`() {
        val f = assertFailsWith<FlutterError> { guarded { throw LoyaltteException(ErrorCode.NOT_INITIALIZED, "x") } }
        assertEquals("NOT_INITIALIZED", f.code)
    }

    @Test
    fun `a bad key becomes INVALID_CONFIGURATION`() {
        val f = assertFailsWith<FlutterError> { guarded { throw IllegalArgumentException("secret key") } }
        assertEquals("INVALID_CONFIGURATION", f.code)
    }

    @Test
    fun `an unexpected error never leaks its message`() {
        val f = assertFailsWith<FlutterError> { guarded { throw IllegalStateException("token=abc123") } }
        assertEquals("UNKNOWN", f.code)
        assert(!f.message.orEmpty().contains("abc123"))
    }

    @Test
    fun `event errors carry the native code`() {
        val w = LoyaltteException(ErrorCode.EVENT_REJECTED, "reserved", status = null).toWireError()
        assertEquals("EVENT_REJECTED", w.code)
        assertEquals("EVENT_REJECTED", w.nativeCode)
    }
}

class LinkPolicyTest {
    private val policy = LinkPolicy { it.startsWith("kaveri://") }

    @Test
    fun `https and the app's own scheme are allowed`() {
        assertEquals("https://loyaltte.com/x", policy.safe("https://loyaltte.com/x"))
        assertEquals("kaveri://rewards", policy.safe("kaveri://rewards"))
    }

    @Test
    fun `everything else is refused`() {
        for (bad in listOf(
            "http://loyaltte.com", "tel:100", "javascript:alert(1)", "market://details?id=x", "content://x", "https://", "", " ",
            "https:///x", " https://x.test", "https://x.test/a\tb", "https://x.test/\nb", "intent:#Intent;scheme=x;end", "file:///etc/passwd",
        )) {
            assertNull(policy.safe(bad), bad)
        }
        assertNull(policy.safe(null))
    }

    @Test
    fun `a catch-all own-link check never lets a web, file or intent scheme through`() {
        val any = LinkPolicy { true }
        for (bad in listOf("http://x.test", "file:///x", "content://x/y", "intent:#Intent;end", "javascript:1", "tel:1", "market://x"))
            assertNull(any.safe(bad), bad)
        assertEquals("kaveri://rewards", any.safe("kaveri://rewards"))
    }

    @Test
    fun `the scheme is case-insensitive and the canonical form is returned`() {
        assertEquals("HTTPS://loyaltte.com/x", policy.safe("HTTPS://loyaltte.com/x"))
    }

    @Test
    fun `pictures must be https`() {
        assertEquals("https://x.test/a.png", policy.image("https://x.test/a.png"))
        assertNull(policy.image("kaveri://a.png"))
        assertNull(policy.image("http://x.test/a.png"))
        assertNull(policy.image(null))
    }
}

class MappersTest {
    private val links = LinkPolicy { false }
    private fun msg(id: String, at: String) = InboxMessage(id, "t", "b", null, null, emptyMap(), null, at, false)

    @Test
    fun `inbox cursor is the last timestamp only while more exists`() {
        val more = Inbox(listOf(msg("1", "2026-12-02T10:00:00+00:00"), msg("2", "2026-12-01T10:00:00+00:00")), 2, true).toWire(links)
        assertEquals("2026-12-01T10:00:00+00:00", more.nextPageCursor)
        assertNull(Inbox(listOf(msg("1", "2026-12-02T10:00:00+00:00")), 0, false).toWire(links).nextPageCursor)
    }

    @Test
    fun `notification and consent map across`() {
        val n = LoyaltteNotification("m1", "https://x.test", "http://x.test/i.png", listOf(LoyaltteNotification.Button("b1", "Go", "tel:1")), true, mapOf("k" to "v")).toWire(links)
        assertEquals("m1", n.messageId)
        assertEquals("b1", n.buttons.single().id)
        assertEquals(true, n.silent)
        assertNull(n.imageUrl) // http picture refused
        assertEquals("", n.buttons.single().deepLink) // tel: link refused
        val c = Consent(PushConsent(optedOut = true, reachable = false), listOf(ChannelConsent("sms", false, "opted_out"))).toWire()
        assertEquals(true, c.pushOptedOut)
        assertEquals("sms", c.channels.single().channel)
    }

    @Test
    fun `paused reasons use the shared names`() {
        assertEquals(listOf("invalidKey", "eventsOff", "pushOff", "optedOut"), PausedReason.values().map { it.wire() })
    }
}
