package com.loyaltte.sdk

import android.app.Application
import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Handler
import android.os.Looper
import com.loyaltte.sdk.internal.AndroidDeviceInfo
import com.loyaltte.sdk.internal.AndroidTriggers
import com.loyaltte.sdk.internal.CoreOptions
import com.loyaltte.sdk.internal.FileEventStore
import com.loyaltte.sdk.internal.FileKeyValueStore
import com.loyaltte.sdk.internal.HttpUrlConnectionTransport
import com.loyaltte.sdk.internal.KeystoreSecretStore
import com.loyaltte.sdk.internal.Log
import com.loyaltte.sdk.internal.LoyaltteCore
import com.loyaltte.sdk.internal.RealClock
import com.loyaltte.sdk.internal.UrlRules
import java.io.File
import java.util.concurrent.Executors
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher

/**
 * Loyaltte for Android (D-321). One object, the same concepts as the iOS, React Native and Flutter SDKs.
 *
 * ```
 * Loyaltte.init(this, LoyaltteConfig(publishableKey = "lak_...", baseUrl = "https://api.loyaltte.com"))
 * Loyaltte.setPushToken(token, PushProvider.FCM)              // from FirebaseMessagingService.onNewToken
 * Loyaltte.identify(customerId, signature, timestamp)         // all three made by YOUR server
 * Loyaltte.track("product_viewed", mapOf("sku" to "K-1"))
 * val card = Loyaltte.member()
 * ```
 *
 * Everything that talks to the network is a `suspend` function (call it from a coroutine); [track] and the push
 * helpers return at once and never block the UI thread.
 */
object Loyaltte {
    /** The version this SDK reports as `X-Loyaltte-SDK: android/<version>`. */
    const val SDK_VERSION: String = BuildConfig.SDK_VERSION

    @Volatile private var core: LoyaltteCore? = null
    @Volatile private var listener: LoyaltteListener? = null
    @Volatile private var debug = false

    private fun core(): LoyaltteCore = core ?: throw LoyaltteException(
        ErrorCode.NOT_INITIALIZED, "Call Loyaltte.init(context, LoyaltteConfig(...)) first (Application.onCreate).",
    )

    // --- set-up ---------------------------------------------------------------------------------

