package com.loyaltte.sdk.flutter

import com.loyaltte.sdk.LoyaltteException

/** Codes shared with the iOS bridge and the Dart `LoyaltteErrorCode`. */
internal object Codes {
    const val INVALID_CONFIGURATION = "INVALID_CONFIGURATION"
    const val UNSUPPORTED = "UNSUPPORTED"
    const val UNKNOWN = "UNKNOWN"
}

/** Maps a core exception to the error a Dart call receives: the core's own code, status and server code travel along. */
internal fun LoyaltteException.toFlutterError(): FlutterError = FlutterError(
    code.name,
    message ?: code.name,
    mapOf("nativeCode" to code.name, "status" to status, "serverCode" to serverCode),
)

internal fun LoyaltteException.toWireError(): WireError = WireError(
    code = code.name,
    message = message ?: code.name,
    nativeCode = code.name,
    status = status?.toLong(),
    serverCode = serverCode,
)

/** Runs a core call and turns whatever it throws into a [FlutterError] (never leaks a stack trace or a raw message). */
internal inline fun <T> guarded(block: () -> T): T = try {
    block()
} catch (e: kotlinx.coroutines.CancellationException) {
    throw e
} catch (e: FlutterError) {
    throw e
} catch (e: LoyaltteException) {
    throw e.toFlutterError()
} catch (e: IllegalArgumentException) {
    throw FlutterError(Codes.INVALID_CONFIGURATION, e.message ?: "Invalid configuration.", mapOf("nativeCode" to "IllegalArgumentException"))
} catch (e: Throwable) {
    throw FlutterError(Codes.UNKNOWN, "Unexpected ${e.javaClass.simpleName}.", mapOf("nativeCode" to e.javaClass.simpleName))
}
