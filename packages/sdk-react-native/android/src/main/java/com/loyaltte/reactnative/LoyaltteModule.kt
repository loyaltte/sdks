package com.loyaltte.reactnative

import android.content.Intent
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.module.annotations.ReactModule
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * The React Native TurboModule: it only converts between React Native's types and plain Kotlin ones and settles promises.
 * Everything else is [LoyaltteBridge], which calls the Loyaltte Android SDK.
 */
@ReactModule(name = LoyaltteModule.NAME)
class LoyaltteModule(private val reactContext: ReactApplicationContext) : NativeLoyaltteSpec(reactContext) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val bridge = AtomicReference<LoyaltteBridge?>()

    private val links = LinkPolicy { link ->
        val uri = Uri.parse(link)
        when (uri.scheme?.lowercase()) {
            "https" -> true
            null, "", "http", "javascript", "file", "content", "intent", "tel", "sms", "data" -> false
            // any other scheme only if this app declares it (an intent filter), so a push can't open a stranger's app
            else -> reactContext.packageManager
                .queryIntentActivities(Intent(Intent.ACTION_VIEW, uri).setPackage(reactContext.packageName), 0)
                .isNotEmpty()
        }
    }

    private fun requireBridge(): LoyaltteBridge =
        bridge.get() ?: throw BridgeError("NOT_INITIALIZED", "Call Loyaltte.init({ appKey, endpoint }) first.")

    private fun emit(event: Map<String, Any?>) {
        emitOnLoyaltteEvent(Arguments.makeNativeMap(event))
    }

    /** Runs [block] off the main thread and settles [promise] with its result, or rejects with the native code. */
    private fun <T> launchTo(promise: Promise, block: suspend () -> T) {
        scope.launch {
            try {
                promise.resolve(toJs(block()))
            } catch (e: BridgeError) {
                promise.reject(e.code, e.message, e, errorInfo(e))
            } catch (e: Exception) {
                promise.reject("UNKNOWN", e.message ?: "Loyaltte: unexpected error", e)
            }
        }
    }

    private fun errorInfo(e: BridgeError) = Arguments.createMap().apply {
        if (e.status != null) putInt("status", e.status) else putNull("status")
        if (e.serverCode != null) putString("serverCode", e.serverCode) else putNull("serverCode")
    }

    private fun toJs(value: Any?): Any? = when (value) {
        is Map<*, *> -> @Suppress("UNCHECKED_CAST") Arguments.makeNativeMap(value as Map<String, Any?>)
        is Int -> value.toDouble()
        is Unit -> null
        else -> value
    }

    override fun getName() = NAME

    override fun configure(config: ReadableMap, promise: Promise) {
        try {
            val b = LoyaltteBridge(SdkBackend(reactContext.applicationContext), links, ::emit)
            b.init(
                config.getString("appKey") ?: "",
                config.getString("endpoint") ?: "",
                config.hasKey("debug") && !config.isNull("debug") && config.getBoolean("debug"),
            )
            bridge.set(b)
            promise.resolve(null)
        } catch (e: BridgeError) {
            promise.reject(e.code, e.message, e, errorInfo(e))
        } catch (e: Exception) {
            promise.reject("INVALID_CONFIGURATION", "Loyaltte: the SDK could not start.", e)
        }
    }

    override fun getInstallId(promise: Promise) = launchTo(promise) { requireBridge().installId() }

    override fun registerPush(token: String?, provider: String?, permission: String?, promise: Promise) =
        launchTo(promise) { requireBridge().registerPush(token, provider, permission) }

    override fun identify(customerId: String, signature: String, timestamp: Double, promise: Promise) =
        launchTo(promise) { requireBridge().identify(customerId, signature, timestamp) }

    override fun signOut(promise: Promise) = launchTo(promise) { requireBridge().signOut() }

    override fun track(name: String, properties: ReadableMap) {
        bridge.get()?.track(name, properties.toHashMap())
    }

    override fun flush(promise: Promise) = launchTo(promise) { requireBridge().flush() }

    override fun handleNotification(kind: String, data: ReadableMap, action: String?, promise: Promise) =
        launchTo(promise) { requireBridge().handleNotification(kind, data.toHashMap(), action) }

    override fun getInbox(before: String?, promise: Promise) = launchTo(promise) { requireBridge().inbox(before) }

    override fun markRead(ids: ReadableArray?, promise: Promise) =
        launchTo(promise) { requireBridge().markRead(ids?.let(::strings)) }

    override fun deleteMessages(ids: ReadableArray?, promise: Promise) =
        launchTo(promise) { requireBridge().deleteMessages(ids?.let(::strings)) }

    override fun getMember(promise: Promise) = launchTo(promise) { requireBridge().member() }

    override fun consent(promise: Promise) = launchTo(promise) { requireBridge().consent() }

    override fun setChannelConsent(channels: ReadableMap, promise: Promise) =
        launchTo(promise) { requireBridge().setChannelConsent(channels.toHashMap()) }

    override fun setPushEnabled(enabled: Boolean, promise: Promise) =
        launchTo(promise) { requireBridge().setPushEnabled(enabled) }

    override fun optOut(promise: Promise) = launchTo(promise) { requireBridge().optOut() }

    override fun optIn(promise: Promise) = launchTo(promise) { requireBridge().optIn() }

    override fun getStatus(promise: Promise) = launchTo(promise) { requireBridge().status() }

    override fun refreshConfig(promise: Promise) = launchTo(promise) { requireBridge().refreshConfig() }

    override fun refreshPushPermission(promise: Promise) =
        launchTo(promise) { requireBridge().refreshPushPermission() }

    private fun strings(a: ReadableArray): List<String> = (0 until a.size()).map { a.getString(it) ?: "" }

    override fun invalidate() {
        scope.cancel()
        super.invalidate()
    }

    companion object {
        const val NAME = "Loyaltte"
    }
}
