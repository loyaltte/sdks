package com.loyaltte.sdk.internal

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.delay

/** Time, as the SDK sees it. Tests drive their own. */
internal interface Clock {
    fun nowMillis(): Long

    /** A wait the SDK needs (retry backoff). */
    suspend fun sleep(ms: Long)

    /** A timer that should only fire when the time really passes (the flush interval). */
    suspend fun awaitTimer(ms: Long)
}

internal object RealClock : Clock {
    override fun nowMillis(): Long = System.currentTimeMillis()
    override suspend fun sleep(ms: Long) = delay(ms)
    override suspend fun awaitTimer(ms: Long) = delay(ms)
}

/** Debug logger. Off unless switched on; callers never pass secrets, and nothing here prints bodies. */
internal class Log(
    private val enabled: Boolean,
    private val sink: (level: Int, message: String) -> Unit,
) {
    fun d(message: () -> String) {
        if (enabled) sink(3, message())
    }

    fun w(message: () -> String) {
        if (enabled) sink(5, message())
    }

    companion object {
        val OFF = Log(false) { _, _ -> }
    }
}

internal object Iso {
    private fun fmt() = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("UTC")
    }

    fun format(millis: Long): String = fmt().format(Date(millis))
}
