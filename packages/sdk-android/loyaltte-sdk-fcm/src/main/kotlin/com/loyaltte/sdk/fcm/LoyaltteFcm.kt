package com.loyaltte.sdk.fcm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.RemoteMessage
import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.LoyaltteNotification
import com.loyaltte.sdk.PushProvider

/**
 * The Firebase side of Loyaltte push, kept out of the core SDK so apps without Firebase don't carry it.
 *
 * Either add [LoyaltteMessagingService] to your manifest, or, if you already have a FirebaseMessagingService,
 * call [onNewToken] and [onMessageReceived] from it.
 */
object LoyaltteFcm {
    /**
     * The notification channel Loyaltte pushes are shown in on Android 8 and later ("Offers and updates").
     */
    const val CHANNEL_ID = "loyaltte_default"
    internal const val EXTRA_PREFIX = "lyt.data."
    internal const val EXTRA_ACTION = "lyt.action"

    /**
     * Call from `FirebaseMessagingService.onNewToken`: gives Loyaltte the new token.
     *
     * @param token the new FCM token.
     */
    @JvmStatic
    fun onNewToken(token: String) = Loyaltte.setPushToken(token, PushProvider.FCM)

    /**
     * Hands Loyaltte the token you already have, for example `FirebaseMessaging.getInstance().token` at start-up.
     *
     * @param token the FCM token, or `null` to forget it.
     */
    @JvmStatic
    fun registerToken(token: String?) = Loyaltte.setPushToken(token, PushProvider.FCM)

    /**
     * Call from `FirebaseMessagingService.onMessageReceived`. Records a `delivered` receipt and, when the app is in the
     * foreground (FCM shows nothing itself then), draws the notification with its buttons. A tap goes through
     * [LoyaltteOpenActivity] (records `opened`, then opens the deep link or your app); a swipe records `dismissed`.
     *
     * @param context the service.
     * @param message the message FCM delivered.
     * @param show set `false` to record the receipt but draw nothing yourself.
     * @return `true` when it was a Loyaltte push (so you can skip your own handling), `false` otherwise.
     */
    @JvmStatic
    @JvmOverloads
    fun onMessageReceived(context: Context, message: RemoteMessage, show: Boolean = true): Boolean {
        val data = message.data
        val n = try { Loyaltte.handlePush(data) } catch (_: com.loyaltte.sdk.LoyaltteException) { null } ?: return false
        val title = message.notification?.title
        val body = message.notification?.body
        if (show && !n.silent && (title != null || body != null)) show(context, n, data, title ?: "", body ?: "")
        return true
    }

    /**
     * When the app was in the background, FCM drew the notification itself, and a tap opens your launcher activity with the
     * push's data as intent extras. Call this with that intent in `onCreate` and `onNewIntent`: it records `opened` once.
     *
     * @param context the activity.
     * @param intent the launch intent.
     * @return the deep link, only if it is `https` or one of your own app's links; otherwise `null`.
     */
    @JvmStatic
    fun handleIntent(context: Context, intent: Intent?): String? {
        val data = HashMap<String, String>()
        try {
            val extras = intent?.extras ?: return null
            for (k in extras.keySet()) extras.getString(k)?.let { data[k] = it }
        } catch (_: Exception) {
            return null // a crafted extra from another app must never crash the host at launch
        }
        if (!Loyaltte.isLoyaltteMessage(data)) return null
        val link = Loyaltte.handleNotificationOpen(data, null)
        intent?.removeExtra("lyt_mid") // so a rotation doesn't count a second open
        // The link is untrusted input (any app can start your launcher with these extras): only https or your own scheme.
        return link?.takeIf { safeLinkIntent(context, it) != null }
    }

    /**
     * The only way a push or an intent can send the user somewhere: an https page, or a link one of THIS app's
     * activities handles. Never an implicit intent for another app (tel:, sms:, market:, content:...).
     */
    internal fun safeLinkIntent(context: Context, link: String): Intent? {
        val uri = try { Uri.parse(link) } catch (_: Exception) { return null }
        val own = Intent(Intent.ACTION_VIEW, uri).setPackage(context.packageName)
        if (own.resolveActivity(context.packageManager) != null) return own
        if (uri.scheme.equals("https", ignoreCase = true) && !uri.host.isNullOrEmpty()) return Intent(Intent.ACTION_VIEW, uri)
        return null
    }

    private fun show(context: Context, n: LoyaltteNotification, payload: Map<String, String>, title: String, body: String) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Offers and updates", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val id = n.messageId.hashCode()
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        fun open(action: String?, code: Int): PendingIntent {
            val i = Intent(context, LoyaltteOpenActivity::class.java).apply {
                payload.forEach { (k, v) -> putExtra(EXTRA_PREFIX + k, v) }
                action?.let { putExtra(EXTRA_ACTION, it) }
                // a distinct data URI per action so the PendingIntents don't collapse into one
                this.data = Uri.parse("loyaltte://open/${n.messageId}/${action ?: "tap"}")
            }
            return PendingIntent.getActivity(context, id + code, i, flags)
        }
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(open(null, 0))
            .setDeleteIntent(
                PendingIntent.getBroadcast(
                    context, id,
                    Intent(context, LoyaltteDismissReceiver::class.java).apply {
                        this.data = Uri.parse("loyaltte://dismiss/${n.messageId}")
                        payload.forEach { (k, v) -> putExtra(EXTRA_PREFIX + k, v) }
                    },
                    flags,
                ),
            )
        n.buttons.take(3).forEachIndexed { i, b -> builder.addAction(0, b.label, open(b.id, i + 1)) }
        try {
            nm.notify(n.messageId, 0, builder.build())
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS not granted: nothing to show
        }
    }

    internal fun dataFrom(extras: Bundle?): Map<String, String> {
        val out = HashMap<String, String>()
        extras?.keySet()?.forEach { k -> if (k.startsWith(EXTRA_PREFIX)) extras.getString(k)?.let { out[k.removePrefix(EXTRA_PREFIX)] = it } }
        return out
    }
}
