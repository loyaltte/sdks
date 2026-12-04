package com.loyaltte.sdk.internal

import com.loyaltte.sdk.ErrorCode
import com.loyaltte.sdk.IdentifyResult
import com.loyaltte.sdk.Inbox
import com.loyaltte.sdk.Consent
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.LoyaltteListener
import com.loyaltte.sdk.LoyaltteNotification
import com.loyaltte.sdk.Member
import com.loyaltte.sdk.PausedReason
import com.loyaltte.sdk.PushPermission
import com.loyaltte.sdk.PushProvider
import com.loyaltte.sdk.RemoteConfig
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.cancellation.CancellationException
import kotlin.random.Random
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal class CoreOptions(
    val publishableKey: String,
    val baseUrl: String,
    val sdkVersion: String,
    val platform: String = "android",
    /** Off in the contract scenario player, which drives every flush itself. */
    val autoFlush: Boolean = true,
)

/** What the core needs to know about the phone. */
internal interface DeviceInfo {
    val appVersion: String?
    val osVersion: String?
    val locale: String?
    fun pushPermission(): PushPermission
    fun isOnline(): Boolean
}

internal class OfflineException : IOException("no connection")

internal class CallResult(
    val response: HttpResponse?,
    val network: Throwable?,
    val exhausted: Boolean = false,
    val fatal: Boolean = false,
) {
    val ok: Boolean get() = response != null && response.status in 200..299
    val status: Int? get() = response?.status
    fun json(): JSONObject = try { JSONObject(response?.body ?: "{}") } catch (_: Exception) { JSONObject() }
    fun serverCode(): String? = json().optJSONObject("error")?.optString("code")?.takeIf { it.isNotEmpty() }
    fun serverMessage(): String? = json().optJSONObject("error")?.optString("message")?.takeIf { it.isNotEmpty() }

    fun toException(): LoyaltteException {
        val s = status
        val sc = serverCode()
        val msg = serverMessage()
        val (code, text) = when {
            fatal -> ErrorCode.UNKNOWN to (network?.message ?: "unexpected failure")
            response == null -> (if (exhausted) ErrorCode.RETRIES_EXHAUSTED else ErrorCode.NO_CONNECTION) to
                (if (exhausted) "Gave up after the retry limit: no answer from Loyaltte." else "No connection.")
            exhausted -> ErrorCode.RETRIES_EXHAUSTED to "Gave up after the retry limit (last status $s)."
            s == 400 || s == 413 || s == 422 -> ErrorCode.VALIDATION to (msg ?: "The request was refused.")
            s == 401 -> ErrorCode.FORBIDDEN to (msg ?: "Not allowed.")
            s == 403 -> (if (sc == "MODULE_OFF") ErrorCode.MODULE_OFF else ErrorCode.FORBIDDEN) to (msg ?: "Not allowed.")
            s == 404 -> ErrorCode.INVALID_KEY to (msg ?: "Not found.")
            s == 409 -> ErrorCode.CONFLICT to (msg ?: "Busy or not set up; try again later.")
            s == 429 -> ErrorCode.RATE_LIMITED to (msg ?: "Too many requests.")
            s != null && s >= 500 -> ErrorCode.SERVER_ERROR to (msg ?: "Loyaltte had a problem.")
            else -> ErrorCode.UNKNOWN to (msg ?: "Unexpected answer ($s).")
        }
        return LoyaltteException(code, text, s, sc, network)
    }
}

/**
 * The engine. Android-free (everything platform-specific comes in through the constructor), so the contract
 * scenario player and the unit tests drive the very same code the app runs.
 */
