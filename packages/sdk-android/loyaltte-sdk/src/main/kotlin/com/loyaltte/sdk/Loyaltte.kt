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
     * Starts the SDK. Call it once, in `Application.onCreate`. It is cheap: it reads nothing on the calling thread and starts
     * the work (reading the server's config, registering this install, sending what was queued last time) in the background.
     * Calling it again does nothing.
     *
     * @param context any context; the application context is used.
     * @param config the publishable key, the API address and the logging options, see [LoyaltteConfig].
     * @throws IllegalArgumentException when the key is a secret key (`lyt_…`) or not a `lak_…` key, or when `baseUrl` is not
     *   `https` (plain `http` is accepted only for `10.0.2.2`, `localhost` and `127.0.0.1` in a debuggable build).
     *
     * ```kotlin
     * class App : Application() {
     *     override fun onCreate() {
     *         super.onCreate()
     *         Loyaltte.init(this, LoyaltteConfig(publishableKey = "lak_…"))
     *     }
     * }
     * ```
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

    /**
     * Where errors and paused states go. Callbacks arrive on the main thread. The listener is held strongly: pass `null` to
     * remove it. You can also pass one in [LoyaltteConfig.listener].
     *
     * @param listener the listener, or `null`.
     */
    @JvmStatic
    fun setListener(listener: LoyaltteListener?) {
        this.listener = listener
        core?.listener = listener
    }

    /**
     * This install's id: made once per install (a reinstall makes a new one). Hand it to your server when it asks for a
     * signature, because the signature covers it.
     *
     * @throws LoyaltteException with [ErrorCode.NOT_INITIALIZED] before [init].
     */
    @JvmStatic
    val installId: String get() = core().installId

    // --- who the customer is ------------------------------------------------------------------------

    /**
     * Signs a customer in.
     *
     * The app never says who the customer is: [signature] and [timestamp] come from **your server**, which signs
     * `customerId:timestamp:installId` with the identify secret (hex HMAC-SHA256). The signature is valid for 15 minutes and
     * works on this install only. Earlier anonymous events from this install become the customer's; the inbox, member card
     * and channel consent need a signed-in customer. Sign-in is online-only: offline it fails at once and is never queued.
     *
     * @param customerId your own customer id (or the customer's mobile number), exactly as your server signed it.
     * @param signature the 64-character hex signature your server made.
     * @param timestamp the Unix seconds your server signed at.
     * @return [IdentifyResult]; `signedIn` is `false` for someone who is not in the programme.
     * @throws LoyaltteException [ErrorCode.FORBIDDEN] for a wrong, stale or borrowed signature, [ErrorCode.NO_CONNECTION],
     *   [ErrorCode.CONFLICT] when sign-in is not set up for the account or is busy, [ErrorCode.VALIDATION],
     *   [ErrorCode.INVALID_KEY], [ErrorCode.NOT_INITIALIZED].
     *
     * ```kotlin
     * val signed = myBackend.signInWithLoyaltte(installId = Loyaltte.installId) // your own call to your server
     * val result = Loyaltte.identify(signed.customerId, signed.signature, signed.timestamp)
     * ```
     */
    @JvmStatic
    suspend fun identify(customerId: String, signature: String, timestamp: Long): IdentifyResult =
        core().identify(customerId, signature, timestamp)

    /**
     * Signs out. The local session and the link between this install and the customer are cleared at once, even offline; the
     * server is told as soon as it can be. Call it when your customer logs out, so the next person on a shared phone is not
     * attributed to the last one.
     *
     * @throws LoyaltteException [ErrorCode.NOT_INITIALIZED] before [init].
     */
    @JvmStatic
    suspend fun signOut() = core().signOut()

    /**
     * True while a customer is signed in on this install. `false` before [init].
     */
    @JvmStatic
    val isSignedIn: Boolean get() = core?.hasSession() == true

    // --- events -------------------------------------------------------------------------------------

    /**
     * Records an event. Returns at once and never blocks the UI thread: the event is queued on the phone, kept across restarts
     * and offline spells, sent in batches and counted once (each event has an id made here, repeated unchanged on a retry).
     * Does nothing before [init] and while the customer has opted out ([optOut]).
     *
     * Properties named like personal data (`email`, `phone`, `mobile`, `name`, `address`, `password`, `token`, in any case, at
     * any depth) are dropped on the phone. Names Loyaltte writes itself (`push_*`, `app_signed_in`, `app_uninstalled`,
     * `web.*`) and events over 4 KB are dropped, and [LoyaltteListener.onError] hears `EVENT_REJECTED`.
     *
     * @param name the event name. Use the same spelling everywhere: an account can start only a limited number of brand-new
     *   names a day.
     * @param properties simple values (strings, numbers, booleans, nested maps and lists of them).
     *
     * ```kotlin
     * Loyaltte.track("product_viewed", mapOf("sku" to "K-1", "price" to 499))
     * ```
     */
    @JvmStatic
    @JvmOverloads
    fun track(name: String, properties: Map<String, Any?> = emptyMap()) {
        if (core == null) return
        core().track(name, properties)
    }

    /**
     * Sends what is queued now (events, receipts, registration) and returns when it is done or gave up (offline, backing off).
     * Whatever could not be sent stays queued. You rarely need it: the SDK also flushes in batches, when the app goes to the
     * background and when the connection returns.
     *
     * @throws LoyaltteException [ErrorCode.NOT_INITIALIZED] before [init].
     */
    @JvmStatic
    suspend fun flush() = core().flush()

    // --- push ---------------------------------------------------------------------------------------

    /**
     * Tells Loyaltte this install's push token. Call it from `onNewToken` and at start-up with the current token.
     * [PushProvider.HMS] goes through the same call. An unchanged token sends nothing.
     *
     * @param token the token, or `null` to forget it.
     * @param provider where the token comes from; defaults to [PushProvider.FCM].
     * @throws LoyaltteException [ErrorCode.NOT_INITIALIZED] before [init].
     */
    @JvmStatic
    @JvmOverloads
    fun setPushToken(token: String?, provider: PushProvider = PushProvider.FCM) = core().setPushToken(token, provider)

    /**
     * Call it after the user answers the notification-permission dialog (Android 13 and later), so Loyaltte knows whether this
     * phone can be reached. The SDK also re-checks whenever the app comes to the foreground.
     */
    @JvmStatic
    fun refreshPushPermission() = core().let { it.updateRegistration(); it.onForeground() }

    /**
     * Removes this install from push: the server stops sending to it. (To stop pushes but keep the install, use
     * [setPushEnabled].)
     */
    @JvmStatic
    fun unregisterPush() = core().unregisterPush()

    /**
     * Is this data message one of Loyaltte's? (It carries Loyaltte's `lyt_mid` key.)
     *
     * @param data a push's data map.
     * @return `true` for a Loyaltte push.
     */
    @JvmStatic
    fun isLoyaltteMessage(data: Map<String, String>?): Boolean = data?.get("lyt_mid")?.isNotBlank() == true

    /**
     * Reads Loyaltte's fields (`lyt_*`) out of a push's data without recording anything.
     *
     * @param data a push's data map.
     * @return the parsed notification, or `null` when it isn't Loyaltte's.
     */
    @JvmStatic
    fun parseNotification(data: Map<String, String>?): LoyaltteNotification? = core().parsePush(data)

    /**
     * The one call for an incoming push: parses it, records a `delivered` receipt and returns it. Call it from
     * `onMessageReceived`. It never blocks. The Firebase helper (`com.loyaltte.sdk.fcm.LoyaltteFcm`) calls it for you.
     *
     * @param data a push's data map.
     * @return the parsed notification, or `null` when it isn't a Loyaltte push.
     */
    @JvmStatic
    fun handlePush(data: Map<String, String>?): LoyaltteNotification? =
        core().parsePush(data)?.also { core().receipt("delivered", it, null) }

    /**
     * Same as [handlePush] (the name the React Native SDK uses).
     *
     * @param data a push's data map.
     */
    @JvmStatic
    fun handleNotificationReceived(data: Map<String, String>?): LoyaltteNotification? = handlePush(data)

    /**
     * The notification, or one of its buttons, was tapped: records `opened` and returns where to go. The link is untrusted
     * input, so open it only if it is `https` or one of your own app's links.
     *
     * @param data a push's data map.
     * @param action the tapped button (`"b1"` to `"b3"`), or `null` for the notification itself.
     * @return the button's deep link, else the push's own, or `null`.
     */
    @JvmStatic
    @JvmOverloads
    fun handleNotificationOpen(data: Map<String, String>?, action: String? = null): String? {
        val n = core().parsePush(data) ?: return null
        core().receipt("opened", n, action)
        return n.deepLinkFor(action)
    }

    /**
     * The notification was swiped away (a `deleteIntent`): records `dismissed`.
     *
     * @param data a push's data map.
     * @return the parsed notification, or `null` when it isn't a Loyaltte push.
     */
    @JvmStatic
    fun handleNotificationDismissed(data: Map<String, String>?): LoyaltteNotification? =
        core().parsePush(data)?.also { core().receipt("dismissed", it, null) }

    // --- the customer's inbox and card --------------------------------------------------------------

    /**
     * The signed-in customer's inbox, newest first, 50 a page.
     *
     * @param before pass the last message's `createdAt` of the page you have, to read the next page.
     * @return the page, the unread count (the whole inbox) and whether older messages exist.
     * @throws LoyaltteException [ErrorCode.NOT_SIGNED_IN], [ErrorCode.SESSION_ENDED] (sign in again, nothing is retried in a
     *   loop), [ErrorCode.NO_CONNECTION].
     *
     * ```kotlin
     * val page = Loyaltte.inbox()
     * val older = if (page.more) Loyaltte.inbox(before = page.messages.last().createdAt) else null
     * ```
     */
    @JvmStatic
    @JvmOverloads
    suspend fun inbox(before: String? = null): Inbox = core().inbox(before)

    /**
     * Marks the given inbox messages read.
     *
     * @param ids the `id` of each [InboxMessage].
     * @return how many messages changed.
     * @throws LoyaltteException the same errors as [inbox].
     */
    @JvmStatic
    suspend fun markRead(ids: List<String>): Int = core().markRead(ids)

    /**
     * Marks every inbox message read.
     *
     * @return how many messages changed.
     * @throws LoyaltteException the same errors as [inbox].
     */
    @JvmStatic
    suspend fun markAllRead(): Int = core().markRead(null)

    /**
     * Deletes the given inbox messages.
     *
     * @param ids the `id` of each [InboxMessage].
     * @return how many messages were deleted.
     * @throws LoyaltteException the same errors as [inbox].
     */
    @JvmStatic
    suspend fun delete(ids: List<String>): Int = core().deleteMessages(ids)

    /**
     * Deletes every inbox message.
     *
     * @return how many messages were deleted.
     * @throws LoyaltteException the same errors as [inbox].
     */
    @JvmStatic
    suspend fun deleteAll(): Int = core().deleteMessages(null)

    /**
     * The member card: points, tier, the member code to read out at a till and the text for the QR code. The QR rotates every
     * few minutes: draw it fresh and call this again after `qrRefreshAfter`.
     *
     * @return the [Member] card.
     * @throws LoyaltteException [ErrorCode.NOT_SIGNED_IN], [ErrorCode.SESSION_ENDED], [ErrorCode.NO_CONNECTION].
     *
     * ```kotlin
     * val card = Loyaltte.member()
     * println("${card.pointsBalance} points, tier ${card.tier?.name}, code ${card.memberCode}")
     * ```
     */
    @JvmStatic
    suspend fun member(): Member = core().member()

    // --- consent and opt-out ------------------------------------------------------------------------

    /**
     * This install's push state and, when a customer is signed in, their own yes or no per channel.
     *
     * @return the [Consent].
     * @throws LoyaltteException [ErrorCode.NO_CONNECTION], [ErrorCode.INVALID_KEY].
     */
    @JvmStatic
    suspend fun consent(): Consent = core().consent()

    /**
     * Records the signed-in customer's own choice per channel. It is theirs to make: call it only when they chose.
     *
     * @param channels for example `mapOf("sms" to false, "email" to true)`; channels you leave out are unchanged.
     * @return the [Consent] after the change.
     * @throws LoyaltteException [ErrorCode.NOT_SIGNED_IN], [ErrorCode.SESSION_ENDED], [ErrorCode.NO_CONNECTION].
     */
    @JvmStatic
    suspend fun setChannelConsent(channels: Map<String, Boolean>): Consent = core().setChannelConsent(channels)

    /**
     * Turns pushes to this install on or off. Works offline: the choice is kept and sent when it can be.
     *
     * @param enabled `false` stops pushes to this install (it stays registered).
     */
    @JvmStatic
    suspend fun setPushEnabled(enabled: Boolean) = core().setPushEnabled(enabled)

    /**
     * The customer opts out of Loyaltte in your app: pushes to this install stop, the SDK stops collecting events and empties
     * its queue. Survives restarts, and works offline (the server is told when it can be). [optIn] reverses it.
     *
     * ```kotlin
     * Loyaltte.optOut()
     * ```
     */
    @JvmStatic
    suspend fun optOut() = core().optOut()

    /**
     * Reverses [optOut]: events are collected again and pushes can resume.
     */
    @JvmStatic
    suspend fun optIn() = core().optIn()

    /**
     * True while [optOut] is in force. `false` before [init].
     */
    @JvmStatic
    val isOptedOut: Boolean get() = core?.isOptedOut() == true

    // --- config -------------------------------------------------------------------------------------

    /**
     * Asks the server for batch size, flush interval, retry numbers, feature flags and whether this version is supported.
     * The SDK also reads them at start and at most once an hour, and keeps the last answer when offline.
     *
     * @return the [RemoteConfig] now in use.
     * @throws LoyaltteException [ErrorCode.NO_CONNECTION], [ErrorCode.INVALID_KEY].
     */
    @JvmStatic
    suspend fun refreshConfig(): RemoteConfig = core().refreshConfig()

    /**
     * What the SDK is using now: the last answer from the server, or the defaults before the first one.
     */
    @JvmStatic
    val config: RemoteConfig get() = core().config
}
