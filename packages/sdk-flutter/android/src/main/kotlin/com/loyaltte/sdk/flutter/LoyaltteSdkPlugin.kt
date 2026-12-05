package com.loyaltte.sdk.flutter

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.LoyaltteConfig
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.LoyaltteListener
import com.loyaltte.sdk.PausedReason
import com.loyaltte.sdk.PushProvider
import io.flutter.embedding.engine.plugins.FlutterPlugin
import java.util.concurrent.atomic.AtomicInteger

/** Flutter plugin entry point: a thin bridge over the Loyaltte Android core (`com.loyaltte.sdk.Loyaltte`). */
class LoyaltteSdkPlugin : FlutterPlugin {
    private var bridge: LoyaltteBridge? = null

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        engines.incrementAndGet()
        val b = LoyaltteBridge(binding.applicationContext)
        bridge = b
        LoyaltteHostApi.setUp(binding.binaryMessenger, b)
        EventsStreamHandler.register(binding.binaryMessenger, b.eventsHandler)
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        LoyaltteHostApi.setUp(binding.binaryMessenger, null)
        bridge?.eventsHandler?.detach()
        // The core keeps running (it is app-wide). Another engine (a background FCM isolate) detaching must not silence the
        // listener of the main one, so it goes only with the last engine.
        if (engines.decrementAndGet() <= 0) Loyaltte.setListener(null)
        bridge = null
    }

    private companion object {
        val engines = AtomicInteger(0)
    }
}

internal class LoyaltteBridge(private val context: Context) : LoyaltteHostApi {
    val eventsHandler = SinkHolder()

    private val links = LinkPolicy { link ->
        try {
            val own = Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.packageName)
            own.resolveActivity(context.packageManager) != null
        } catch (_: Exception) {
            false
        }
    }

    private val listener = object : LoyaltteListener {
        override fun onError(error: LoyaltteException) =
            eventsHandler.send(WireEvent(kind = "error", error = error.toWireError()))

        override fun onPaused(reason: PausedReason, paused: Boolean) =
            eventsHandler.send(WireEvent(kind = "paused", reason = reason.wire(), paused = paused))

        override fun onSessionEnded() = eventsHandler.send(WireEvent(kind = "sessionEnded"))

        override fun onUnsupportedVersion(minSupportedVersion: String?) =
            eventsHandler.send(WireEvent(kind = "unsupportedVersion", minSupportedVersion = minSupportedVersion))
    }

    override fun start(config: WireConfig) = guarded {
        Loyaltte.init(
            context,
            LoyaltteConfig(
                publishableKey = config.publishableKey,
                baseUrl = config.baseUrl,
                // verbose native logs are for debuggable builds only
                debug = config.debug && (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0,
                listener = listener,
            ),
        )
    }

    override suspend fun status(refresh: Boolean): WireStatus = guarded {
        val cfg = if (refresh) Loyaltte.refreshConfig() else Loyaltte.config
        WireStatus(
            platform = "android",
            sdkVersion = Loyaltte.SDK_VERSION,
            installId = Loyaltte.installId,
            signedIn = Loyaltte.isSignedIn,
            optedOut = Loyaltte.isOptedOut,
            supported = cfg.supported,
            minSupportedVersion = cfg.minSupportedVersion,
            features = cfg.features,
        )
    }

    override suspend fun identify(customerId: String, signature: String, timestamp: Long): WireIdentifyResult =
        guarded { Loyaltte.identify(customerId, signature, timestamp).toWire() }

    override suspend fun signOut() = guarded { Loyaltte.signOut() }

    override suspend fun track(name: String, properties: Map<String, Any?>) = guarded { Loyaltte.track(name, properties) }

    override suspend fun flush() = guarded { Loyaltte.flush() }

    override suspend fun registerPush(token: String?, provider: String, permission: String?) = guarded {
        val p = when (provider) {
            "fcm" -> PushProvider.FCM
            "hms" -> PushProvider.HMS
            else -> throw FlutterError(Codes.UNSUPPORTED, "Android registers FCM or HMS tokens, not \"$provider\".", null)
        }
        Loyaltte.setPushToken(token, p) // the core reads the notification permission itself
        // A registration the server has to make afresh would otherwise come up opted in: say "no pushes" again.
        // Redundant since the Android core 0.1.2 does this itself on every registration; kept as a harmless second line of defence (Flutter 0.1.0 pinned core 0.1.1; 0.1.1 pins 0.1.3).
        if (Loyaltte.isOptedOut) Loyaltte.setPushEnabled(false)
    }

    override suspend fun unregisterPush() = guarded { Loyaltte.unregisterPush() }

    override suspend fun refreshPushPermission() = guarded { Loyaltte.refreshPushPermission() }

    override suspend fun setPushEnabled(enabled: Boolean) = guarded { Loyaltte.setPushEnabled(enabled) }

    override suspend fun parseNotification(data: Map<String, String>): WireNotification? =
        guarded { Loyaltte.parseNotification(data)?.toWire(links) }

    override suspend fun handleNotification(kind: String, data: Map<String, String>): WireNotification? = guarded {
        when (kind) {
            "delivered" -> Loyaltte.handleNotificationReceived(data)
            "dismissed" -> Loyaltte.handleNotificationDismissed(data)
            else -> throw FlutterError("INVALID_ARGUMENT", "Unknown receipt kind \"$kind\".", null)
        }?.toWire(links)
    }

    override suspend fun handleNotificationOpen(data: Map<String, String>, action: String?): String? =
        guarded { links.safe(Loyaltte.handleNotificationOpen(data, action)) }

    override suspend fun getInbox(before: String?): WireInbox = guarded { Loyaltte.inbox(before).toWire(links) }

    override suspend fun markRead(ids: List<String>?): Long =
        guarded { (if (ids == null) Loyaltte.markAllRead() else Loyaltte.markRead(ids)).toLong() }

    override suspend fun deleteMessages(ids: List<String>?): Long =
        guarded { (if (ids == null) Loyaltte.deleteAll() else Loyaltte.delete(ids)).toLong() }

    override suspend fun getMember(): WireMember = guarded { Loyaltte.member().toWire() }

    override suspend fun consent(): WireConsent = guarded { Loyaltte.consent().toWire() }

    override suspend fun setChannelConsent(channels: Map<String, Boolean>): WireConsent =
        guarded { Loyaltte.setChannelConsent(channels).toWire() }

    override suspend fun optOut() = guarded { Loyaltte.optOut() }

    override suspend fun optIn() = guarded { Loyaltte.optIn() }
}

/** Holds the Dart event sink; events that arrive while nobody listens are dropped (the core keeps its own state). */
internal class SinkHolder : EventsStreamHandler() {
    @Volatile private var sink: PigeonEventSink<WireEvent>? = null
    private val main = Handler(Looper.getMainLooper())

    override fun onListen(p0: Any?, sink: PigeonEventSink<WireEvent>) {
        this.sink = sink
    }

    override fun onCancel(p0: Any?) {
        sink = null
    }

    fun detach() {
        sink = null
    }

    /** The core calls its listener from its own threads; Flutter's sink must be used on the platform (main) thread. */
    fun send(event: WireEvent) {
        main.post { sink?.success(event) }
    }
}
