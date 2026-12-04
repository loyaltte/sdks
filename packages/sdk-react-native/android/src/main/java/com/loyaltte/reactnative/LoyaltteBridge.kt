package com.loyaltte.reactnative

import com.loyaltte.sdk.ErrorCode
import com.loyaltte.sdk.LoyaltteConfig
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.LoyaltteListener
import com.loyaltte.sdk.PausedReason
import com.loyaltte.sdk.PushProvider
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A failure the JS side gets as a rejected promise: [code] is the native error code (`SESSION_ENDED`, `NO_CONNECTION`...),
 * [status] and [serverCode] are set when the server answered.
 */
internal class BridgeError(
    val code: String,
    message: String,
    val status: Int? = null,
    val serverCode: String? = null,
    cause: Throwable? = null,
) : Exception(message, cause)

/** Decides whether a deep link from a push is safe to hand to the app: `https`, or a link only this app handles. */
internal fun interface LinkPolicy {
    fun isSafe(link: String): Boolean
}

/**
 * All the bridge's logic, on plain Kotlin types, so it runs in a JVM unit test: React Native's `ReadableMap` and
 * `Promise` stay in [LoyaltteModule]. It maps arguments onto the Android SDK, results back to maps in the shape the
 * iOS bridge also returns, and the SDK's exceptions to [BridgeError]s with the native codes.
 */
