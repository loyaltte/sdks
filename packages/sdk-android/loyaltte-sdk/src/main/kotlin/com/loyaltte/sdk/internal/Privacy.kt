package com.loyaltte.sdk.internal

import org.json.JSONArray
import org.json.JSONObject

/**
 * Event properties never carry who someone is. The server drops keys containing these words
 * (web_events._PERSONAL_KEYS); the SDK drops them first, so they never leave the phone.
 */
internal object Privacy {
    val PERSONAL_WORDS = listOf("email", "phone", "mobile", "name", "address", "password", "token", "msisdn", "otp", "aadhaar", "secret", "session", "mail", "contact", "dob")
    const val MAX_PROPERTIES_BYTES = 4096
    private const val MAX_DEPTH = 6

    class Cleaned(val json: JSONObject, val droppedKeys: Int)

    fun isPersonalKey(key: String): Boolean {
        val k = key.lowercase()
        return PERSONAL_WORDS.any { k.contains(it) }
    }

    fun clean(properties: Map<String, Any?>): Cleaned {
        var dropped = 0
        fun value(v: Any?, depth: Int): Any? = when (v) {
            null -> JSONObject.NULL
            is String, is Boolean -> v
            is Int, is Long, is Short, is Byte -> v
            is Float -> if (v.isFinite()) v.toDouble() else JSONObject.NULL
            is Double -> if (v.isFinite()) v else JSONObject.NULL
            is Number -> v.toDouble().takeIf { it.isFinite() } ?: JSONObject.NULL
            is Map<*, *> -> if (depth >= MAX_DEPTH) JSONObject.NULL else JSONObject().also { o ->
                for ((k, x) in v) {
                    val key = k?.toString() ?: continue
                    if (isPersonalKey(key)) dropped++ else o.put(key, value(x, depth + 1))
                }
            }
            is Iterable<*> -> if (depth >= MAX_DEPTH) JSONObject.NULL else JSONArray().also { a -> v.forEach { a.put(value(it, depth + 1)) } }
            is Array<*> -> if (depth >= MAX_DEPTH) JSONObject.NULL else JSONArray().also { a -> v.forEach { a.put(value(it, depth + 1)) } }
            else -> JSONObject.NULL // unknown types are dropped, never printed
        }
        val out = JSONObject()
        for ((k, v) in properties) {
            if (isPersonalKey(k)) dropped++ else out.put(k, value(v, 1))
        }
        return Cleaned(out, dropped)
    }

    /** Names Loyaltte writes itself (receipts, sign-ins): the server refuses them, so the SDK does not send them. */
    fun isReservedEventName(name: String): Boolean {
        val n = name.lowercase()
        return n.startsWith("push_") || n == "app_signed_in" || n == "app_uninstalled" || n.startsWith("web.")
    }
}
