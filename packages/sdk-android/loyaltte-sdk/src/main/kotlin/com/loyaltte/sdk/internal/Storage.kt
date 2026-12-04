package com.loyaltte.sdk.internal

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject

/** Small string values (install id, outbox, cached config). Thread-safe. */
internal interface KeyValueStore {
    fun get(key: String): String?
    fun put(key: String, value: String?)
}

internal class MemoryKeyValueStore : KeyValueStore {
    private val map = HashMap<String, String>()
    @Synchronized override fun get(key: String): String? = map[key]
    @Synchronized override fun put(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

/**
 * One JSON file, written atomically (temp file + rename). Lives in `noBackupFilesDir` on Android so an
 * Auto Backup restore never carries an install id (or a secret it can't decrypt) to another phone.
 */
internal class FileKeyValueStore(private val file: File) : KeyValueStore {
    private val map = LinkedHashMap<String, String>()
    private var loaded = false

    @Synchronized private fun load() {
        if (loaded) return
        loaded = true
        try {
            if (file.exists()) {
                val o = JSONObject(file.readText(Charsets.UTF_8))
                for (k in o.keys()) map[k] = o.getString(k)
            }
        } catch (_: Exception) {
            // A torn or unreadable file is treated as empty: the SDK makes a new install id and registers again.
            map.clear()
        }
    }

    @Synchronized override fun get(key: String): String? {
        load()
        return map[key]
    }

    @Synchronized override fun put(key: String, value: String?) {
        load()
        if (value == null) map.remove(key) else map[key] = value
        write(JSONObject(map as Map<*, *>).toString().toByteArray(Charsets.UTF_8), file)
    }

    companion object {
        fun write(bytes: ByteArray, target: File) {
            target.parentFile?.mkdirs()
            val tmp = File(target.parentFile, target.name + ".tmp")
            FileOutputStream(tmp).use {
                it.write(bytes)
                it.fd.sync()
            }
            if (!tmp.renameTo(target)) {
                target.delete()
                if (!tmp.renameTo(target)) throw IOException("could not replace ${target.name}")
            }
        }
    }
}

/** Where values that open a session or an install live. Values are encrypted; see [KeystoreSecretStore]. */
internal interface SecretStore {
    fun get(key: String): String?
    fun put(key: String, value: String?)
}

/** Memory only: used when the platform keystore is unusable (nothing secret ever goes to disk in plain text) and in tests. */
internal class MemorySecretStore : SecretStore {
    private val map = HashMap<String, String>()
    @Synchronized override fun get(key: String): String? = map[key]
    @Synchronized override fun put(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

internal data class QueuedEvent(
    val id: String,
    val type: String,
    val occurredAtMillis: Long,
    val properties: JSONObject,
) {
    fun toJson(): JSONObject = JSONObject().put("id", id).put("type", type).put("at", occurredAtMillis).put("p", properties)

    companion object {
        fun fromJson(o: JSONObject) = QueuedEvent(o.getString("id"), o.getString("type"), o.getLong("at"), o.optJSONObject("p") ?: JSONObject())
    }
}

/** The persisted queue: an append-only log, so tracking an event costs one small write. */
internal interface EventStore {
    fun load(): List<QueuedEvent>
    fun append(event: QueuedEvent)
    fun remove(ids: Collection<String>)
    fun clear()
}

internal class MemoryEventStore : EventStore {
    private val items = ArrayList<QueuedEvent>()
    @Synchronized override fun load() = items.toList()
    @Synchronized override fun append(event: QueuedEvent) { items.add(event) }
    @Synchronized override fun remove(ids: Collection<String>) { val s = ids.toSet(); items.removeAll { it.id in s } }
    @Synchronized override fun clear() { items.clear() }
}

/**
 * `events.log`: one JSON line per change, `{"o":"a",...event}` (added) or `{"o":"r","ids":[...]}` (removed).
 * Loading replays it and skips a torn last line (a crash mid-write). It is rewritten when it has grown mostly
 * dead lines, so it stays about as big as the queue.
 */
internal class FileEventStore(private val file: File) : EventStore {
    private var removedSinceCompact = 0
    private var live: LinkedHashMap<String, QueuedEvent>? = null

    @Synchronized override fun load(): List<QueuedEvent> {
        val map = LinkedHashMap<String, QueuedEvent>()
        var dead = 0
        if (file.exists()) {
            file.forEachLine(Charsets.UTF_8) { line ->
                if (line.isBlank()) return@forEachLine
                try {
                    val o = JSONObject(line)
                    if (o.getString("o") == "a") map[o.getString("id")] = QueuedEvent.fromJson(o)
                    else {
                        val ids = o.getJSONArray("ids")
                        for (i in 0 until ids.length()) { if (map.remove(ids.getString(i)) != null) dead++ }
                    }
                } catch (_: Exception) {
                    dead++
                }
            }
        }
        live = map
        removedSinceCompact = dead
        if (dead > 0) compact()
        return map.values.toList()
    }

    private fun ensure(): LinkedHashMap<String, QueuedEvent> = live ?: run { load(); live!! }

    @Synchronized override fun append(event: QueuedEvent) {
        ensure()[event.id] = event
        file.parentFile?.mkdirs()
        val line = event.toJson().put("o", "a").toString() + "\n"
        FileOutputStream(file, true).use { it.write(line.toByteArray(Charsets.UTF_8)) }
    }

    @Synchronized override fun remove(ids: Collection<String>) {
        if (ids.isEmpty()) return
        val map = ensure()
        ids.forEach { map.remove(it) }
        removedSinceCompact += ids.size
        if (map.isEmpty() || removedSinceCompact > 200) {
            compact()
        } else {
            val line = JSONObject().put("o", "r").put("ids", JSONArray(ids.toList())).toString() + "\n"
            FileOutputStream(file, true).use { it.write(line.toByteArray(Charsets.UTF_8)) }
        }
    }

    @Synchronized override fun clear() {
        ensure().clear()
        compact()
    }

    private fun compact() {
        val map = ensure()
        val out = StringBuilder()
        for (e in map.values) out.append(e.toJson().put("o", "a").toString()).append('\n')
        FileKeyValueStore.write(out.toString().toByteArray(Charsets.UTF_8), file)
        removedSinceCompact = 0
    }
}
