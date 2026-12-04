package com.loyaltte.sample

import android.app.Application
import com.loyaltte.sdk.ErrorCode
import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.LoyaltteConfig
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.LoyaltteListener
import com.loyaltte.sdk.PausedReason

class SampleApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Loyaltte.init(
            this,
            LoyaltteConfig(
                publishableKey = BuildConfig.LOYALTTE_KEY,
                baseUrl = BuildConfig.LOYALTTE_BASE_URL,
                debug = BuildConfig.DEBUG,
                listener = object : LoyaltteListener {
                    override fun onError(error: LoyaltteException) = SampleLog.add("error ${error.code}: ${error.message}")
                    override fun onPaused(reason: PausedReason, paused: Boolean) = SampleLog.add("${if (paused) "paused" else "resumed"} $reason")
                    override fun onSessionEnded() = SampleLog.add("session ended: sign in again")
                    override fun onUnsupportedVersion(minSupportedVersion: String?) = SampleLog.add("update the SDK (min $minSupportedVersion)")
                },
            ),
        )
        SampleLog.add("SDK ${Loyaltte.SDK_VERSION} started")
        if (BuildConfig.HAS_FIREBASE) {
            // Real push: hand Firebase's token to Loyaltte (LoyaltteMessagingService keeps it fresh afterwards).
            com.google.firebase.messaging.FirebaseMessaging.getInstance().token
                .addOnSuccessListener { token -> com.loyaltte.sdk.fcm.LoyaltteFcm.registerToken(token); SampleLog.add("push token registered") }
                .addOnFailureListener { e -> SampleLog.add("push token failed: ${e.message}") }
        } else {
            SampleLog.add("no google-services.json: push is simulated")
        }
    }
}

object SampleLog {
    private val lines = ArrayDeque<String>()
    @Volatile var onChange: (() -> Unit)? = null

    @Synchronized fun add(line: String) {
        lines.addFirst(line)
        while (lines.size > 6) lines.removeLast()
        onChange?.invoke()
    }

    @Synchronized fun text(): String = lines.joinToString("\n")
}
