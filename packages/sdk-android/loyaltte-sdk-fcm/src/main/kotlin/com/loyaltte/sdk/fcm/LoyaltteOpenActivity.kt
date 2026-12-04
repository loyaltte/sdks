package com.loyaltte.sdk.fcm

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import com.loyaltte.sdk.Loyaltte

/** A tap on a Loyaltte notification (or a button): records `opened`, then goes to the deep link, or opens the app. */
class LoyaltteOpenActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handle(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent?) {
        val data = LoyaltteFcm.dataFrom(intent?.extras)
        val action = intent?.getStringExtra(LoyaltteFcm.EXTRA_ACTION)
        val link = try { Loyaltte.handleNotificationOpen(data, action) } catch (_: com.loyaltte.sdk.LoyaltteException) { null }
        val linkIntent = link?.let { LoyaltteFcm.safeLinkIntent(this, it) }
        if (linkIntent != null) {
            // external (https) links get no push data; the app's own targets get it as plain extras
            if (linkIntent.`package` == packageName) data.forEach { (k, v) -> linkIntent.putExtra(k, v) }
            startActivity(linkIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } else {
            // no usable link: open the app itself, without the open receipt data (it is already recorded)
            packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
        finish()
    }
}
