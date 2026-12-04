package com.loyaltte.sdk.internal

import org.json.JSONArray
import org.json.JSONObject

/**
 * State calls waiting to reach the server (contract/rules/offline-queue.json "state_calls"): the device
 * registration (only the latest matters), an unregister, a push consent change, and receipts (up to 200, oldest
 * dropped). It holds no secret: no session, no install secret (those are added when a call is made).
 */
internal class Outbox(private val kv: KeyValueStore) {
    class Receipt(val messageId: String, val kind: String, val action: String?)

    var deviceDirty = false
    var unregister = false
    var pushConsent: Boolean? = null
    val receipts = ArrayList<Receipt>()

    init {
        try {
            kv.get(KEY)?.let { raw ->
                val o = JSONObject(raw)
                deviceDirty = o.optBoolean("device")
                unregister = o.optBoolean("unregister")
                pushConsent = if (o.has("push_consent")) o.getBoolean("push_consent") else null
                val a = o.optJSONArray("receipts") ?: JSONArray()
                for (i in 0 until a.length()) {
                    val r = a.getJSONObject(i)
                    receipts.add(Receipt(r.getString("m"), r.getString("k"), if (r.isNull("a")) null else r.getString("a")))
                }
            }
        } catch (_: Exception) {
            // unreadable: start clean
        }
    }

    @Synchronized fun addReceipt(r: Receipt) {
        receipts.add(r)
        while (receipts.size > MAX_RECEIPTS) receipts.removeAt(0)
        save()
    }

    @Synchronized fun save() {
        val o = JSONObject().put("device", deviceDirty).put("unregister", unregister)
        pushConsent?.let { o.put("push_consent", it) }
        val a = JSONArray()
        receipts.forEach { a.put(JSONObject().put("m", it.messageId).put("k", it.kind).put("a", it.action ?: JSONObject.NULL)) }
        o.put("receipts", a)
        kv.put(KEY, o.toString())
    }

    @Synchronized fun <T> locked(block: Outbox.() -> T): T = block()

    companion object {
        const val KEY = "outbox"
        const val MAX_RECEIPTS = 200
    }
}
