package com.loyaltte.sdk

/**
 * Receives the debug log. Off by default; see [LoyaltteConfig.debug]. Messages never contain keys, sessions, signatures,
 * tokens or personal data.
 */
fun interface LoyaltteLogger {
    /**
     * One log line.
     *
     * @param level an `android.util.Log` priority (for example `Log.DEBUG`).
     * @param message the line.
     */
    fun log(level: Int, message: String)
}

/**
 * How to start the SDK, passed to [Loyaltte.init].
 *
 * @property publishableKey the `lak_...` key from Settings > App push ("Publishable (for apps and websites)"). It is
 *   safe to ship in the app. Never put a secret key (`lyt_live_...`) or the identify secret here.
 * @property baseUrl your Loyaltte API address, without `/api/v1`. Must be https; plain http is accepted only for
 *   10.0.2.2 / localhost / 127.0.0.1 in a debuggable build (the emulator reaching your machine).
 * @property debug log what the SDK does to Logcat (tag "Loyaltte") or to `logger`. Off by default.
 * @property logger receives the debug log instead of Logcat.
 * @property listener errors and paused states; can also be set later with [Loyaltte.setListener].
 */
data class LoyaltteConfig @JvmOverloads constructor(
    val publishableKey: String,
    val baseUrl: String = "https://api.loyaltte.com",
    val debug: Boolean = false,
    val logger: LoyaltteLogger? = null,
    val listener: LoyaltteListener? = null,
) {
    // The key must never end up in a log line or a crash report by accident.
    /**
     * The key is deliberately left out, so it can never end up in a log line or a crash report.
     */
    override fun toString(): String = "LoyaltteConfig(baseUrl=$baseUrl, debug=$debug)"
}