internal class LoyaltteCore(
    private val opts: CoreOptions,
    private val transport: Transport,
    private val clock: Clock,
    private val random: Random,
    private val kv: KeyValueStore,
    private val secrets: SecretStore,
    eventStore: EventStore,
    private val device: DeviceInfo,
    private val scope: CoroutineScope,
    private val queueDispatcher: CoroutineDispatcher,
    private val log: Log,
    /** Runs a callback where the app expects it (the main thread on Android). */
    private val post: (() -> Unit) -> Unit = { it() },
) {
    @Volatile var listener: LoyaltteListener? = null
    @Volatile var config: RemoteConfig = loadStoredConfig()
        private set

    private val queue = EventQueue(eventStore)
    private val outbox = Outbox(kv)
    private val flushMutex = Mutex()
    private val syncMutex = Mutex()
    private val paused: MutableSet<PausedReason> = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<PausedReason, Boolean>())
    private val jobs = CopyOnWriteArrayList<Job>()
    private val timerArmed = AtomicBoolean(false)
    private val base = opts.baseUrl.trimEnd('/')

    // --- test hooks (read by the contract player and unit tests) ------------------------------
    val waitsMs = CopyOnWriteArrayList<Long>()
    @Volatile var lastError: LoyaltteException? = null
        private set
    @Volatile var lastDeviceFailure: LoyaltteException? = null
        private set

    suspend fun queueLength(): Int = withContext(queueDispatcher) { queue.size }
    suspend fun droppedOldest(): Int = withContext(queueDispatcher) { queue.droppedOldest }
    fun hasSession(): Boolean = session() != null

    /** Waits for everything the SDK started by itself (background flushes, syncs). */
    suspend fun idle() {
        while (true) {
            val j = jobs.firstOrNull { it.isActive } ?: break
            j.join()
        }
    }

    // --- identity -----------------------------------------------------------------------------
    val installId: String
        get() = synchronized(this) {
            kv.get("install_id") ?: newInstallId().also { kv.put("install_id", it) }
        }

    private fun newInstallId() = "inst_" + UUID.randomUUID().toString().replace("-", "")
    private fun deviceSecret(): String? = secrets.get("device_secret")

    private val sessionLock = Any()
    private var sessionCache: String? = null
    private var sessionLoaded = false
    private fun session(): String? = synchronized(sessionLock) {
        if (!sessionLoaded) { sessionCache = secrets.get("session"); sessionLoaded = true }
        sessionCache
    }
    private fun storeSession(s: String?) = synchronized(sessionLock) {
        sessionCache = s; sessionLoaded = true; secrets.put("session", s)
    }

    /** Clears the session only if it is still the one a slow request was made with (never a newer sign-in's). */
    private fun clearSessionIf(sent: String): Boolean = synchronized(sessionLock) {
        if (session() == sent) { storeSession(null); true } else false
    }

    @Volatile private var sessionGen = 0
    private val optedOut: Boolean get() = kv.get("opted_out") == "1"

    // --- start-up and triggers ------------------------------------------------------------------
    /** Start-up work, in order: load the queue, config (at most hourly), registration, state calls, events. */
    suspend fun start() {
        withContext(queueDispatcher) { queue.ensureLoaded() }
        if (optedOut) pause(PausedReason.OPTED_OUT)
        refreshConfigIfStale()
        updateRegistration()
        if (opts.autoFlush) flush() else syncState()
    }

    fun startInBackground() = launchBg { start() }

    fun onForeground() {
        launchBg {
            updateRegistration()
            refreshConfigIfStale()
            if (opts.autoFlush) flush() else syncState()
        }
    }

    /** Best effort: the process may be frozen soon, whatever is left is on disk. */
    fun onBackground() { if (opts.autoFlush) launchBg { flush(maxAttempts = 3) } }

    fun onConnectivityChanged(online: Boolean) {
        if (!online) return
        launchBg {
            refreshConfigIfStale()
            if (opts.autoFlush) flush() else syncState()
        }
    }

    private fun launchBg(context: kotlin.coroutines.CoroutineContext = kotlin.coroutines.EmptyCoroutineContext, block: suspend () -> Unit): Job {
        val job = scope.launch(context) {
            try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { log.w { "background work failed: ${e.javaClass.simpleName}" } }
        }
        jobs.add(job)
        job.invokeOnCompletion { jobs.remove(job) }
        return job
    }

    // --- callbacks to the app -------------------------------------------------------------------
    private fun report(e: LoyaltteException) {
        lastError = e
        log.d { "error ${e.code}${e.status?.let { " ($it)" } ?: ""}" }
        post { listener?.onError(e) }
    }

    private fun pause(reason: PausedReason) {
        if (paused.add(reason)) { log.d { "paused: $reason" }; post { listener?.onPaused(reason, true) } }
    }

    private fun resume(reason: PausedReason) {
        if (paused.remove(reason)) { log.d { "resumed: $reason" }; post { listener?.onPaused(reason, false) } }
    }

    fun isPaused(reason: PausedReason) = reason in paused

    // --- one HTTP call, with the retry rules -----------------------------------------------------
    private fun headers(withSecret: Boolean): Map<String, String> {
        val h = LinkedHashMap<String, String>()
        h["Content-Type"] = "application/json"
        h["Accept"] = "application/json"
        h["X-Loyaltte-Key"] = opts.publishableKey
        h["X-Loyaltte-SDK"] = "${opts.platform}/${opts.sdkVersion}"
        if (withSecret) deviceSecret()?.let { h["X-Loyaltte-Device-Secret"] = it }
        return h
    }

    private suspend fun call(
        method: String,
        path: String,
        body: JSONObject?,
        withSecret: Boolean,
        maxAttempts: Int? = null,
    ): CallResult {
        val cfg = config
        val attempts = (maxAttempts ?: cfg.retryMaxAttempts).coerceIn(1, cfg.retryMaxAttempts)
        for (attempt in 1..attempts) {
            if (!device.isOnline()) return CallResult(null, OfflineException())
            val request = HttpRequest(method, "$base/api/v1/sdk/$path", headers(withSecret), body?.toString())
            val result = try {
                CallResult(transport.send(request), null)
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                CallResult(null, e)
            } catch (e: Exception) {
                return CallResult(null, e, fatal = true)
            }
            log.d { "$method /$path -> ${result.status ?: "no connection"}" }
            val retryable = result.network != null || result.status in cfg.retryStatuses
            if (result.ok || !retryable) return result
            if (attempt == attempts) return CallResult(result.response, result.network, exhausted = true)
            val wait = Retry.delayMs(cfg, attempt, result.status, result.response?.header("Retry-After")?.trim()?.toLongOrNull(), random)
            waitsMs.add(wait)
            while (waitsMs.size > 100) waitsMs.removeAt(0)
            log.d { "retry $attempt in ${wait}ms" }
            clock.sleep(wait)
        }
        return CallResult(null, OfflineException()) // unreachable
    }

    // --- config ---------------------------------------------------------------------------------
    private fun loadStoredConfig(): RemoteConfig = try {
        kv.get("config")?.let { Parse.config(JSONObject(it)) } ?: RemoteConfig()
    } catch (_: Exception) {
        RemoteConfig()
    }

    suspend fun refreshConfigIfStale() {
        val at = kv.get("config_at")?.toLongOrNull() ?: 0L
        val forced = paused.contains(PausedReason.INVALID_KEY) && clock.nowMillis() - at > 60_000
        if (clock.nowMillis() - at > CONFIG_MAX_AGE_MS || forced) refreshConfig()
    }

    suspend fun refreshConfig(): RemoteConfig {
        val r = call("GET", "config", null, withSecret = false, maxAttempts = 2)
        if (r.ok) {
            val o = r.json()
            val parsed = Parse.config(o)
            config = parsed
            kv.put("config", o.toString())
            kv.put("config_at", clock.nowMillis().toString())
            resume(PausedReason.INVALID_KEY); resume(PausedReason.EVENTS_OFF); resume(PausedReason.PUSH_OFF)
            if (parsed.supported == false) post { listener?.onUnsupportedVersion(parsed.minSupportedVersion) }
        } else if (r.status == 404) {
            pause(PausedReason.INVALID_KEY)
            report(LoyaltteException(ErrorCode.INVALID_KEY, "The publishable key is wrong or turned off (Settings > App push).", 404))
        } else {
            log.d { "config unavailable; using the last one" }
        }
        return config
    }

    // --- events ---------------------------------------------------------------------------------
    fun track(name: String, properties: Map<String, Any?>) {
        if (optedOut) { log.d { "track ignored: opted out" }; return }
        val n = name.trim()
        if (n.isEmpty() || n.length > 128) { report(LoyaltteException(ErrorCode.EVENT_REJECTED, "Event names are 1-128 characters.")); return }
        if (Privacy.isReservedEventName(n)) {
            report(LoyaltteException(ErrorCode.EVENT_REJECTED, "\"$n\" is a name Loyaltte writes itself; pick another."))
            return
        }
        val cleaned = Privacy.clean(properties)
        if (cleaned.droppedKeys > 0) log.d { "dropped ${cleaned.droppedKeys} personal-data key(s) from \"$n\"" }
        if (cleaned.json.toString().toByteArray(Charsets.UTF_8).size > Privacy.MAX_PROPERTIES_BYTES) {
            report(LoyaltteException(ErrorCode.EVENT_REJECTED, "Properties of \"$n\" are over 4 KB; the event was dropped."))
            return
        }
        val event = QueuedEvent(UUID.randomUUID().toString(), n, clock.nowMillis(), cleaned.json)
        launchBg(queueDispatcher) { enqueue(event) } // submitted in order to a single thread: FIFO is kept
    }

    private suspend fun enqueue(event: QueuedEvent) {
        val cfg = config
        val (dropped, size) = withContext(queueDispatcher) {
            val d = queue.add(event, cfg.maxQueueSize)
            d to queue.size
        }
        if (dropped > 0) log.d { "queue full: dropped $dropped oldest event(s)" }
        if (!opts.autoFlush) return
        if (size >= minOf(cfg.batchSize, cfg.maxBatchSize)) launchBg { flush(onlyIfFull = true) } else armTimer()
    }

    private fun armTimer() {
        if (!opts.autoFlush || !timerArmed.compareAndSet(false, true)) return
        launchBg {
            try {
                clock.awaitTimer(config.flushIntervalSeconds * 1000L)
            } finally {
                timerArmed.set(false)
            }
            flush()
        }
    }

    private fun wire(e: QueuedEvent, now: Long = clock.nowMillis()): JSONObject = JSONObject()
        .put("id", e.id)
        .put("type", e.type)
        .put("occurred_at", Iso.format(minOf(e.occurredAtMillis, now)))
        .put("properties", e.properties)

    /** Sends registration, receipts and the rest of the state calls, then the queued events, oldest first. */
    suspend fun flush(maxAttempts: Int? = null, onlyIfFull: Boolean = false) {
        flushMutex.withLock {
            if (!device.isOnline()) return
            val cfg = config
            if (onlyIfFull && queueLength() < minOf(cfg.batchSize, cfg.maxBatchSize)) return
            syncState()
            sendEvents(maxAttempts)
            if (queueLength() > 0 && device.isOnline() && !paused.contains(PausedReason.EVENTS_OFF) && !paused.contains(PausedReason.INVALID_KEY)) armTimer()
        }
    }

    private suspend fun sendEvents(maxAttempts: Int?) {
        if (paused.contains(PausedReason.EVENTS_OFF) || paused.contains(PausedReason.INVALID_KEY) || optedOut) return
        while (true) {
            val cfg = config
            val now = clock.nowMillis()
            val id = installId
            val envelope = JSONObject().put("install_id", id).put("events", JSONArray()).toString().length + 16
            val batch = withContext(queueDispatcher) {
                queue.purgeExpired(now, cfg.maxEventAgeDays * 86_400_000L)
                queue.nextBatch(minOf(cfg.batchSize, cfg.maxBatchSize), cfg.maxBodyBytes, envelope) { wire(it, now) }
            }
            if (batch.isEmpty()) return
            val body = JSONObject().put("install_id", id).put("events", JSONArray(batch.map { wire(it, now) }))
            val r = call("POST", "events", body, withSecret = true, maxAttempts = maxAttempts)
            val ids = batch.map { it.id }
            when {
                r.ok -> {
                    val j = r.json()
                    log.d { "events: ${j.optInt("accepted")} accepted, ${j.optInt("duplicates")} duplicates, ${j.optJSONArray("rejected")?.length() ?: 0} rejected, ${j.optInt("dropped_properties")} properties dropped by the server" }
                    withContext(queueDispatcher) { queue.remove(ids) }
                }
                r.exhausted -> { report(LoyaltteException(ErrorCode.RETRIES_EXHAUSTED, "Events are waiting: Loyaltte did not answer after ${cfg.retryMaxAttempts} tries. They stay queued and are retried later.", r.status)); return }
                r.network != null -> { if (r.fatal) report(r.toException()); return }
                r.status == 400 || r.status == 413 || r.status == 422 -> {
                    withContext(queueDispatcher) { queue.remove(ids) }
                    report(LoyaltteException(ErrorCode.VALIDATION, "A batch of ${ids.size} event(s) was refused and dropped: ${r.serverMessage() ?: "invalid"}", r.status, r.serverCode()))
                }
                r.status == 403 && r.serverCode() == "MODULE_OFF" -> { pause(PausedReason.EVENTS_OFF); report(r.toException()); return }
                r.status == 403 -> { rotateInstall(); report(r.toException()); return }
                r.status == 404 -> { pause(PausedReason.INVALID_KEY); report(r.toException()); return }
                else -> { report(r.toException()); return }
            }
        }
    }

    // --- registration and the other state calls ---------------------------------------------------
    private fun registrationBody(): JSONObject {
        val token = kv.get("push_token")
        val o = JSONObject().put("install_id", installId).put("platform", "android")
        if (token != null) o.put("token", token).put("provider", kv.get("push_provider") ?: PushProvider.FCM.wire)
        o.put("push_permission", device.pushPermission().wire)
        device.appVersion?.let { o.put("app_version", it.take(32)) }
        device.osVersion?.let { o.put("os_version", it.take(32)) }
        device.locale?.let { o.put("locale", it.take(16)) }
        // While the customer is opted out the server stores this install opted out in the same call, so no campaign
        // can reach it before the follow-up opt-out below. Never sent as false: a registration must not opt anyone in.
        if (optedOut) o.put("opted_out", true)
        return o
    }

    private fun fingerprint(): String {
        val b = registrationBody()
        val text = listOf("install_id", "token", "provider", "push_permission", "app_version", "os_version", "locale").joinToString("|") { b.optString(it) }
        return MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
    }

    /** Marks the registration as needing a send when the token, permission, versions or install id changed. */
    fun updateRegistration() {
        if (kv.get("registered_fp") != fingerprint()) { outbox.deviceDirty = true; outbox.save() }
    }

    fun setPushToken(token: String?, provider: PushProvider) {
        if (token.isNullOrBlank()) { kv.put("push_token", null); kv.put("push_provider", null) }
        else { kv.put("push_token", token); kv.put("push_provider", provider.wire) }
        updateRegistration()
        launchBg { syncState() }
    }

    fun unregisterPush() {
        kv.put("push_token", null); kv.put("push_provider", null)
        outbox.unregister = true; outbox.save()
        launchBg { syncState() }
    }

    suspend fun setPushEnabled(enabled: Boolean) {
        outbox.pushConsent = enabled; outbox.save()
        syncState()
    }

    suspend fun optOut() {
        kv.put("opted_out", "1")
        withContext(queueDispatcher) { queue.clear() }
        outbox.locked { receipts.clear(); save() } // receipts waiting from before the opt-out must not go out either
        pause(PausedReason.OPTED_OUT)
        setPushEnabled(false)
    }

    suspend fun optIn() {
        outbox.locked { kv.put("opted_out", null); pushConsent = true; save() }
        resume(PausedReason.OPTED_OUT)
        syncState()
    }

    fun isOptedOut() = optedOut

    private enum class Next { DONE, DROP, STOP }

    /** What to do with a queued state call after an answer. */
    private fun settle(r: CallResult, what: String): Next {
        if (r.ok) return Next.DONE
        if (r.exhausted || r.network != null) { if (r.fatal) report(r.toException()); return Next.STOP }
        val e = r.toException()
        return when {
            r.status == 403 && r.serverCode() == "MODULE_OFF" -> { pause(PausedReason.PUSH_OFF); report(e); Next.STOP }
            r.status == 403 -> { rotateInstall(); report(e); Next.STOP }
            r.status == 404 && what == "register" -> { pause(PausedReason.INVALID_KEY); report(e); Next.STOP }
            r.status == 404 -> { outbox.deviceDirty = true; outbox.save(); Next.DROP } // the install isn't known: register first
            r.status == 400 || r.status == 413 || r.status == 422 -> { report(e); Next.DROP }
            else -> { report(e); Next.STOP }
        }
    }

    /** @return true when nothing is left waiting for the registration (so a sign-in can go ahead). */
    suspend fun syncState(): Boolean = syncMutex.withLock {
        if (!device.isOnline()) return false
        if (paused.contains(PausedReason.INVALID_KEY)) return false
        val pushOff = paused.contains(PausedReason.PUSH_OFF)
        // 1. the registration: first, because everything else about an install needs it to exist
        if (!pushOff && (outbox.deviceDirty || kv.get("registered_fp") == null)) {
            val fp = fingerprint()
            val r = call("POST", "devices", registrationBody().also { if (deviceSecret() == null) it.put("request_device_secret", true) }, withSecret = true)
            lastDeviceFailure = if (r.ok) null else r.toException()
            when (settle(r, "register")) {
                Next.DONE -> {
                    r.json().optString("device_secret").takeIf { it.isNotEmpty() }?.let { secrets.put("device_secret", it) }
                    kv.put("registered_fp", fp)
                    if (fingerprint() == fp) outbox.deviceDirty = false
                    // A registration the server made (or made afresh) comes up opted in. While the customer is opted
                    // out, queue "no pushes" in the same write as the registration result (so a crash right after
                    // cannot lose it); step 3 below sends it in this same pass and it is retried until confirmed.
                    // (under the outbox lock, like optIn: an opt-in in between must not be overwritten)
                    outbox.locked { if (optedOut) pushConsent = false; save() }
                }
                else -> return false
            }
        }
        if (pushOff) return false
        // 2. unregister
        if (outbox.unregister) {
            val r = call("POST", "devices/unregister", JSONObject().put("install_id", installId), withSecret = true)
            when (settle(r, "unregister")) {
                Next.STOP -> return false
                else -> { outbox.unregister = false; kv.put("registered_fp", null); outbox.save() }
            }
        }
        // 3. push consent: only the latest wish matters
        // While opted out the wish is always "no pushes": nothing may switch them on behind the opt-out.
        outbox.pushConsent?.let { queued ->
            val wish = if (optedOut) false else queued
            val r = call("POST", "consent", JSONObject().put("install_id", installId).put("push", wish), withSecret = true)
            when (settle(r, "consent")) {
                Next.STOP -> return false
                else -> if (outbox.pushConsent == wish || (wish == false && optedOut)) { outbox.pushConsent = null; outbox.save() }
            }
        }
        // 4. receipts, oldest first (none while opted out: nothing about this install leaves the phone)
        if (optedOut) outbox.locked { if (receipts.isNotEmpty()) { receipts.clear(); save() } }
        while (!optedOut) {
            val next = outbox.locked { receipts.firstOrNull() } ?: break
            val body = JSONObject().put("install_id", installId).put("message_id", next.messageId).put("kind", next.kind)
            next.action?.let { body.put("action", it) }
            val r = call("POST", "receipts", body, withSecret = true)
            when (settle(r, "receipt")) {
                Next.STOP -> return false
                else -> outbox.locked { receipts.remove(next); save() }
            }
        }
        // 5. server-side sign-outs that couldn't be sent when they happened
        for (s in pendingSignOuts()) {
            val r = call("POST", "sign-out", JSONObject().put("install_id", installId).put("session", s), withSecret = true)
            when (settle(r, "sign-out")) {
                Next.STOP -> return false
                else -> setPendingSignOuts(pendingSignOuts() - s)
            }
        }
        true
    }

    private fun pendingSignOuts(): List<String> = try {
        secrets.get("pending_signouts")?.let { a -> JSONArray(a).let { j -> (0 until j.length()).map { j.getString(it) } } } ?: emptyList()
    } catch (_: Exception) { emptyList() }

    private fun setPendingSignOuts(list: List<String>) =
        secrets.put("pending_signouts", if (list.isEmpty()) null else JSONArray(list.takeLast(20)).toString())

    /**
     * The server says this install's secret is wrong (or we lost ours): make a new install, as the contract says
     * ("lost: make a new install id and register again"). At most once in ten minutes, so it can't loop.
     */
    private fun rotateInstall() {
        val last = kv.get("rotated_at")?.toLongOrNull() ?: 0L
        if (clock.nowMillis() - last < 600_000L && last != 0L) return
        val count = kv.get("rotations")?.toIntOrNull() ?: 0
        if (count >= 3) { // a persistent 403 is not a lost secret: stop minting installs and say so
            pause(PausedReason.INVALID_KEY)
            return
        }
        kv.put("rotations", (count + 1).toString())
        kv.put("rotated_at", clock.nowMillis().toString())
        synchronized(this) { kv.put("install_id", newInstallId()) }
        secrets.put("device_secret", null)
        secrets.put("pending_signouts", null) // they belong to the old install
        kv.put("registered_fp", null)
        val had = session() != null
        storeSession(null)
        outbox.deviceDirty = true; outbox.save()
        log.d { "install secret rejected: made a new install id" }
        if (had) post { listener?.onSessionEnded() }
    }

    // --- push receipts ----------------------------------------------------------------------------
    fun parsePush(data: Map<String, String?>?): LoyaltteNotification? = Parse.notification(data)

    fun receipt(kind: String, n: LoyaltteNotification, action: String?) {
        if (optedOut) return
        outbox.locked { if (!optedOut) addReceipt(Outbox.Receipt(n.messageId, kind, action)) } // re-checked under the lock
        launchBg { syncState() }
    }

    // --- identify / sign out -----------------------------------------------------------------------
    suspend fun identify(customerId: String, signature: String, timestamp: Long): IdentifyResult {
        if (customerId.isBlank()) throw LoyaltteException(ErrorCode.VALIDATION, "customerId is empty.")
        if (!SIGNATURE.matches(signature)) throw LoyaltteException(ErrorCode.VALIDATION, "The signature must be 64 lowercase hex characters (HMAC-SHA256 made on your server).")
        if (!device.isOnline()) throw LoyaltteException(ErrorCode.NO_CONNECTION, "Signing in needs a connection.")
        updateRegistration()
        if (!syncState() && outbox.deviceDirty) throw lastDeviceFailure ?: LoyaltteException(ErrorCode.NO_CONNECTION, "Could not register this install yet.")
        val gen = sessionGen
        val body = JSONObject()
            .put("install_id", installId)
            .put("customer_id", customerId)
            .put("timestamp", timestamp)
            .put("signature", signature)
            .put("bind", "install")
        val r = call("POST", "identify", body, withSecret = true, maxAttempts = INTERACTIVE_ATTEMPTS)
        if (!r.ok) throw r.toException().also { if (it.code == ErrorCode.INVALID_KEY) pause(PausedReason.INVALID_KEY) }
        val j = r.json()
        val signedIn = j.optString("status") == "signed_in"
        val s = if (j.isNull("session")) null else j.optString("session")
        if (signedIn && s != null) {
            synchronized(sessionLock) {
                // A different customer was signed in: end that session on the server too, it must not stay valid.
                val old = session()
                if (old != null && old != s) setPendingSignOuts(pendingSignOuts() + old)
                if (sessionGen != gen) throw LoyaltteException(ErrorCode.CONFLICT, "Signed out while signing in; sign in again.")
                storeSession(s)
            }
            launchBg { syncState() }
        }
        return IdentifyResult(
            signedIn = signedIn && s != null,
            firstName = if (j.isNull("first_name")) null else j.optString("first_name"),
            sessionExpiresAt = if (j.isNull("expires_at")) null else j.optString("expires_at"),
        )
    }

    /**
     * Clears the local session first (it works with no connection), then tells the server; if that fails the
     * call is kept (encrypted) and retried. Events waiting in the queue are sent first, so they stay the
     * customer's.
     */
    suspend fun signOut() {
        val s = session()
        if (s != null && device.isOnline() && queueLength() > 0) {
            try { flush(maxAttempts = 1) } catch (e: CancellationException) { throw e } catch (_: Exception) {}
        }
        synchronized(sessionLock) {
            sessionGen++
            if (s != null) setPendingSignOuts(pendingSignOuts() + s) // kept first: a crash between the two must not lose it
            storeSession(null)
        }
        try { syncState() } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }

    // --- reads that need a session -------------------------------------------------------------------
    private suspend fun sessionCall(path: String, build: JSONObject.() -> Unit = {}): JSONObject {
        val s = session() ?: throw LoyaltteException(ErrorCode.NOT_SIGNED_IN, "Call identify() first.")
        if (!device.isOnline()) throw LoyaltteException(ErrorCode.NO_CONNECTION, "No connection.")
        val body = JSONObject().put("session", s).apply(build)
        val r = call("POST", path, body, withSecret = false, maxAttempts = INTERACTIVE_ATTEMPTS)
        if (r.ok) return r.json()
        if (r.status == 404) {
            if (clearSessionIf(s)) post { listener?.onSessionEnded() }
            val e = LoyaltteException(ErrorCode.SESSION_ENDED, "The session ended. Sign the customer in again (identify).", 404, r.serverCode())
            lastError = e
            throw e
        }
        if (r.status == 403 && r.serverCode() == "MODULE_OFF") report(r.toException())
        throw r.toException()
    }

    suspend fun inbox(before: String?): Inbox = Parse.inbox(sessionCall("inbox") { if (before != null) put("before", before) })

    private fun idsValue(ids: List<String>?): Any = if (ids == null) "all" else JSONArray(ids)

    suspend fun markRead(ids: List<String>?): Int = sessionCall("inbox/read") { put("ids", idsValue(ids)) }.optInt("updated")

    suspend fun deleteMessages(ids: List<String>?): Int = sessionCall("inbox/delete") { put("ids", idsValue(ids)) }.optInt("updated")

    suspend fun member(): Member = Parse.member(sessionCall("member"))

    suspend fun consent(): Consent {
        if (!device.isOnline()) throw LoyaltteException(ErrorCode.NO_CONNECTION, "No connection.")
        updateRegistration()
        syncState()
        val body = JSONObject().put("install_id", installId)
        val r = callConsent(body)
        return Parse.consent(r)
    }

    suspend fun setChannelConsent(channels: Map<String, Boolean>): Consent {
        val s = session() ?: throw LoyaltteException(ErrorCode.NOT_SIGNED_IN, "Call identify() first.")
        if (!device.isOnline()) throw LoyaltteException(ErrorCode.NO_CONNECTION, "No connection.")
        val body = JSONObject().put("install_id", installId).put("session", s).put("channels", JSONObject(channels as Map<*, *>))
        return Parse.consent(callConsent(body))
    }

    private suspend fun callConsent(body: JSONObject): JSONObject {
        if (body.has("session").not()) session()?.let { body.put("session", it) }
        val r = call("POST", "consent", body, withSecret = true, maxAttempts = INTERACTIVE_ATTEMPTS)
        if (r.ok) return r.json()
        if (r.status == 404 && body.has("session")) {
            if (clearSessionIf(body.getString("session"))) post { listener?.onSessionEnded() }
            throw LoyaltteException(ErrorCode.SESSION_ENDED, "The session ended. Sign the customer in again (identify).", 404, r.serverCode())
        }
        throw r.toException()
    }

    companion object {
        private val SIGNATURE = Regex("^[0-9a-f]{64}$")
        const val INTERACTIVE_ATTEMPTS = 3
        const val CONFIG_MAX_AGE_MS = 3_600_000L
    }
}
