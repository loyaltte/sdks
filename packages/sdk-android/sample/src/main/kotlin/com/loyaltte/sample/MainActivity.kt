package com.loyaltte.sample

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import com.loyaltte.sdk.Inbox
import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.Member
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * The whole sample: init (SampleApp), sign in through a fake "brand server" (debug only), track events, the member
 * card and inbox, and a simulated push receipt. Plain Views, so the sample needs no UI library.
 */
class MainActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val ink = Color.parseColor("#14212B")
    private val teal = Color.parseColor("#0F766E")
    private val muted = Color.parseColor("#64748B")

    private lateinit var cardBox: LinearLayout
    private lateinit var inboxBox: LinearLayout
    private lateinit var logView: TextView
    private lateinit var statusView: TextView

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#F4F6F8")
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(20), dp(16), dp(24)) }
        setContentView(ScrollView(this).apply { setBackgroundColor(Color.parseColor("#F4F6F8")); addView(root) })

        root.addView(text("Loyaltte SDK sample", 22f, ink, bold = true))
        statusView = text("", 12f, muted).also { root.addView(it) }
        cardBox = column().also { root.addView(it, lp(top = 14)) }

        val row1 = row().also { root.addView(it, lp(top = 12)) }
        row1.addView(button("Sign in as Asha", primary = true) { signIn() }, weight())
        row1.addView(button("Sign out") { run { Loyaltte.signOut(); log("signed out"); refresh() } }, weight())
        val row2 = row().also { root.addView(it, lp(top = 8)) }
        row2.addView(button("Track events") { trackEvents() }, weight())
        row2.addView(button("Simulate push") { simulatePush() }, weight())
        val row3 = row().also { root.addView(it, lp(top = 8)) }
        row3.addView(button("Opt out / in") { toggleOptOut() }, weight())
        row3.addView(button("Refresh") { refresh() }, weight())

        root.addView(text("Inbox", 16f, ink, bold = true), lp(top = 18))
        inboxBox = column().also { root.addView(it, lp(top = 6)) }
        root.addView(text("What the SDK is doing", 16f, ink, bold = true), lp(top = 18))
        logView = text("", 12f, ink).apply { typeface = Typeface.MONOSPACE; background = round(Color.WHITE, 12); setPadding(dp(12), dp(10), dp(12), dp(10)) }
            .also { root.addView(it, lp(top = 6)) }

        SampleLog.onChange = { runOnUiThread { logView.text = SampleLog.text() } }
        logView.text = SampleLog.text()
        refresh()
    }

    override fun onDestroy() {
        SampleLog.onChange = null
        scope.cancel()
        super.onDestroy()
    }

    // --- actions ---------------------------------------------------------------------------------
    private fun run(block: suspend () -> Unit) {
        scope.launch {
            try { block() } catch (e: LoyaltteException) { log("${e.code}: ${e.message}") }
        }
    }

    private fun signIn() = run {
        if (!BrandServer.available) { log("Release build: call your own server for the signature."); return@run }
        // 1. your app asks YOUR server to sign this customer in for this install
        val signed = BrandServer.signIn(BuildConfig.LOYALTTE_CUSTOMER_ID, Loyaltte.installId)
        // 2. the SDK passes the signature on; Loyaltte checks it
        val r = Loyaltte.identify(signed.customerId, signed.signature, signed.timestamp)
        log(if (r.signedIn) "signed in as ${r.firstName}" else "not a member")
        refresh()
    }

    private fun trackEvents() = run {
        Loyaltte.track("product_viewed", mapOf("sku" to "K-1", "price" to 499, "email" to "asha@example.com"))
        Loyaltte.track("cart_added", mapOf("sku" to "K-1", "qty" to 2))
        log("tracked 2 events (the email key is dropped on the phone)")
        Loyaltte.flush()
        log("flushed")
    }

    private fun simulatePush() = run {
        // What a Loyaltte push carries in its data (FCM `data`). A real app gets this in onMessageReceived.
        val data = mapOf(
            "lyt_mid" to "mockmsg000001",
            "lyt_link" to "kaveri://rewards",
            "lyt_buttons" to """[{"id":"b1","label":"See rewards","deepLink":"kaveri://rewards"}]""",
        )
        Loyaltte.handlePush(data)
        val link = Loyaltte.handleNotificationOpen(data, "b1")
        Loyaltte.handleNotificationDismissed(data)
        log("receipts queued: delivered, opened (-> $link), dismissed")
        Loyaltte.flush()
        log("receipts sent")
    }

    private fun toggleOptOut() = run {
        if (Loyaltte.isOptedOut) { Loyaltte.optIn(); log("opted in") } else { Loyaltte.optOut(); log("opted out: events stop, pushes stop") }
        refresh()
    }

    private fun refresh() = run {
        statusView.text = "SDK ${Loyaltte.SDK_VERSION}  ·  install ${Loyaltte.installId.take(13)}…  ·  " +
            (if (Loyaltte.isSignedIn) "signed in" else "signed out") + if (Loyaltte.isOptedOut) "  ·  opted out" else ""
        if (!Loyaltte.isSignedIn) { drawCard(null); drawInbox(null); return@run }
        drawCard(Loyaltte.member())
        drawInbox(Loyaltte.inbox())
    }

    private fun log(line: String) = SampleLog.add(line)

    // --- views -----------------------------------------------------------------------------------
    private fun drawCard(m: Member?) {
        cardBox.removeAllViews()
        cardBox.background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.parseColor("#0F766E"), Color.parseColor("#134E4A"))).apply { cornerRadius = dp(20).toFloat() }
        cardBox.setPadding(dp(20), dp(18), dp(20), dp(18))
        if (m == null) {
            cardBox.addView(text("Member card", 13f, Color.parseColor("#99F6E4")))
            cardBox.addView(text("Sign in to see your points", 18f, Color.WHITE, bold = true), lp(top = 4))
            return
        }
        val top = row().also { cardBox.addView(it) }
        top.addView(text("Hi ${m.firstName ?: "there"}", 16f, Color.WHITE, bold = true), weight())
        top.addView(text(m.tier?.name ?: "", 12f, Color.parseColor("#134E4A"), bold = true).apply {
            background = round(Color.parseColor("#FDE68A"), 12); setPadding(dp(10), dp(3), dp(10), dp(3))
        })
        cardBox.addView(text("%,d".format(m.pointsBalance), 44f, Color.WHITE, bold = true), lp(top = 6))
        cardBox.addView(text("points  ·  worth ${m.currency} ${m.pointsValue ?: "-"}" + (m.pointsExpiringSoon?.let { "  ·  $it expire soon" } ?: ""), 13f, Color.parseColor("#CCFBF1")))
        m.qrPayload?.let { payload ->
            val qr = ImageView(this).apply { setImageBitmap(qrBitmap(payload)); background = round(Color.WHITE, 14); setPadding(dp(10), dp(10), dp(10), dp(10)) }
            cardBox.addView(qr, LinearLayout.LayoutParams(dp(150), dp(150)).apply { topMargin = dp(14) })
        }
        m.memberCode?.let { cardBox.addView(text(it, 20f, Color.WHITE, bold = true).apply { typeface = Typeface.MONOSPACE; letterSpacing = 0.08f }, lp(top = 10)) }
        cardBox.addView(text("Show the QR or read out the code at the till", 12f, Color.parseColor("#99F6E4")), lp(top = 2))
    }

    private fun drawInbox(inbox: Inbox?) {
        inboxBox.removeAllViews()
        if (inbox == null || inbox.messages.isEmpty()) {
            inboxBox.addView(text(if (inbox == null) "Signed out" else "No messages", 13f, muted)); return
        }
        for (msg in inbox.messages) {
            val item = column().apply { background = round(Color.WHITE, 14); setPadding(dp(14), dp(10), dp(14), dp(10)) }
            val head = row()
            head.addView(text(msg.title, 14f, ink, bold = !msg.read), weight())
            if (!msg.read) head.addView(View(this).apply { background = round(teal, 10) }, LinearLayout.LayoutParams(dp(9), dp(9)))
            item.addView(head)
            item.addView(text(msg.body, 13f, muted))
            item.setOnClickListener { run { if (!msg.read) { Loyaltte.markRead(listOf(msg.id)); log("marked read"); refresh() } } }
            inboxBox.addView(item, lp(top = 6))
        }
    }

    private fun qrBitmap(payload: String): Bitmap {
        val m = QRCodeWriter().encode(payload, BarcodeFormat.QR_CODE, 0, 0)
        val scale = 6
        val bmp = Bitmap.createBitmap(m.width * scale, m.height * scale, Bitmap.Config.ARGB_8888)
        for (x in 0 until bmp.width) for (y in 0 until bmp.height) bmp.setPixel(x, y, if (m.get(x / scale, y / scale)) ink else Color.WHITE)
        return bmp
    }

    private fun text(s: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = s; textSize = size; setTextColor(color); if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    private fun button(label: String, primary: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        text = label; isAllCaps = false; textSize = 14f
        setTextColor(if (primary) Color.WHITE else ink)
        background = round(if (primary) teal else Color.WHITE, 12)
        stateListAnimator = null
        setOnClickListener { onClick() }
    }

    private fun round(color: Int, radius: Int) = GradientDrawable().apply { setColor(color); cornerRadius = dp(radius).toFloat() }
    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun row() = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    private fun weight() = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6); marginStart = dp(0) }
    private fun lp(top: Int = 0) = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(top) }
}
