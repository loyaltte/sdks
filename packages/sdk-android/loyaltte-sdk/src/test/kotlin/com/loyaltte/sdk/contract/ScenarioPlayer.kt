package com.loyaltte.sdk.contract

import com.loyaltte.sdk.BrandSigner
import com.loyaltte.sdk.ErrorCode
import com.loyaltte.sdk.FakeClock
import com.loyaltte.sdk.FakeDevice
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.PushPermission
import com.loyaltte.sdk.PushProvider
import com.loyaltte.sdk.internal.CoreOptions
import com.loyaltte.sdk.internal.FileEventStore
import com.loyaltte.sdk.internal.FileKeyValueStore
import com.loyaltte.sdk.internal.HttpUrlConnectionTransport
import com.loyaltte.sdk.internal.Log
import com.loyaltte.sdk.internal.LoyaltteCore
import com.loyaltte.sdk.internal.MemorySecretStore
import java.io.File
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject

/**
 * Plays the JSON files in contract/scenarios against the mock with the real core, real HTTP and real files:
 * the neutral verbs (init, track, flush, register_push, identify, sign_out, network, advance_time, restart_app,
 * mock, call) map to the SDK's own calls; the expectations compare the SDK and the mock's own record.
 *
 * Test hooks the contract asks of an SDK: a failing transport (the network switch), a clock that can be told to
 * advance, a restart over the same storage, and the queue length and last waits: all in [LoyaltteCore].
 */
class ScenarioPlayer(private val dir: File) {
    private val clock = FakeClock(System.currentTimeMillis())
    private val device = FakeDevice()
    private val secrets = MemorySecretStore() // the keystore is covered on the emulator
    private lateinit var core: LoyaltteCore
    private var sdkVersion = "1.0.0"
    private var lastCallError: LoyaltteException? = null

    private fun boot() {
        core = LoyaltteCore(
            CoreOptions(MockServer.KEY, MockServer.baseUrl, sdkVersion, autoFlush = false),
            HttpUrlConnectionTransport(), clock, Random(5),
            FileKeyValueStore(File(dir, "state.json")), secrets, FileEventStore(File(dir, "events.log")), device,
            CoroutineScope(SupervisorJob() + Dispatchers.Default), java.util.concurrent.Executors.newSingleThreadExecutor { r -> Thread(r).apply { isDaemon = true } }.asCoroutineDispatcher(), Log.OFF,
        )
    }

    fun play(scenario: JSONObject): List<String> = runBlocking {
        val problems = ArrayList<String>()
        MockServer.control("reset")
        val steps = scenario.getJSONArray("steps")
        for (i in 0 until steps.length()) {
            val step = steps.getJSONObject(i)
            val verb = step.keys().next()
            val args = step.getJSONObject(verb)
            when (verb) {
                "init" -> {
                    sdkVersion = args.getString("sdk").substringAfter('/') // the platform is always android here
                    args.optJSONObject("config")?.let { MockServer.control("config", it.toString()) }
                    boot(); core.start(); core.idle()
                }
                "network" -> {
                    val online = args.getString("state") == "online"
                    device.online = online
                    core.onConnectivityChanged(online); core.idle()
                }
                "track" -> {
                    repeat(args.optInt("count", 1)) {
                        val props = args.optJSONObject("properties")?.let { p -> p.keys().asSequence().associateWith { k -> p.get(k) } } ?: emptyMap()
                        core.track(args.getString("name"), props)
                    }
                    core.idle()
                }
                "flush" -> core.flush()
                "register_push" -> {
                    device.permission = when (args.optString("permission")) { "granted" -> PushPermission.GRANTED; "denied" -> PushPermission.DENIED; else -> PushPermission.NOT_DETERMINED }
                    core.setPushToken(args.getString("token"), PushProvider.FCM); core.idle()
                }
                "identify" -> {
                    // the scenario player is the brand's server: it signs with the mock's identify secret
                    val customer = args.getString("customer")
                    val ts = System.currentTimeMillis() / 1000
                    require(args.optString("bind", "install") == "install")
                    core.identify(customer, BrandSigner.installBound(MockServer.IDENTIFY_SECRET, customer, ts, core.installId), ts)
                }
                "sign_out" -> core.signOut()
                "advance_time" -> clock.advance(args.getLong("seconds") * 1000)
                "restart_app" -> { core.idle(); boot(); core.start(); core.idle() }
                "mock" -> MockServer.control(args.getString("path"), args.optJSONObject("body")?.toString() ?: "{}")
                "call" -> try {
                    when (args.getString("name")) {
                        "getInbox" -> core.inbox(null)
                        "getMember" -> core.member()
                        else -> error("unknown call ${args.getString("name")}")
                    }
                } catch (e: LoyaltteException) { lastCallError = e }
                else -> problems.add("unknown verb $verb")
            }
        }
        core.idle()
        problems.addAll(check(scenario.optJSONObject("expect") ?: JSONObject()))
        problems
    }

