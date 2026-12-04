package com.loyaltte.sdk

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * On a real (emulated) Android: the real Keystore, files, HttpURLConnection, ConnectivityManager and lifecycle
 * hooks, against the mock server on the host. Start the mock first:
 *   node packages/sdk-spec/mock/server.mjs --port 4011
 */
class SmokeTest {
    private val base = "http://10.0.2.2:4011"
    private val key = "lak_mock_publishable_key_0001"
    private val identifySecret = "lps_mock_identify_secret_0001"

    private fun control(path: String, method: String = "POST"): String {
        val c = URL("$base/__mock/$path").openConnection() as HttpURLConnection
        c.requestMethod = method
        if (method == "POST") { c.doOutput = true; c.setRequestProperty("content-type", "application/json"); c.outputStream.use { it.write("{}".toByteArray()) } }
        return c.inputStream.bufferedReader().readText()
    }

    private fun sign(customer: String, ts: Long, install: String): String {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(identifySecret.toByteArray(), "HmacSHA256")) }
        return mac.doFinal("$customer:$ts:$install".toByteArray()).joinToString("") { "%02x".format(it) }
    }

    @Test fun endToEndOnTheEmulator() = runBlocking {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        control("reset")
        File(ctx.noBackupFilesDir, "loyaltte").deleteRecursively()
        val errors = ArrayList<String>()

        Loyaltte.init(ctx, LoyaltteConfig(key, base, debug = true, listener = object : LoyaltteListener {
            override fun onError(error: LoyaltteException) { errors.add(error.code.toString()) }
        }))
        assertTrue(Loyaltte.installId.matches(Regex("^inst_[0-9a-f]{32}$")))

        // push token (FCM) and the install secret
        Loyaltte.setPushToken("fcm-token-smoke-0123456789-abcdefghijklmnop", PushProvider.FCM)
        // sign in: the "brand server" (this test) signs; the SDK passes it on
        val ts = System.currentTimeMillis() / 1000
        val id = Loyaltte.identify("9876500001", sign("9876500001", ts, Loyaltte.installId), ts)
        assertTrue(id.signedIn); assertEquals("Asha", id.firstName); assertTrue(Loyaltte.isSignedIn)

        // events (an email key is dropped on the phone), then the card, inbox, consent
        Loyaltte.track("product_viewed", mapOf("sku" to "K-1", "email" to "asha@example.com"))
        Loyaltte.track("cart_added", mapOf("sku" to "K-1"))
        Loyaltte.flush()
        val m = Loyaltte.member()
        assertEquals(1240, m.pointsBalance); assertEquals("Gold", m.tier?.name); assertNotNull(m.memberCode); assertTrue(m.qrPayload!!.startsWith("LYT1."))
        val inbox = Loyaltte.inbox()
        assertEquals(2, inbox.messages.size)
        assertEquals(2, inbox.messages.size.also { Loyaltte.markAllRead() })
        assertEquals(0, Loyaltte.inbox().unread)
        // Android 13+: no notification permission yet, so Loyaltte knows this install can't be reached...
        assertEquals(false, Loyaltte.consent().push?.reachable)
        // ...until the user grants it and the app tells the SDK
        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(ctx.packageName, "android.permission.POST_NOTIFICATIONS")
        Loyaltte.refreshPushPermission(); Loyaltte.flush()
        val consent = Loyaltte.consent()
        assertEquals(true, consent.push?.reachable)
        assertEquals("opted_out", Loyaltte.setChannelConsent(mapOf("sms" to false)).channels.first { it.channel == "sms" }.status)

        // a push: delivered, opened with a button, dismissed
        val data = mapOf("lyt_mid" to "mockmsg000001", "lyt_link" to "app://home", "lyt_buttons" to """[{"id":"b1","label":"Go","deepLink":"app://go"}]""")
        assertEquals("mockmsg000001", Loyaltte.handlePush(data)?.messageId)
        assertEquals("app://go", Loyaltte.handleNotificationOpen(data, "b1"))
        Loyaltte.handleNotificationDismissed(data)
        Loyaltte.flush()

        // what the server saw
        val state = JSONObject(control("state", "GET"))
        assertEquals(2, state.getJSONArray("events").length())
        val ev = state.getJSONArray("events").toString()
        assertFalse("an email reached the server: $ev", ev.contains("asha@example.com"))
        assertEquals(1, state.getJSONArray("devices").length())
        assertTrue(state.getJSONArray("devices").getJSONObject(0).getBoolean("has_secret"))
        assertEquals(3, state.getJSONArray("receipts").length())
        val requests = JSONArray(control("requests", "GET"))
        val session = (0 until requests.length()).map { requests.getJSONObject(it) }.first { it.getString("operationId") == "getMember" }.getJSONObject("body").getString("session")
        for (i in 0 until requests.length()) {
            val r = requests.getJSONObject(i)
            assertEquals(key, r.getString("key")); assertEquals("android/${Loyaltte.SDK_VERSION}", r.getString("sdk"))
        }

        // storage: nothing secret in plain text on disk (the keystore encrypts the session and install secret)
        val dir = File(ctx.noBackupFilesDir, "loyaltte")
        val disk = dir.walkTopDown().filter { it.isFile }.joinToString("\n") { it.readText() }
        assertFalse("session in plain text", disk.contains(session))
        assertTrue(File(dir, "secrets.json").readText().contains("\"s.session\""))

        // sign out: the local session goes at once, the server is told
        Loyaltte.signOut()
        assertFalse(Loyaltte.isSignedIn)
        assertTrue(JSONArray(control("requests", "GET")).toString().contains("signOut"))
        try { Loyaltte.member(); throw AssertionError("member() after signOut must fail") } catch (e: LoyaltteException) { assertEquals(ErrorCode.NOT_SIGNED_IN, e.code) }

        // opt out stops collection
        Loyaltte.optOut(); assertTrue(Loyaltte.isOptedOut)
        Loyaltte.track("after_opt_out"); Loyaltte.flush()
        assertFalse(JSONObject(control("state", "GET")).getJSONArray("events").toString().contains("after_opt_out"))
        Loyaltte.optIn()
        assertTrue("unexpected errors: $errors", errors.none { it == "FORBIDDEN" || it == "UNKNOWN" })
    }

    @Test fun cleartextToARealHostIsRefused() {
        val ctx: Context = InstrumentationRegistry.getInstrumentation().targetContext
        try { Loyaltte.init(ctx, LoyaltteConfig(key, "http://example.com")); throw AssertionError("must refuse http") } catch (_: IllegalArgumentException) {}
        try { Loyaltte.init(ctx, LoyaltteConfig("lyt_live_secret", "https://api.loyaltte.com")); throw AssertionError("must refuse secret key") } catch (_: IllegalArgumentException) {}
    }
}