    /**
     * Call once, in `Application.onCreate`. Cheap: it reads nothing on the calling thread, and starts the work
     * (config, registration, sending what was queued) in the background.
     * @throws IllegalArgumentException for a secret key, or a baseUrl that isn't https.
     */
    @JvmStatic
    @Synchronized
    fun init(context: Context, config: LoyaltteConfig) {
        val app = context.applicationContext as Application
        val debuggable = (app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        UrlRules.validateKey(config.publishableKey)
        val baseUrl = UrlRules.validateBaseUrl(config.baseUrl, debuggable)
        config.listener?.let { listener = it }
        debug = config.debug
        if (core != null) return // already set up: init is idempotent

        val dir = File(app.noBackupFilesDir, "loyaltte") // never in Auto Backup: an install id must not travel to another phone
        val log = if (config.debug) Log(true) { level, msg ->
            config.logger?.log(level, msg) ?: android.util.Log.println(level, "Loyaltte", msg)
        } else Log.OFF
        val kv = FileKeyValueStore(File(dir, "state.json"))
        val main = Handler(Looper.getMainLooper())
        val created = LoyaltteCore(
            opts = CoreOptions(config.publishableKey, baseUrl, BuildConfig.SDK_VERSION),
            transport = HttpUrlConnectionTransport(),
            clock = RealClock,
            random = Random.Default,
            kv = kv,
            secrets = KeystoreSecretStore(FileKeyValueStore(File(dir, "secrets.json")), log),
            eventStore = FileEventStore(File(dir, "events.log")),
            device = AndroidDeviceInfo(app),
            scope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
            queueDispatcher = Executors.newSingleThreadExecutor { r -> Thread(r, "loyaltte-queue").apply { isDaemon = true } }
                .asCoroutineDispatcher(),
            log = log,
            post = { main.post(it) },
        )
        created.listener = listener
        core = created
        AndroidTriggers(app, created)
        created.startInBackground()
    }

    /** Where errors and paused states go (main thread). */
    @JvmStatic
    fun setListener(listener: LoyaltteListener?) {
        this.listener = listener
        core?.listener = listener
    }

    /** This install's id (made once per install; a reinstall makes a new one). Hand it to your server when it asks for a signature. */
    @JvmStatic
    val installId: String get() = core().installId

    // --- who the customer is ------------------------------------------------------------------------

    /**
     * Signs a customer in. [signature] and [timestamp] come from YOUR server, which signs
     * `customerId:timestamp:installId` with the identify secret (HMAC-SHA256, hex); the app never sees the secret.
     * Online only. Returns `signedIn = false` for someone who isn't in the programme.
     * @throws LoyaltteException [ErrorCode.FORBIDDEN] for a wrong/stale/borrowed signature,
     *   [ErrorCode.NO_CONNECTION], [ErrorCode.CONFLICT], [ErrorCode.VALIDATION].
     */
    @JvmStatic
    suspend fun identify(customerId: String, signature: String, timestamp: Long): IdentifyResult =
        core().identify(customerId, signature, timestamp)

    /** Signs out: the local session is cleared at once, even offline; the server is told as soon as it can be. */
    @JvmStatic
    suspend fun signOut() = core().signOut()

    /** True while a customer is signed in on this install. */
    @JvmStatic
    val isSignedIn: Boolean get() = core?.hasSession() == true

    // --- events -------------------------------------------------------------------------------------

    /**
     * Records an event. Returns at once; it is queued on the phone and sent in batches (and kept across restarts
     * and offline spells). Properties named like personal data (email, phone, mobile, name, address, password,
     * token) are dropped on the phone, and nothing in an event ever says who the customer is.
     */
    @JvmStatic
    @JvmOverloads
    fun track(name: String, properties: Map<String, Any?> = emptyMap()) {
        if (core == null) return
        core().track(name, properties)
    }

    /** Sends what is queued now (events, receipts, registration) and returns when it is done or gave up. */
    @JvmStatic
    suspend fun flush() = core().flush()

    // --- push ---------------------------------------------------------------------------------------

    /**
     * Tell Loyaltte this install's push token (call it from `onNewToken` and at start-up with the current token).
     * [PushProvider.HMS] goes through exactly the same call. Passing null forgets the token.
     */
    @JvmStatic
    @JvmOverloads
    fun setPushToken(token: String?, provider: PushProvider = PushProvider.FCM) = core().setPushToken(token, provider)

    /** Call after the user answers the notification-permission dialog (Android 13+) so Loyaltte knows. */
    @JvmStatic
    fun refreshPushPermission() = core().let { it.updateRegistration(); it.onForeground() }

    /** Removes this install from push (the server stops sending to it). */
    @JvmStatic
    fun unregisterPush() = core().unregisterPush()

    /** Is this data message one of Loyaltte's? */
    @JvmStatic
    fun isLoyaltteMessage(data: Map<String, String>?): Boolean = data?.get("lyt_mid")?.isNotBlank() == true

    /** Reads Loyaltte's fields (`lyt_*`) out of a push's data, or null when it isn't Loyaltte's. */
    @JvmStatic
    fun parseNotification(data: Map<String, String>?): LoyaltteNotification? = core().parsePush(data)

    /**
     * The one call for an incoming push: parses it, records a `delivered` receipt and returns it (null when it
     * isn't a Loyaltte push). Call it from `onMessageReceived`. It never blocks.
     */
    @JvmStatic
    fun handlePush(data: Map<String, String>?): LoyaltteNotification? =
        core().parsePush(data)?.also { core().receipt("delivered", it, null) }

    /** Same as [handlePush] (the name the React Native SDK uses). */
    @JvmStatic
    fun handleNotificationReceived(data: Map<String, String>?): LoyaltteNotification? = handlePush(data)

    /** The notification (or one of its buttons, `action` = "b1".."b3") was tapped: records `opened`, returns where to go. */
    @JvmStatic
    @JvmOverloads
    fun handleNotificationOpen(data: Map<String, String>?, action: String? = null): String? {
        val n = core().parsePush(data) ?: return null
        core().receipt("opened", n, action)
        return n.deepLinkFor(action)
    }

    /** The notification was swiped away (a `deleteIntent`): records `dismissed`. */
    @JvmStatic
    fun handleNotificationDismissed(data: Map<String, String>?): LoyaltteNotification? =
        core().parsePush(data)?.also { core().receipt("dismissed", it, null) }

    // --- the customer's inbox and card --------------------------------------------------------------

    /** The signed-in customer's inbox, newest first. Pass the last message's `createdAt` as [before] for the next page. */
    @JvmStatic
    @JvmOverloads
    suspend fun inbox(before: String? = null): Inbox = core().inbox(before)

    /** @return how many messages changed. */
    @JvmStatic
    suspend fun markRead(ids: List<String>): Int = core().markRead(ids)

    @JvmStatic
    suspend fun markAllRead(): Int = core().markRead(null)

    @JvmStatic
    suspend fun delete(ids: List<String>): Int = core().deleteMessages(ids)

    @JvmStatic
    suspend fun deleteAll(): Int = core().deleteMessages(null)

    /** Points, tier, member code and the QR payload for the till. The QR rotates: refresh after `qrRefreshAfter`. */
    @JvmStatic
    suspend fun member(): Member = core().member()

    // --- consent and opt-out ------------------------------------------------------------------------

    /** This install's push state and (when signed in) the customer's own yes/no per channel. */
    @JvmStatic
    suspend fun consent(): Consent = core().consent()

    /** The customer's own yes/no per channel (`"sms"`, `"whatsapp"`, `"email"`). Needs a signed-in customer. */
    @JvmStatic
    suspend fun setChannelConsent(channels: Map<String, Boolean>): Consent = core().setChannelConsent(channels)

    /** Pushes to this install on or off. Works offline: it is kept and sent when it can be. */
    @JvmStatic
    suspend fun setPushEnabled(enabled: Boolean) = core().setPushEnabled(enabled)

    /**
     * The customer opts out of Loyaltte in your app: pushes to this install stop, and the SDK stops collecting
     * events and empties its queue. Survives restarts. [optIn] reverses it.
     */
    @JvmStatic
    suspend fun optOut() = core().optOut()

    @JvmStatic
    suspend fun optIn() = core().optIn()

    @JvmStatic
    val isOptedOut: Boolean get() = core?.isOptedOut() == true

    // --- config -------------------------------------------------------------------------------------

    /** Asks the server for batch size, flush interval, retry numbers, feature flags and whether this version is supported. */
    @JvmStatic
    suspend fun refreshConfig(): RemoteConfig = core().refreshConfig()

    /** What the SDK is using now (the last answer, or the defaults). */
    @JvmStatic
    val config: RemoteConfig get() = core().config
}