    private suspend fun check(expect: JSONObject): List<String> {
        val problems = ArrayList<String>()
        val state = JSONObject(MockServer.control("state"))
        val requests = JSONArray(MockServer.control("requests").let { r -> if (r.trim().startsWith("[")) r else JSONObject(r).getJSONArray("requests").toString() })
        fun opRequests(op: String) = (0 until requests.length()).map { requests.getJSONObject(it) }.filter { it.optString("operationId") == op }

        expect.optJSONObject("mock")?.let { m ->
            m.optJSONObject("events")?.let { e ->
                val events = state.getJSONArray("events")
                if (e.has("count") && events.length() != e.getInt("count")) problems.add("events stored: expected ${e.getInt("count")}, got ${events.length()}")
                if (e.optBoolean("ids_unique")) {
                    val ids = (0 until events.length()).map { events.getJSONObject(it).getString("id") }
                    if (ids.toSet().size != ids.size) problems.add("event ids are not unique")
                }
            }
            m.optJSONObject("requests")?.let { rq ->
                for (op in rq.keys()) {
                    val want = rq.getJSONObject(op)
                    val got = opRequests(op)
                    if (want.has("count") && got.size != want.getInt("count")) problems.add("$op calls: expected ${want.getInt("count")}, got ${got.size}")
                    if (want.has("batch_sizes")) {
                        val sizes = got.map { it.getJSONObject("body").getJSONArray("events").length() }
                        val wanted = (0 until want.getJSONArray("batch_sizes").length()).map { want.getJSONArray("batch_sizes").getInt(it) }
                        if (sizes != wanted) problems.add("$op batch sizes: expected $wanted, got $sizes")
                    }
                }
            }
            m.optJSONObject("request_headers")?.let { h ->
                for (r in (0 until requests.length()).map { requests.getJSONObject(it) }) {
                    if (h.has("sdk") && !Regex(h.getString("sdk")).containsMatchIn(r.optString("sdk"))) problems.add("${r.optString("operationId")}: sdk header ${r.optString("sdk")} !~ ${h.getString("sdk")}")
                    if (h.has("key") && r.optString("key") != h.getString("key")) problems.add("${r.optString("operationId")}: key header ${r.optString("key")}")
                }
            }
        }
        expect.optJSONObject("sdk")?.let { s ->
            if (s.has("queue_length") && core.queueLength() != s.getInt("queue_length")) problems.add("queue_length: expected ${s.getInt("queue_length")}, got ${core.queueLength()}")
            if (s.has("dropped_oldest") && core.droppedOldest() != s.getInt("dropped_oldest")) problems.add("dropped_oldest: expected ${s.getInt("dropped_oldest")}, got ${core.droppedOldest()}")
            if (s.has("waits_ms")) {
                val want = s.getJSONArray("waits_ms"); val got = core.waitsMs.toList()
                if (got.size != want.length()) problems.add("waits: expected ${want.length()}, got $got")
                else for (i in 0 until want.length()) {
                    val w = want.getJSONObject(i)
                    if (got[i] < w.getLong("min") || got[i] > w.getLong("max")) problems.add("wait #$i ${got[i]}ms not in ${w.getLong("min")}..${w.getLong("max")}")
                }
            }
            if (s.optString("session") == "absent" && core.hasSession()) problems.add("a session is still held")
            if (s.optString("session") == "present" && !core.hasSession()) problems.add("no session held")
            if (s.has("error") && lastCallError?.code?.name != s.getString("error")) problems.add("error: expected ${s.getString("error")}, got ${lastCallError?.code}")
            if (s.has("supported") && core.config.supported != s.getBoolean("supported")) problems.add("supported: expected ${s.getBoolean("supported")}, got ${core.config.supported}")
            if (s.has("min_supported_version") && core.config.minSupportedVersion != s.getString("min_supported_version")) problems.add("min_supported_version: ${core.config.minSupportedVersion}")
        }
        return problems
    }
}
