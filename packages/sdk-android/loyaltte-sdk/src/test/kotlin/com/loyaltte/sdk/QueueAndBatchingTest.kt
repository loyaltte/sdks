package com.loyaltte.sdk

import com.loyaltte.sdk.internal.EventQueue
import com.loyaltte.sdk.internal.FileEventStore
import com.loyaltte.sdk.internal.MemoryEventStore
import com.loyaltte.sdk.internal.QueuedEvent
import java.io.File
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class QueueAndBatchingTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun ev(i: Int, at: Long = 1_000L + i) = QueuedEvent("id-$i", "page_viewed", at, JSONObject().put("i", i))

    @Test fun `a full queue drops the oldest and keeps the newest`() {
        val q = EventQueue(MemoryEventStore())
        var dropped = 0
        for (i in 1..1100) dropped += q.add(ev(i), 1000)
        assertEquals(100, dropped)
        assertEquals(100, q.droppedOldest)
        assertEquals(1000, q.size)
        val first = q.nextBatch(1, 65536, 100) { it.toJson() }.single()
        assertEquals("id-101", first.id)
    }

    @Test fun `events older than the age limit are dropped when read for sending`() {
        val q = EventQueue(MemoryEventStore())
        val day = 86_400_000L
        q.add(ev(1, at = 0), 1000); q.add(ev(2, at = 6 * day), 1000); q.add(ev(3, at = 8 * day), 1000)
        assertEquals(1, q.purgeExpired(nowMillis = 8 * day + 1, maxAgeMillis = 7 * day))
        assertEquals(2, q.size)
    }

    @Test fun `file store survives a restart, keeps order and ids, and forgets what was removed`() {
        val f = File(tmp.root, "events.log")
        var q = EventQueue(FileEventStore(f))
        for (i in 1..10) q.add(ev(i), 1000)
        q.remove(listOf("id-1", "id-2", "id-3"))
        q = EventQueue(FileEventStore(f)) // "restart"
        assertEquals(7, q.size)
        assertEquals(listOf("id-4", "id-5", "id-6"), q.nextBatch(3, 65536, 100) { it.toJson() }.map { it.id })
        assertEquals(JSONObject().put("i", 4).toString(), q.nextBatch(1, 65536, 100) { it.toJson() }.single().properties.toString())
    }

    @Test fun `a torn last line from a crash is skipped and the rest survives`() {
        val f = File(tmp.root, "events.log")
        val q = EventQueue(FileEventStore(f))
        for (i in 1..3) q.add(ev(i), 1000)
        f.appendText("{\"o\":\"a\",\"id\":\"id-9\",\"ty") // power cut mid-write
        assertEquals(3, EventQueue(FileEventStore(f)).size)
    }

    @Test fun `the log compacts so it does not grow without bound`() {
        val f = File(tmp.root, "events.log")
        val q = EventQueue(FileEventStore(f))
        for (round in 0 until 50) {
            val base = round * 100
            for (i in 1..100) q.add(ev(base + i), 1000)
            q.remove((1..100).map { "id-${base + it}" })
        }
        assertTrue("log is ${f.length()} bytes", f.length() < 20_000)
        assertEquals(0, EventQueue(FileEventStore(f)).size)
    }

    @Test fun `a body over the limit is split into smaller batches`() {
        val q = EventQueue(MemoryEventStore())
        val big = "x".repeat(3000)
        for (i in 1..30) q.add(QueuedEvent("id-$i", "t", 1, JSONObject().put("p", big)), 1000)
        val batch = q.nextBatch(100, 65536, 100) { it.toJson() }
        assertTrue(batch.size in 15..21)
        assertTrue(batch.sumOf { it.toJson().toString().length } < 65536)
    }

    // --- contract/rules/batching.json ----------------------------------------------------------------

    @Test fun `the contract's batching examples produce exactly those requests`() = runBlocking {
        val examples = org.json.JSONObject(resource("rules/batching.json")).getJSONArray("examples")
        for (i in 0 until examples.length()) {
            val e = examples.getJSONObject(i)
            val queued = e.getInt("queued")
            val wanted = (0 until e.getJSONArray("requests").length()).map { e.getJSONArray("requests").getInt(it) }
            val t = ScriptedTransport { req ->
                if (req.url.endsWith("/events")) {
                    val n = JSONObject(req.body!!).getJSONArray("events").length()
                    reply(200, """{"accepted":$n,"duplicates":0,"rejected":[],"dropped_properties":0}""")
                } else reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true}""")
            }
            val h = Harness(t)
            h.core.refreshConfig() // 404 from the script's default → defaults; then set the example's batch size
            // set batch size through the server's config, as production does
            t.handler = { req ->
                when {
                    req.url.endsWith("/config") -> reply(200, """{"config_version":1,"sdk":{},"features":{},"events":{"batch_size":${e.getInt("batch_size")},"max_batch_size":100,"flush_interval_seconds":30,"max_queue_size":1000},"retry":{},"identity":{},"push":{}}""")
                    req.url.endsWith("/events") -> reply(200, """{"accepted":${JSONObject(req.body!!).getJSONArray("events").length()},"duplicates":0,"rejected":[],"dropped_properties":0}""")
                    else -> reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true}""")
                }
            }
            h.core.refreshConfig()
            h.core.syncState()
            t.requests.clear()
            repeat(queued) { h.core.track("page_viewed", emptyMap()) }
            if (wanted.isEmpty()) {
                assertEquals("nothing is sent before a trigger: $e", 0, t.to("events").size)
            } else {
                h.core.flush()
                assertEquals("example $e", wanted, t.bodies("events").map { it.getJSONArray("events").length() })
            }
        }
    }

    @Test fun `batch size triggers a flush by itself and the interval timer is armed for fewer events`() = runBlocking {
        val t = ScriptedTransport { req ->
            if (req.url.endsWith("/events")) reply(200, """{"accepted":20,"duplicates":0,"rejected":[],"dropped_properties":0}""")
            else reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true}""")
        }
        val h = Harness(t, autoFlush = true)
        repeat(19) { h.core.track("x", emptyMap()) }
        assertEquals(0, t.to("events").size)
        assertEquals(30_000L, h.clock.timers.single()) // the flush interval from config defaults
        h.core.track("x", emptyMap()) // 20th: batch size reached
        kotlinx.coroutines.delay(300) // the background flush runs on Dispatchers.Unconfined threads
        assertEquals(1, t.to("events").size)
        assertEquals(20, t.bodies("events").single().getJSONArray("events").length())
    }

    @Test fun `occurred_at is the time of track, ISO with Z, and ids are uuids that never change`() = runBlocking {
        val t = ScriptedTransport { reply(200, """{"device_id":"d","status":"active","created":true,"linked":false,"reachable":true,"accepted":1,"duplicates":0,"rejected":[],"dropped_properties":0}""") }
        val h = Harness(t)
        h.core.track("a", emptyMap())
        h.clock.advance(120_000)
        h.core.flush()
        val e = t.bodies("events").single().getJSONArray("events").getJSONObject(0)
        assertTrue(e.getString("occurred_at").startsWith("2027-01-15T08:00:00") || e.getString("occurred_at").endsWith("Z"))
        assertTrue(Regex("^[0-9a-f-]{36}$").matches(e.getString("id")))
        // tracked at T, sent at T+120s: occurred_at is T, not the sending time
        assertEquals(com.loyaltte.sdk.internal.Iso.format(1_800_000_000_000L), e.getString("occurred_at"))
    }
}
