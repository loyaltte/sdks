package com.loyaltte.sdk.internal

import org.json.JSONObject

/**
 * The offline queue (contract/rules/offline-queue.json): FIFO, persisted, at most `max` events (the OLDEST are
 * dropped first), events older than the age limit are dropped when read for sending. Not thread-safe: the core
 * confines it to one dispatcher.
 */
internal class EventQueue(private val store: EventStore) {
    private val items = ArrayDeque<QueuedEvent>()
    private var loaded = false

    /** Events dropped because the queue was full (a debug counter, not an event). */
    var droppedOldest = 0
        private set

    val size: Int get() { ensureLoaded(); return items.size }

    fun ensureLoaded() {
        if (loaded) return
        loaded = true
        items.addAll(store.load())
    }

    /** @return how many old events were dropped to make room. */
    fun add(event: QueuedEvent, max: Int): Int {
        ensureLoaded()
        items.addLast(event)
        store.append(event)
        val gone = ArrayList<String>()
        while (items.size > max) gone.add(items.removeFirst().id)
        if (gone.isNotEmpty()) {
            store.remove(gone)
            droppedOldest += gone.size
        }
        return gone.size
    }

    fun purgeExpired(nowMillis: Long, maxAgeMillis: Long): Int {
        ensureLoaded()
        val gone = items.filter { nowMillis - it.occurredAtMillis > maxAgeMillis }.map { it.id }
        if (gone.isNotEmpty()) {
            val s = gone.toSet()
            items.removeAll { it.id in s }
            store.remove(gone)
        }
        return gone.size
    }

    /**
     * The next batch, oldest first: at most [maxEvents] events and a request body of at most [maxBodyBytes]
     * (always at least one event; a single event is limited to 4 KB of properties when it is tracked).
     */
    fun nextBatch(maxEvents: Int, maxBodyBytes: Int, envelopeBytes: Int, wire: (QueuedEvent) -> JSONObject): List<QueuedEvent> {
        ensureLoaded()
        val out = ArrayList<QueuedEvent>()
        var bytes = envelopeBytes
        for (e in items) {
            if (out.size >= maxEvents) break
            val size = wire(e).toString().toByteArray(Charsets.UTF_8).size + 1
            if (out.isNotEmpty() && bytes + size > maxBodyBytes) break
            out.add(e)
            bytes += size
        }
        return out
    }

    fun remove(ids: Collection<String>) {
        if (ids.isEmpty()) return
        val s = ids.toSet()
        items.removeAll { it.id in s }
        store.remove(ids)
    }

    fun clear() {
        ensureLoaded()
        items.clear()
        store.clear()
    }
}