internal class LoyaltteBridge(
    private val backend: Backend,
    private val links: LinkPolicy,
    private val emit: (Map<String, Any?>) -> Unit,
) {
    // ---- start-up ---------------------------------------------------------------------------------

    fun init(appKey: String, endpoint: String, debug: Boolean) {
        val config = try {
            LoyaltteConfig(publishableKey = appKey, baseUrl = endpoint, debug = debug, listener = listener)
        } catch (e: IllegalArgumentException) {
            throw BridgeError("INVALID_CONFIGURATION", e.message ?: "Loyaltte: invalid configuration", cause = e)
        }
        try {
            backend.init(config)
        } catch (e: IllegalArgumentException) {
            throw BridgeError("INVALID_CONFIGURATION", e.message ?: "Loyaltte: invalid configuration", cause = e)
        }
        // init is idempotent in the core (a JS reload calls it again): always point the listener at this bridge
        backend.setListener(listener)
    }

    private val listener = object : LoyaltteListener {
        override fun onError(error: LoyaltteException) {
            emit(
                mapOf(
                    "type" to "error", "code" to error.code.name, "message" to (error.message ?: ""),
                    "status" to error.status, "serverCode" to error.serverCode,
                ),
            )
        }

        override fun onPaused(reason: PausedReason, paused: Boolean) {
            emit(mapOf("type" to "paused", "reason" to reason.name, "paused" to paused))
        }

        override fun onSessionEnded() {
            emit(mapOf("type" to "sessionEnded"))
        }

        override fun onUnsupportedVersion(minSupportedVersion: String?) {
            emit(mapOf("type" to "unsupportedVersion", "minSupportedVersion" to minSupportedVersion))
        }
    }

    /** Runs an SDK call and turns its exceptions into [BridgeError]s. */
    private inline fun <T> guard(block: () -> T): T = try {
        block()
    } catch (e: BridgeError) {
        throw e
    } catch (e: LoyaltteException) {
        throw BridgeError(e.code.name, e.message ?: e.code.name, e.status, e.serverCode, e)
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: IllegalArgumentException) {
        throw BridgeError("INVALID_ARGUMENT", e.message ?: "Loyaltte: invalid argument", cause = e)
    }

    // ---- identity ---------------------------------------------------------------------------------

    fun installId(): String = guard { backend.installId }

    suspend fun identify(customerId: String, signature: String, timestamp: Double): Map<String, Any?> = guard {
        val r = backend.identify(customerId, signature, timestamp.toLong())
        mapOf("status" to if (r.signedIn) "signed_in" else "not_member", "firstName" to r.firstName)
    }

    suspend fun signOut() = guard { backend.signOut() }

    // ---- events -----------------------------------------------------------------------------------

    /** Never throws: a failed track must not crash the app. */
    fun track(name: String, properties: Map<String, Any?>) {
        try {
            backend.track(name, properties)
        } catch (_: Exception) {
        }
    }

    suspend fun flush() = guard { backend.flush() }

    // ---- push -------------------------------------------------------------------------------------

    /**
     * Hands the token to the core (which keeps and sends the registration itself), then asks, briefly, whether the install
     * is reachable. `reachable` is `null` when that could not be asked (offline): the registration is kept and sent later.
     */
    suspend fun registerPush(token: String?, provider: String?, @Suppress("UNUSED_PARAMETER") permission: String?): Map<String, Any?> =
        guard {
            val p = when (provider?.lowercase()) {
                null, "", "fcm" -> PushProvider.FCM
                "hms" -> PushProvider.HMS
                "apns" -> throw BridgeError("UNSUPPORTED", "Loyaltte: APNs tokens are for iOS; use provider 'fcm' (or 'hms') on Android.")
                else -> throw BridgeError("INVALID_ARGUMENT", "Loyaltte: unknown push provider '$provider'.")
            }
            // on Android the core reads the notification permission from the system itself
            // no token means "forget it": tell the server, or it keeps sending to the old one
            if (token.isNullOrBlank()) backend.unregisterPush() else backend.setPushToken(token, p)
            val reachable = withTimeoutOrNull(REACHABLE_TIMEOUT_MS) {
                try {
                    backend.flush()
                    backend.consent().push?.reachable
                } catch (_: LoyaltteException) {
                    null
                }
            }
            mapOf("installId" to backend.installId, "reachable" to reachable, "linked" to backend.isSignedIn)
        }

    fun refreshPushPermission() = guard { backend.refreshPushPermission() }

    /** Receipts and taps. Returns the (checked) link for `opened`, else `null`. */
    fun handleNotification(kind: String, data: Map<String, Any?>, action: String?): String? = guard {
        val d = stringMap(data)
        when (kind) {
            "delivered" -> { backend.handlePush(d); null }
            "dismissed" -> { backend.handleNotificationDismissed(d); null }
            "opened" -> backend.handleNotificationOpen(d, action?.takeIf { it.isNotBlank() })?.takeIf { links.isSafe(it) }
            else -> throw BridgeError("INVALID_ARGUMENT", "Loyaltte: unknown notification kind '$kind'.")
        }
    }

    // ---- inbox and member card --------------------------------------------------------------------

    suspend fun inbox(before: String?): Map<String, Any?> = guard {
        val i = backend.inbox(before)
        mapOf(
            "messages" to i.messages.map {
                mapOf(
                    "id" to it.id, "title" to it.title, "body" to it.body,
                    "imageUrl" to it.imageUrl?.takeIf { u -> u.startsWith("https://", ignoreCase = true) },
                    "deepLink" to it.deepLink?.takeIf { l -> links.isSafe(l) }, "data" to it.data, "messageId" to it.messageId,
                    "createdAt" to it.createdAt, "read" to it.read,
                )
            },
            "unread" to i.unread,
            "more" to i.more,
        )
    }

    suspend fun markRead(ids: List<String>?): Int = guard { backend.markRead(ids) }
    suspend fun deleteMessages(ids: List<String>?): Int = guard { backend.delete(ids) }

    suspend fun member(): Map<String, Any?> = guard {
        val m = backend.member()
        mapOf(
            "firstName" to m.firstName, "pointsBalance" to m.pointsBalance, "pointsValue" to m.pointsValue,
            "currency" to m.currency, "pointsExpiringSoon" to m.pointsExpiringSoon,
            "tier" to m.tier?.let { mapOf("name" to it.name) + it.raw },
            "tierName" to m.tier?.name,
            "rewards" to m.rewards, "vouchers" to m.vouchers, "memberCode" to m.memberCode,
            "qrPayload" to m.qrPayload, "qrExpiresAt" to m.qrExpiresAt, "qrRefreshAfter" to m.qrRefreshAfter,
            "sessionExpiresAt" to m.sessionExpiresAt,
        )
    }

    // ---- consent and opt-out ----------------------------------------------------------------------

    private fun consentMap(c: com.loyaltte.sdk.Consent): Map<String, Any?> = mapOf(
        "push" to c.push?.let { mapOf("optedOut" to it.optedOut, "reachable" to it.reachable) },
        "channels" to c.channels.map { mapOf("channel" to it.channel, "subscribed" to it.subscribed, "status" to it.status) },
    )

    suspend fun consent(): Map<String, Any?> = guard { consentMap(backend.consent()) }

    suspend fun setChannelConsent(channels: Map<String, Any?>): Map<String, Any?> = guard {
        val wanted = channels.mapValues {
            it.value as? Boolean ?: throw BridgeError("INVALID_ARGUMENT", "Loyaltte: channel '${it.key}' must be true or false.")
        }
        consentMap(backend.setChannelConsent(wanted))
    }

    suspend fun setPushEnabled(enabled: Boolean) = guard { backend.setPushEnabled(enabled) }
    suspend fun optOut() = guard { backend.optOut() }
    suspend fun optIn() = guard { backend.optIn() }

    // ---- status -----------------------------------------------------------------------------------

    fun status(): Map<String, Any?> = guard {
        val c = backend.config
        mapOf(
            "sdkVersion" to "android/${backend.sdkVersion}", "installId" to backend.installId,
            "signedIn" to backend.isSignedIn, "optedOut" to backend.isOptedOut,
            "supported" to c.supported, "minSupportedVersion" to c.minSupportedVersion, "features" to c.features,
        )
    }

    suspend fun refreshConfig(): Map<String, Any?> = guard {
        backend.refreshConfig()
        status()
    }

    companion object {
        /** How long registerPush waits to learn whether the install is reachable. */
        const val REACHABLE_TIMEOUT_MS = 4_000L

        /** A push's data as the SDK wants it: text to text. Nested values (iOS's `aps`) and nulls are not Loyaltte's keys and are dropped. */
        fun stringMap(data: Map<String, Any?>): Map<String, String> {
            val out = LinkedHashMap<String, String>()
            for ((k, v) in data) when (v) {
                is String -> out[k] = v
                is Number, is Boolean -> out[k] = v.toString()
            }
            return out
        }
    }
}
