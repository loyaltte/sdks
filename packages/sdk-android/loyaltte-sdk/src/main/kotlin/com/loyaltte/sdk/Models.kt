package com.loyaltte.sdk

/** Where a push token comes from. FCM today; HMS tokens are stored by Loyaltte (it cannot send to Huawei yet). */
enum class PushProvider(internal val wire: String) {
    FCM("fcm"),
    HMS("hms"),
}

/** The notification permission as the server knows it (Android 13+ asks; older versions are always granted). */
enum class PushPermission(internal val wire: String) {
    GRANTED("granted"),
    DENIED("denied"),
    NOT_DETERMINED("not_determined"),
}

/** The result of [Loyaltte.identify]. */
data class IdentifyResult(
    /** `true`: the customer is signed in and the inbox / member card are available. `false`: not in the programme. */
    val signedIn: Boolean,
    val firstName: String?,
    /** ISO-8601 time the session ends (about 30 days), or null. */
    val sessionExpiresAt: String?,
)

data class InboxMessage(
    val id: String,
    val title: String,
    val body: String,
    val imageUrl: String?,
    val deepLink: String?,
    /** The business's own key/values, as sent. */
    val data: Map<String, Any?>,
    /** The campaign message this came from (what a receipt names), or null. */
    val messageId: String?,
    /** ISO-8601. Pass the last one's value as `before` to read the next page. */
    val createdAt: String,
    val read: Boolean,
)

data class Inbox(
    val messages: List<InboxMessage>,
    val unread: Int,
    /** `true` when older messages exist: call `inbox(before = messages.last().createdAt)`. */
    val more: Boolean,
)

data class MemberTier(val name: String?, val raw: Map<String, Any?>)

/** The member card: points, tier, the member code to type, and the QR payload to draw. */
data class Member(
    val firstName: String?,
    val pointsBalance: Int,
    /** What the points are worth, as the account formats it (e.g. "310.00"), or null. */
    val pointsValue: String?,
    val currency: String,
    val pointsExpiringSoon: Int?,
    val tier: MemberTier?,
    val rewards: List<Map<String, Any?>>,
    val vouchers: List<Map<String, Any?>>,
    /** The code the customer can read out at a till (e.g. "K7MPQ-3XR9T"). Null when the account has it off. */
    val memberCode: String?,
    /**
     * The text to draw as a QR code at the till. It rotates every few minutes: draw it fresh and call
     * [Loyaltte.member] again after [qrRefreshAfter].
     */
    val qrPayload: String?,
    val qrExpiresAt: String?,
    val qrRefreshAfter: String?,
    val sessionExpiresAt: String?,
)

data class PushConsent(val optedOut: Boolean, val reachable: Boolean)

data class ChannelConsent(val channel: String, val subscribed: Boolean, val status: String)

data class Consent(
    /** This install's push state; null when the install is not registered yet. */
    val push: PushConsent?,
    /** The signed-in customer's own yes/no per channel; empty when nobody is signed in. */
    val channels: List<ChannelConsent>,
)

/** What Loyaltte puts in every push's data (the `lyt_*` keys). Parse it with [Loyaltte.parsePush]. */
data class LoyaltteNotification(
    val messageId: String,
    val deepLink: String?,
    val imageUrl: String?,
    val buttons: List<Button>,
    val silent: Boolean,
    /** The business's own data values. */
    val data: Map<String, String>,
) {
    data class Button(val id: String, val label: String, val deepLink: String)

    /** Where a tap on [action] (a button id, or null for the notification itself) should go. */
    fun deepLinkFor(action: String?): String? =
        buttons.firstOrNull { it.id == action }?.deepLink?.takeIf { it.isNotEmpty() } ?: deepLink
}

/** What the server told the SDK at start-up (`GET /sdk/config`), or the defaults when it could not be reached. */
data class RemoteConfig(
    val batchSize: Int = 20,
    val flushIntervalSeconds: Int = 30,
    val maxBatchSize: Int = 100,
    val maxQueueSize: Int = 1000,
    val maxBodyBytes: Int = 65536,
    val maxEventAgeDays: Int = 7,
    val retryBaseMs: Long = 1000,
    val retryMaxMs: Long = 60000,
    val retryMultiplier: Double = 2.0,
    val retryMaxAttempts: Int = 8,
    val honourRetryAfter: Boolean = true,
    val retryStatuses: Set<Int> = setOf(408, 425, 429, 500, 502, 503, 504),
    val features: Map<String, Boolean> = emptyMap(),
    /** `null` when the server did not say. `false`: this SDK is older than the account's minimum. */
    val supported: Boolean? = null,
    val minSupportedVersion: String? = null,
)
