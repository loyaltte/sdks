package com.loyaltte.sdk.fcm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.loyaltte.sdk.Loyaltte

/** The notification was swiped away: records `dismissed`. */
class LoyaltteDismissReceiver : BroadcastReceiver() {
    /**
     * Records the `dismissed` receipt when the notification is swiped away.
     *
     * @param context the receiver's context.
     * @param intent the delete intent that carries the push's data.
     */
    override fun onReceive(context: Context, intent: Intent) {
        try { Loyaltte.handleNotificationDismissed(LoyaltteFcm.dataFrom(intent.extras)) } catch (_: com.loyaltte.sdk.LoyaltteException) {}
    }
}
