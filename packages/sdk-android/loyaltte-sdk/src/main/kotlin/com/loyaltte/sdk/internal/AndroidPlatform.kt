package com.loyaltte.sdk.internal

import android.app.Activity
import android.app.Application
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Bundle
import com.loyaltte.sdk.PushPermission
import java.util.Locale

internal class AndroidDeviceInfo(private val context: Context) : DeviceInfo {
    override val appVersion: String? = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName
    } catch (_: Exception) { null }
    override val osVersion: String? = Build.VERSION.RELEASE
    override val locale: String? get() = Locale.getDefault().toLanguageTag()

    override fun pushPermission(): PushPermission {
        return try {
            val enabled = if (Build.VERSION.SDK_INT >= 24) {
                (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).areNotificationsEnabled()
            } else true
            val granted = Build.VERSION.SDK_INT < 33 ||
                context.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED
            if (enabled && granted) PushPermission.GRANTED else PushPermission.DENIED
        } catch (_: Exception) {
            PushPermission.NOT_DETERMINED
        }
    }

    override fun isOnline(): Boolean {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        } catch (_: SecurityException) {
            true // no ACCESS_NETWORK_STATE: assume yes, the request itself will tell
        } catch (_: Exception) {
            true
        }
    }
}

/**
 * Lightweight lifecycle and connectivity triggers (no WorkManager, no androidx.lifecycle): the SDK flushes when
 * the last activity stops (app to background) and when a network comes back. If Android kills the process before
 * a flush finishes, the queue is on disk and is sent at the next start.
 */
internal class AndroidTriggers(
    app: Application,
    private val core: LoyaltteCore,
) {
    private var started = 0

    init {
        app.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
            override fun onActivityStarted(activity: Activity) {
                if (started++ == 0) core.onForeground()
            }

            override fun onActivityStopped(activity: Activity) {
                started = (started - 1).coerceAtLeast(0)
                if (started == 0 && !activity.isChangingConfigurations) core.onBackground()
            }

            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
        try {
            val cm = app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.registerNetworkCallback(
                NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
                object : ConnectivityManager.NetworkCallback() {
                    override fun onAvailable(network: Network) = core.onConnectivityChanged(true)
                },
            )
        } catch (_: Exception) {
            // no ACCESS_NETWORK_STATE: the flush interval and app-background triggers still work
        }
    }
}
