package com.loyaltte.sdk

import com.loyaltte.sdk.internal.Clock
import com.loyaltte.sdk.internal.CoreOptions
import com.loyaltte.sdk.internal.DeviceInfo
import com.loyaltte.sdk.internal.EventStore
import com.loyaltte.sdk.internal.HttpRequest
import com.loyaltte.sdk.internal.HttpResponse
import com.loyaltte.sdk.internal.KeyValueStore
import com.loyaltte.sdk.internal.Log
import com.loyaltte.sdk.internal.LoyaltteCore
import com.loyaltte.sdk.internal.MemoryEventStore
import com.loyaltte.sdk.internal.MemoryKeyValueStore
import com.loyaltte.sdk.internal.MemorySecretStore
import com.loyaltte.sdk.internal.SecretStore
import com.loyaltte.sdk.internal.Transport
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import org.json.JSONObject

/** Time the test moves itself. A backoff sleep advances it at once (and is recorded by the core). */
internal class FakeClock(var now: Long = 1_800_000_000_000L) : Clock {
    val timers = CopyOnWriteArrayList<Long>()
    override fun nowMillis() = now
    override suspend fun sleep(ms: Long) { now += ms }
    override suspend fun awaitTimer(ms: Long) { timers.add(ms); kotlinx.coroutines.awaitCancellation() }
    fun advance(ms: Long) { now += ms }
}

internal class FakeDevice : DeviceInfo {
    @Volatile var online = true
    @Volatile var permission = PushPermission.GRANTED
    override val appVersion = "3.2.0"
    override val osVersion = "14"
    override val locale = "en-IN"
    override fun pushPermission() = permission
    override fun isOnline() = online
}

/** A scripted server: answers come from a function; every request is recorded. */
internal class ScriptedTransport(var handler: (HttpRequest) -> HttpResponse) : Transport {
    val requests = CopyOnWriteArrayList<HttpRequest>()
    override suspend fun send(request: HttpRequest): HttpResponse {
        requests.add(request)
        return handler(request)
    }

    fun to(path: String) = requests.filter { it.url.endsWith("/api/v1/sdk/$path") }
    fun bodies(path: String) = to(path).map { JSONObject(it.body ?: "{}") }
}

internal fun reply(status: Int, body: String = "{}", headers: Map<String, String> = emptyMap()) = HttpResponse(status, headers, body)
internal fun fail(): Nothing = throw IOException("connection reset")

internal class Harness(
    val transport: ScriptedTransport,
    val clock: FakeClock = FakeClock(),
    val device: FakeDevice = FakeDevice(),
    val kv: KeyValueStore = MemoryKeyValueStore(),
    val secrets: SecretStore = MemorySecretStore(),
    val events: EventStore = MemoryEventStore(),
    val random: Random = Random(42),
    autoFlush: Boolean = false,
    sdkVersion: String = "1.2.0",
) {
    val callbacks = CopyOnWriteArrayList<String>()
    val core = LoyaltteCore(
        CoreOptions("lak_test_key_0000000001", "https://api.example.test", sdkVersion, autoFlush = autoFlush),
        transport, clock, random, kv, secrets, events, device,
        CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), Dispatchers.Unconfined, Log.OFF,
    ).also {
        it.listener = object : LoyaltteListener {
            override fun onError(error: LoyaltteException) { callbacks.add("error:${error.code}") }
            override fun onPaused(reason: PausedReason, paused: Boolean) { callbacks.add("paused:$reason:$paused") }
            override fun onSessionEnded() { callbacks.add("session_ended") }
            override fun onUnsupportedVersion(minSupportedVersion: String?) { callbacks.add("unsupported:$minSupportedVersion") }
        }
    }
}

/** The brand's server in a test: signs a customer in. The SDK never does this. */
object BrandSigner {
    fun hmac(secret: String, text: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    fun installBound(secret: String, customer: String, timestamp: Long, installId: String) =
        hmac(secret, "$customer:$timestamp:$installId")
}

internal fun resource(path: String): String =
    (Harness::class.java.classLoader!!.getResourceAsStream(path) ?: error("missing contract file $path")).bufferedReader().readText()
