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

/**
 * The result of [Loyaltte.identify].
 *
 * @property signedIn `true`: the customer is signed in and the inbox and member card are available. `false`: not in the programme.
 * @property firstName the customer's first name, or `null`.
 * @property sessionExpiresAt ISO-8601 time the session ends (about 30 days), or `null`.
 */
data class IdentifyResult(
    /** `true`: the customer is signed in and the inbox / member card are available. `false`: not in the programme. */
    val signedIn: Boolean,
    val firstName: String?,
    /** ISO-8601 time the session ends (about 30 days), or null. */
    val sessionExpiresAt: String?,
)

/**
 * One message in the signed-in customer's inbox (see [Loyaltte.inbox]).
 *
 * @property id the message id; pass it to [Loyaltte.markRead] or [Loyaltte.delete].
 * @property title the headline.
 * @property body the message text.
 * @property imageUrl a picture, or `null`.
 * @property deepLink where tapping it should go, or `null`. Open it only if it is `https` or one of your own app's links.
 * @property data the business's own key/values, as sent.
 * @property messageId the campaign message this came from (what a push receipt names), or `null`.
 * @property createdAt ISO-8601 time; pass the last one as `before` to read the next page.
 * @property read whether the customer has read it.
 */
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

/**
 * One page of the inbox, newest first.
 *
 * @property messages the messages on this page.
 * @property unread how many messages in the whole inbox are unread.
 * @property more `true` when older messages exist: call `inbox(before = messages.last().createdAt)`.
 */
data class Inbox(
    val messages: List<InboxMessage>,
    val unread: Int,
    /** `true` when older messages exist: call `inbox(before = messages.last().createdAt)`. */
    val more: Boolean,
)

/**
 * The customer's loyalty tier.
 *
 * @property name the tier's name (for example "Gold"), or `null`.
 * @property raw everything the server sent about the tier.
 */
data class MemberTier(val name: String?, val raw: Map<String, Any?>)

/**
 * The member card: points, tier, the member code to type, and the QR payload to draw (see [Loyaltte.member]).
 *
 * @property firstName the customer's first name, or `null`.
 * @property pointsBalance points the customer has now.
 * @property pointsValue what the points are worth, as the account formats it (for example "310.00"), or `null`.
 * @property currency the account's currency code (for example "INR").
 * @property pointsExpiringSoon points that expire soon, or `null`.
 * @property tier the customer's tier, or `null`.
 * @property rewards rewards the customer can use, as sent.
 * @property vouchers vouchers the customer holds, as sent.
 * @property memberCode the code the customer can read out at a till (for example "K7MPQ-3XR9T"); `null` when the account has it off.
 * @property qrPayload the text to draw as a QR code at the till. It rotates every few minutes: draw it fresh and call
 *   [Loyaltte.member] again after `qrRefreshAfter`.
 * @property qrExpiresAt ISO-8601 time the QR stops working.
 * @property qrRefreshAfter ISO-8601 time to fetch a new QR.
 * @property sessionExpiresAt ISO-8601 time the customer's session ends, or `null`.
 */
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
     * [Loyaltte.member] again after `qrRefreshAfter`.
     */
    val qrPayload: String?,
    val qrExpiresAt: String?,
    val qrRefreshAfter: String?,
    val sessionExpiresAt: String?,
)

/**
 * This install's push state.
 *
 * @property optedOut `true` when this install is opted out of pushes.
 * @property reachable `true` when a push can reach this install now (token, permission and opt-in all fine).
 */
data class PushConsent(val optedOut: Boolean, val reachable: Boolean)

/**
 * The customer's own yes or no on one messaging channel.
 *
 * @property channel `"sms"`, `"whatsapp"` or `"email"`.
 * @property subscribed whether the customer said yes.
 * @property status the account's status text for the channel (for example `opted_in`).
 */
data class ChannelConsent(val channel: String, val subscribed: Boolean, val status: String)

/**
 * What [Loyaltte.consent] and [Loyaltte.setChannelConsent] return.
 *
 * @property push this install's push state; `null` when the install is not registered yet.
 * @property channels the signed-in customer's own yes or no per channel; empty when nobody is signed in.
 */
data class Consent(
    /** This install's push state; null when the install is not registered yet. */
    val push: PushConsent?,
    /** The signed-in customer's own yes/no per channel; empty when nobody is signed in. */
    val channels: List<ChannelConsent>,
)

/**
 * What Loyaltte puts in every push's data (the `lyt_*` keys). Parse it with [Loyaltte.parseNotification].
 *
 * @property messageId the campaign message id (what a receipt names).
 * @property deepLink where tapping the notification should go, or `null`.
 * @property imageUrl a picture, or `null`.
 * @property buttons up to three action buttons.
 * @property silent a data-only push: nothing is shown.
 * @property data the business's own data values.
 */
data class LoyaltteNotification(
    val messageId: String,
    val deepLink: String?,
    val imageUrl: String?,
    val buttons: List<Button>,
    val silent: Boolean,
    /** The business's own data values. */
    val data: Map<String, String>,
) {
    /**
     * An action button on a push.
     *
     * @property id `"b1"` to `"b3"`: pass it as `action` to [Loyaltte.handleNotificationOpen].
     * @property label the button's text.
     * @property deepLink where the button goes; empty when it has no link of its own.
     */
    data class Button(val id: String, val label: String, val deepLink: String)

    /** Where a tap on [action] (a button id, or null for the notification itself) should go. */
    fun deepLinkFor(action: String?): String? =
        buttons.firstOrNull { it.id == action }?.deepLink?.takeIf { it.isNotEmpty() } ?: deepLink
}

/**
 * What the server told the SDK at start-up (`GET /sdk/config`), or the defaults when it could not be reached. The server
 * can retune every SDK with these without a release.
 *
 * @property batchSize events sent per batch.
 * @property flushIntervalSeconds seconds between sends in the foreground.
 * @property maxBatchSize the most events one request may carry.
 * @property maxQueueSize the most events kept on the phone (the oldest are dropped first).
 * @property maxBodyBytes the largest request body.
 * @property maxEventAgeDays events older than this are dropped.
 * @property retryBaseMs first retry wait, in milliseconds.
 * @property retryMaxMs the longest retry wait.
 * @property retryMultiplier how much each wait grows.
 * @property retryMaxAttempts tries before giving up for now (the events stay queued).
 * @property honourRetryAfter wait for the server's `Retry-After` when it sends one.
 * @property retryStatuses HTTP statuses that are retried.
 * @property features the account's feature switches (for example `events`, `push`).
 * @property supported `null` when the server did not say; `false` when this SDK is older than the account's minimum.
 * @property minSupportedVersion the oldest SDK version the account supports, or `null`.
 */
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
