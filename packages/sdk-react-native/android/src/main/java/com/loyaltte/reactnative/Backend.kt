package com.loyaltte.reactnative

import android.content.Context
import com.loyaltte.sdk.Consent
import com.loyaltte.sdk.IdentifyResult
import com.loyaltte.sdk.Inbox
import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.LoyaltteConfig
import com.loyaltte.sdk.LoyaltteListener
import com.loyaltte.sdk.LoyaltteNotification
import com.loyaltte.sdk.Member
import com.loyaltte.sdk.PushProvider
import com.loyaltte.sdk.RemoteConfig

/**
 * The part of the Loyaltte Android SDK the bridge uses, as an interface so the bridge's own logic (argument checks,
 * error and result mapping) is unit-tested with a fake. [SdkBackend] is the real one: every call is the SDK's own.
 */
internal interface Backend {
    fun init(config: LoyaltteConfig)
    fun setListener(listener: LoyaltteListener?)
    val installId: String
    val isSignedIn: Boolean
    val isOptedOut: Boolean
    val config: RemoteConfig
    val sdkVersion: String

    suspend fun identify(customerId: String, signature: String, timestamp: Long): IdentifyResult
    suspend fun signOut()
    fun track(name: String, properties: Map<String, Any?>)
    suspend fun flush()
    fun setPushToken(token: String?, provider: PushProvider)
    fun unregisterPush()
    fun refreshPushPermission()
    fun handlePush(data: Map<String, String>): LoyaltteNotification?
    fun handleNotificationOpen(data: Map<String, String>, action: String?): String?
    fun handleNotificationDismissed(data: Map<String, String>): LoyaltteNotification?
    suspend fun inbox(before: String?): Inbox
    suspend fun markRead(ids: List<String>?): Int
    suspend fun delete(ids: List<String>?): Int
    suspend fun member(): Member
    suspend fun consent(): Consent
    suspend fun setChannelConsent(channels: Map<String, Boolean>): Consent
    suspend fun setPushEnabled(enabled: Boolean)
    suspend fun optOut()
    suspend fun optIn()
    suspend fun refreshConfig(): RemoteConfig
}

/** The real SDK. Nothing is added: the offline queue, retries and consent all live in the core. */
internal class SdkBackend(private val context: Context) : Backend {
    override fun init(config: LoyaltteConfig) = Loyaltte.init(context, config)
    override fun setListener(listener: LoyaltteListener?) = Loyaltte.setListener(listener)
    override val installId get() = Loyaltte.installId
    override val isSignedIn get() = Loyaltte.isSignedIn
    override val isOptedOut get() = Loyaltte.isOptedOut
    override val config get() = Loyaltte.config
    override val sdkVersion get() = Loyaltte.SDK_VERSION

    override suspend fun identify(customerId: String, signature: String, timestamp: Long) =
        Loyaltte.identify(customerId, signature, timestamp)
    override suspend fun signOut() = Loyaltte.signOut()
    override fun track(name: String, properties: Map<String, Any?>) = Loyaltte.track(name, properties)
    override suspend fun flush() = Loyaltte.flush()
    override fun setPushToken(token: String?, provider: PushProvider) = Loyaltte.setPushToken(token, provider)
    override fun unregisterPush() = Loyaltte.unregisterPush()
    override fun refreshPushPermission() = Loyaltte.refreshPushPermission()
    override fun handlePush(data: Map<String, String>) = Loyaltte.handlePush(data)
    override fun handleNotificationOpen(data: Map<String, String>, action: String?) =
        Loyaltte.handleNotificationOpen(data, action)
    override fun handleNotificationDismissed(data: Map<String, String>) = Loyaltte.handleNotificationDismissed(data)
    override suspend fun inbox(before: String?) = Loyaltte.inbox(before)
    override suspend fun markRead(ids: List<String>?) = if (ids == null) Loyaltte.markAllRead() else Loyaltte.markRead(ids)
    override suspend fun delete(ids: List<String>?) = if (ids == null) Loyaltte.deleteAll() else Loyaltte.delete(ids)
    override suspend fun member() = Loyaltte.member()
    override suspend fun consent() = Loyaltte.consent()
    override suspend fun setChannelConsent(channels: Map<String, Boolean>) = Loyaltte.setChannelConsent(channels)
    override suspend fun setPushEnabled(enabled: Boolean) = Loyaltte.setPushEnabled(enabled)
    override suspend fun optOut() = Loyaltte.optOut()
    override suspend fun optIn() = Loyaltte.optIn()
    override suspend fun refreshConfig() = Loyaltte.refreshConfig()
}
