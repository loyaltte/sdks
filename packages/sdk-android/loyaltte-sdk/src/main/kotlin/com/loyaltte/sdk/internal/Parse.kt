package com.loyaltte.sdk.internal

import com.loyaltte.sdk.ChannelConsent
import com.loyaltte.sdk.Consent
import com.loyaltte.sdk.Inbox
import com.loyaltte.sdk.InboxMessage
import com.loyaltte.sdk.LoyaltteNotification
import com.loyaltte.sdk.Member
import com.loyaltte.sdk.MemberTier
import com.loyaltte.sdk.PushConsent
import com.loyaltte.sdk.RemoteConfig
import org.json.JSONArray
import org.json.JSONObject

/** JSON in and out of the public models. org.json: part of Android, no dependency. */
internal object Parse {
    fun any(v: Any?): Any? = when (v) {
        null, JSONObject.NULL -> null
        is JSONObject -> map(v)
        is JSONArray -> (0 until v.length()).map { any(v.get(it)) }
        else -> v
    }

    fun map(o: JSONObject?): Map<String, Any?> {
        if (o == null) return emptyMap()
        val out = LinkedHashMap<String, Any?>()
        for (k in o.keys()) out[k] = any(o.get(k))
        return out
    }

    private fun JSONObject.str(key: String): String? =
        if (isNull(key)) null else optString(key)

    private fun maps(a: JSONArray?): List<Map<String, Any?>> =
        if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { map(it) }

    fun inbox(o: JSONObject): Inbox {
        val arr = o.optJSONArray("messages") ?: JSONArray()
        val messages = (0 until arr.length()).map { i ->
            val m = arr.getJSONObject(i)
            InboxMessage(
                id = m.getString("id"),
                title = m.optString("title"),
                body = m.optString("body"),
                imageUrl = m.str("image_url"),
                deepLink = m.str("deep_link"),
                data = map(m.optJSONObject("data")),
                messageId = m.str("message_id"),
                createdAt = m.optString("created_at"),
                read = m.optBoolean("read"),
            )
        }
        return Inbox(messages, o.optInt("unread"), o.optBoolean("more"))
    }

    fun member(o: JSONObject): Member {
        val tier = o.optJSONObject("tier")
        val card = o.optJSONObject("member_card")
        val qr = card?.optJSONObject("qr")
        return Member(
            firstName = o.str("first_name"),
            pointsBalance = o.optInt("points_balance"),
            pointsValue = o.str("points_value"),
            currency = o.optString("currency"),
            pointsExpiringSoon = if (o.isNull("points_expiring_soon")) null else o.optInt("points_expiring_soon"),
            tier = tier?.let { MemberTier(it.str("name"), map(it)) },
            rewards = maps(o.optJSONArray("rewards")),
            vouchers = maps(o.optJSONArray("vouchers")),
            memberCode = card?.str("code"),
            qrPayload = qr?.str("token"),
            qrExpiresAt = qr?.str("expires_at"),
            qrRefreshAfter = qr?.str("refresh_after"),
            sessionExpiresAt = o.str("session_expires_at"),
        )
    }

    fun consent(o: JSONObject): Consent {
        val push = o.optJSONObject("push")?.let { PushConsent(it.optBoolean("opted_out"), it.optBoolean("reachable")) }
        val arr = o.optJSONArray("channels") ?: JSONArray()
        val channels = (0 until arr.length()).map {
            val c = arr.getJSONObject(it)
            ChannelConsent(c.optString("channel"), c.optBoolean("subscribed"), c.optString("status"))
        }
        return Consent(push, channels)
    }

    fun config(o: JSONObject): RemoteConfig {
        val d = RemoteConfig()
        val e = o.optJSONObject("events")
        val r = o.optJSONObject("retry")
        val f = o.optJSONObject("features")
        val s = o.optJSONObject("sdk")
        val statuses = r?.optJSONArray("retry_statuses")?.let { a -> (0 until a.length()).map { a.getInt(it) }.toSet() }
        val features = HashMap<String, Boolean>()
        f?.keys()?.forEach { features[it] = f.optBoolean(it) }
        return RemoteConfig(
            batchSize = (e?.optInt("batch_size", d.batchSize) ?: d.batchSize).coerceAtLeast(1),
            flushIntervalSeconds = (e?.optInt("flush_interval_seconds", d.flushIntervalSeconds) ?: d.flushIntervalSeconds).coerceAtLeast(1),
            maxBatchSize = (e?.optInt("max_batch_size", d.maxBatchSize) ?: d.maxBatchSize).coerceIn(1, 100),
            maxQueueSize = (e?.optInt("max_queue_size", d.maxQueueSize) ?: d.maxQueueSize).coerceAtLeast(1),
            maxBodyBytes = (e?.optInt("max_body_bytes", d.maxBodyBytes) ?: d.maxBodyBytes).coerceAtLeast(1024),
            maxEventAgeDays = (e?.optInt("max_event_age_days", d.maxEventAgeDays) ?: d.maxEventAgeDays).coerceAtLeast(1),
            retryBaseMs = r?.optLong("base_ms", d.retryBaseMs) ?: d.retryBaseMs,
            retryMaxMs = r?.optLong("max_ms", d.retryMaxMs) ?: d.retryMaxMs,
            retryMultiplier = r?.optDouble("multiplier", d.retryMultiplier) ?: d.retryMultiplier,
            retryMaxAttempts = (r?.optInt("max_attempts", d.retryMaxAttempts) ?: d.retryMaxAttempts).coerceIn(1, 20),
            honourRetryAfter = r?.optBoolean("honour_retry_after", d.honourRetryAfter) ?: d.honourRetryAfter,
            retryStatuses = statuses ?: d.retryStatuses,
            features = features,
            supported = if (s == null || s.isNull("supported")) null else s.optBoolean("supported"),
            minSupportedVersion = s?.str("min_supported_version"),
        )
    }

    /** A push's data: the `lyt_*` keys (FCM `data`). Null when it isn't a Loyaltte push. */
    fun notification(raw: Map<String, String?>?): LoyaltteNotification? {
        val mid = raw?.get("lyt_mid")?.takeIf { it.isNotBlank() } ?: return null
        val buttons = ArrayList<LoyaltteNotification.Button>()
        raw["lyt_buttons"]?.let {
            try {
                val a = JSONArray(it)
                for (i in 0 until a.length()) {
                    val b = a.getJSONObject(i)
                    buttons.add(LoyaltteNotification.Button(b.optString("id"), b.optString("label"), b.optString("deepLink")))
                }
            } catch (_: Exception) {
                buttons.clear()
            }
        }
        val data = LinkedHashMap<String, String>()
        for ((k, v) in raw) if (v != null && !k.startsWith("lyt_") && k != "aps") data[k] = v
        return LoyaltteNotification(
            messageId = mid,
            deepLink = raw["lyt_link"]?.takeIf { it.isNotEmpty() },
            imageUrl = raw["lyt_image"]?.takeIf { it.isNotEmpty() },
            buttons = buttons,
            silent = raw["lyt_silent"] == "1",
            data = data,
        )
    }
}
