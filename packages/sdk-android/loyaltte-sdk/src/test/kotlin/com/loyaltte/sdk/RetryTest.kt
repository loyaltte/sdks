package com.loyaltte.sdk

import com.loyaltte.sdk.internal.Retry
import kotlin.random.Random
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** contract/rules/retry.json, as unit tests with a seeded random and a fake clock. */
class RetryTest {
    private val rules = JSONObject(resource("rules/retry.json"))
    private val cfg = RemoteConfig()

    @Test fun `backoff ceilings match the contract examples`() {
        val ex = rules.getJSONArray("examples")
        for (i in 0 until ex.length()) {
            val e = ex.getJSONObject(i)
            assertEquals("attempt ${e.getInt("attempt")}", e.getLong("max_ms"), Retry.backoffCeilingMs(cfg, e.getInt("attempt")))
        }
    }

    @Test fun `full jitter stays inside zero and the ceiling`() {
        val random = Random(7)
        for (attempt in 1..8) {
            val ceiling = Retry.backoffCeilingMs(cfg, attempt)
            repeat(500) {
                val d = Retry.delayMs(cfg, attempt, 503, null, random)
                assertTrue("attempt $attempt gave $d", d in 0..ceiling)
            }
        }
    }

    @Test fun `jitter really spreads (not a constant)`() {
        val random = Random(1)
        val seen = (1..200).map { Retry.delayMs(cfg, 5, 503, null, random) }.toSet()
        assertTrue(seen.size > 100)
    }

    @Test fun `retry-after wins when bigger than the jitter, capped at an hour`() {
        val ex = rules.getJSONArray("retry_after_examples")
        for (i in 0 until ex.length()) {
            val e = ex.getJSONObject(i)
            // A random whose first draw is the example's jitter: nextLong(bound) is deterministic in a fixed-seed fake.
            val fixed = object : Random() {
                override fun nextBits(bitCount: Int) = 0
                override fun nextLong(until: Long) = e.getLong("jitter_ms").coerceAtMost(until - 1)
            }
            val wait = Retry.delayMs(cfg, e.getInt("attempt"), 429, e.getLong("retry_after_seconds"), fixed)
            // the example's jitter may exceed this attempt's ceiling: the formula is max(retry_after, jitter), capped
            val expected = minOf(3_600_000L, maxOf(e.getLong("retry_after_seconds") * 1000, fixed.nextLong(Retry.backoffCeilingMs(cfg, e.getInt("attempt")) + 1)))
            assertEquals(expected, wait)
            assertTrue(wait >= minOf(3_600_000L, e.getLong("retry_after_seconds") * 1000))
        }
    }

    @Test fun `retry-after is ignored on other statuses and when switched off`() {
        val random = Random(3)
        repeat(100) { assertTrue(Retry.delayMs(cfg, 1, 500, 30, random) <= 1000) }
        val off = cfg.copy(honourRetryAfter = false)
        repeat(100) { assertTrue(Retry.delayMs(off, 1, 429, 30, random) <= 1000) }
    }

    @Test fun `a server that retunes retry numbers is obeyed`() {
        val slow = cfg.copy(retryBaseMs = 10, retryMultiplier = 3.0, retryMaxMs = 500)
        assertEquals(10, Retry.backoffCeilingMs(slow, 1))
        assertEquals(30, Retry.backoffCeilingMs(slow, 2))
        assertEquals(500, Retry.backoffCeilingMs(slow, 9))
    }

    // --- the core's loop, end to end with a scripted server and a fake clock --------------------------------

    @Test fun `503 twice then success gives two waits inside their ceilings and the events leave the queue`() = runBlocking {
        var n = 0
        val t = ScriptedTransport { req ->
            if (req.url.endsWith("/events")) { if (++n <= 2) reply(503) else reply(200, """{"accepted":2,"duplicates":0,"rejected":[],"dropped_properties":0}""") }
            else reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true,"device_secret":"s3cret"}""")
        }
        val h = Harness(t)
        h.core.track("page_viewed", emptyMap()); h.core.track("page_viewed", emptyMap())
        h.core.flush()
        assertEquals(3, t.to("events").size)
        assertEquals(2, h.core.waitsMs.size)
        assertTrue(h.core.waitsMs[0] in 0..1000 && h.core.waitsMs[1] in 0..2000)
        assertEquals(0, h.core.queueLength())
        // the same ids every time
        val ids = t.bodies("events").map { b -> (0 until b.getJSONArray("events").length()).map { b.getJSONArray("events").getJSONObject(it).getString("id") } }
        assertEquals(ids[0], ids[1]); assertEquals(ids[1], ids[2])
    }

    @Test fun `stops after max attempts, keeps the events, and reports it`() = runBlocking {
        val t = ScriptedTransport { req -> if (req.url.endsWith("/events")) reply(503) else reply(200, """{"device_id":"d","status":"active","created":false,"linked":false,"reachable":true}""") }
        val h = Harness(t)
        h.core.track("a", emptyMap())
        h.core.flush()
        assertEquals(8, t.to("events").size)
        assertEquals(7, h.core.waitsMs.size)
        assertEquals(1, h.core.queueLength())
        assertTrue(h.callbacks.contains("error:RETRIES_EXHAUSTED"))
        // a later flush tries again
        t.handler = { req -> if (req.url.endsWith("/events")) reply(200, """{"accepted":1,"duplicates":0,"rejected":[],"dropped_properties":0}""") else reply(200, """{"device_id":"d","status":"active","created":false,"linked":false,"reachable":true}""") }
        h.core.flush()
        assertEquals(0, h.core.queueLength())
    }

    @Test fun `a 429 with Retry-After waits at least that long`() = runBlocking {
        var first = true
        val t = ScriptedTransport { req ->
            if (req.url.endsWith("/events")) { if (first) { first = false; reply(429, "{}", mapOf("Retry-After" to "30")) } else reply(200, """{"accepted":1,"duplicates":0,"rejected":[],"dropped_properties":0}""") }
            else reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true}""")
        }
        val h = Harness(t)
        h.core.track("a", emptyMap()); h.core.flush()
        assertEquals(1, h.core.waitsMs.size)
        assertTrue(h.core.waitsMs[0] in 30_000..3_600_000)
    }

    @Test fun `a lost reply retries with the same ids and the second answer is a duplicate`() = runBlocking {
        var n = 0
        val t = ScriptedTransport { req ->
            if (req.url.endsWith("/events")) { if (++n == 1) fail() else reply(200, """{"accepted":0,"duplicates":1,"rejected":[],"dropped_properties":0}""") }
            else reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true}""")
        }
        val h = Harness(t)
        h.core.track("a", emptyMap()); h.core.flush()
        assertEquals(2, t.to("events").size)
        assertEquals(0, h.core.queueLength())
    }

    @Test fun `config retunes the retry numbers without a release`() = runBlocking {
        val t = ScriptedTransport { req ->
            when {
                req.url.endsWith("/config") -> reply(200, """{"config_version":2,"sdk":{},"features":{},"events":{"batch_size":20},"retry":{"base_ms":5,"max_ms":50,"multiplier":2,"max_attempts":3,"honour_retry_after":true,"retry_statuses":[503]},"identity":{},"push":{}}""")
                req.url.endsWith("/events") -> reply(503)
                else -> reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true}""")
            }
        }
        val h = Harness(t)
        h.core.refreshConfig()
        h.core.track("a", emptyMap()); h.core.flush()
        assertEquals(3, t.to("events").size)
        assertTrue(h.core.waitsMs.all { it <= 50 })
    }
}
