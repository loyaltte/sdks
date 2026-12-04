package com.loyaltte.sdk.contract

import com.loyaltte.sdk.BrandSigner
import com.loyaltte.sdk.internal.HttpRequest
import com.loyaltte.sdk.internal.HttpUrlConnectionTransport
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.regex.Pattern
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject

/**
 * The wire vectors (the JSON files in contract/vectors), interpreted in Kotlin over the SDK's own HTTP transport. Port of
 * contract/run.mjs: same variables, functions and matchers, so a vector that passes there passes here.
 */
class VectorRunner(private val spec: JSONObject, private val baseUrl: String) {
    private val transport = HttpUrlConnectionTransport()
    private val operations = HashMap<String, Pair<String, String>>().also { ops ->
        val paths = spec.getJSONObject("paths")
        for (path in paths.keys()) {
            val item = paths.getJSONObject(path)
            for (method in item.keys()) ops[item.getJSONObject(method).getString("operationId")] = method.uppercase() to path
        }
    }

    class Result(val name: String, val problems: List<String>)

    fun run(vector: JSONObject): List<Result> {
        val vars = HashMap<String, Any?>().apply {
            put("key", MockServer.KEY); put("identify_secret", MockServer.IDENTIFY_SECRET)
            put("customer", MockServer.CUSTOMER); put("unknown_customer", MockServer.UNKNOWN_CUSTOMER)
            put("run", UUID.randomUUID().toString().take(8))
        }
        val results = ArrayList<Result>()
        val steps = vector.getJSONArray("steps")
        for (i in 0 until steps.length()) {
            val step = steps.getJSONObject(i)
            val name = step.optString("name").ifEmpty { step.optJSONObject("request")?.optString("operation") ?: "control" }
            try {
                results.add(Result(name, runStep(step, vars)))
            } catch (e: Exception) {
                results.add(Result(name, listOf("error: ${e.javaClass.simpleName}: ${e.message}")))
            }
        }
        return results
    }

    private fun runStep(step: JSONObject, vars: HashMap<String, Any?>): List<String> {
        step.optJSONObject("control")?.let { c ->
            MockServer.control(c.getString("path"), render(c.optJSONObject("body") ?: JSONObject(), vars).toString())
            return emptyList()
        }
        val request = step.getJSONObject("request")
        val expect = step.optJSONObject("expect") ?: JSONObject()
        step.optJSONObject("vars")?.let { v -> for (k in v.keys()) vars[k] = render(v.get(k), vars) }
        val (method, path) = if (request.has("operation")) operations[request.getString("operation")] ?: error("unknown operation ${request.getString("operation")}")
        else request.getString("method") to request.getString("path")
        if (!vars.containsKey("now")) vars["now"] = System.currentTimeMillis() / 1000
        val headers = LinkedHashMap<String, String>().apply { put("content-type", "application/json") }
        request.optJSONObject("headers")?.let { h ->
            val rendered = render(h, vars) as JSONObject
            for (k in rendered.keys()) if (!rendered.isNull(k)) headers[k] = rendered.get(k).toString() else headers.remove(k)
        }
        var body: Any? = if (request.has("body")) render(request.get("body"), vars) else null
        when (request.optString("auth", "header")) {
            "header" -> if (headers.keys.none { it.equals("X-Loyaltte-Key", true) }) headers["X-Loyaltte-Key"] = vars["key"].toString()
            "bearer" -> headers["Authorization"] = "Bearer ${vars["key"]}"
            "body" -> if (body is JSONObject) body = JSONObject().put("app_key", vars["key"]).also { n -> for (k in (body as JSONObject).keys()) n.put(k, (body as JSONObject).get(k)) }
        }
        val payload = if (method == "GET") null else if (request.has("raw")) request.getString("raw") else (body ?: JSONObject()).toString()
        val res = try {
            runBlocking { transport.send(HttpRequest(method, "$baseUrl$path", headers, payload)) }
        } catch (e: IOException) {
            return if (expect.optInt("status", 200) == 0) emptyList() else listOf("network error: ${e.message}")
        }
        val problems = ArrayList<String>()
        val wantStatus = expect.optInt("status", 200)
        if (res.status != wantStatus) problems.add("status: expected $wantStatus, got ${res.status} ${res.body.take(200)}")
        val json: Any? = if (res.body.isEmpty()) null else JSONObject.wrap(parse(res.body))
        if (expect.has("body")) problems.addAll(matches(render(expect.get("body"), vars), json, "$"))
        expect.optJSONObject("headers")?.let { eh ->
            for (h in eh.keys()) problems.addAll(matches(render(eh.get(h), vars), res.header(h), "header $h"))
        }
        step.optJSONObject("save")?.let { s ->
            for (variable in s.keys()) vars[variable] = (json as? JSONObject)?.let { dig(it, s.getString(variable)) }
        }
        return problems
    }

    private fun parse(text: String): Any = try { JSONObject(text) } catch (_: Exception) { JSONArray(text) }
    private fun dig(o: JSONObject, path: String): Any? = path.split(".").fold(o as Any?) { cur, k -> (cur as? JSONObject)?.opt(k)?.takeIf { it != JSONObject.NULL } }

    // --- templates -----------------------------------------------------------------------------
    private fun call(name: String, args: List<String>, vars: Map<String, Any?>): Any {
        val secret = vars["identify_secret"].toString()
        fun get(a: String) = (vars[a] ?: a).toString()
        return when (name) {
            "now" -> System.currentTimeMillis() / 1000 + (args.getOrNull(0)?.toLong() ?: 0)
            "uuid" -> UUID.randomUUID().toString()
            "iso_now" -> java.time.Instant.ofEpochMilli(System.currentTimeMillis() + (args.getOrNull(0)?.toLong() ?: 0) * 1000).toString()
            "sign" -> BrandSigner.hmac(secret, "${get(args[0])}:${args.getOrNull(1)?.let { get(it) } ?: vars["now"]}")
            "sign_bound" -> BrandSigner.hmac(secret, "${get(args[0])}:${args.getOrNull(2)?.let { get(it) } ?: vars["now"]}:${get(args[1])}")
            else -> error("unknown template function $name")
        }
    }

    private fun one(expr: String, vars: Map<String, Any?>): Any {
        val parts = expr.trim().split(":")
        return if (parts.size == 1 && vars.containsKey(parts[0])) vars[parts[0]]!! else call(parts[0], parts.drop(1), vars)
    }

    fun render(value: Any?, vars: Map<String, Any?>): Any? = when (value) {
        is JSONArray -> JSONArray().also { a -> for (i in 0 until value.length()) a.put(render(value.get(i), vars)) }
        is JSONObject -> if (value.has("\$repeat")) {
            val r = value.getJSONObject("\$repeat")
            JSONArray().also { a -> for (i in 0 until r.getInt("count")) a.put(render(r.get("item"), vars + ("i" to i.toString().padStart(4, '0')))) }
        } else JSONObject().also { o -> for (k in value.keys()) o.put(k, render(value.get(k), vars)) }
        is String -> {
            val whole = Regex("^\\{\\{([^}]+)\\}\\}$").find(value)
            if (whole != null) one(whole.groupValues[1], vars)
            else Regex("\\{\\{([^}]+)\\}\\}").replace(value) { one(it.groupValues[1], vars).toString() }
        }
        else -> value
    }

    // --- matching ------------------------------------------------------------------------------
    private val iso = Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}")
    private val uuid = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", RegexOption.IGNORE_CASE)

    private fun norm(v: Any?): Any? = if (v === JSONObject.NULL) null else v

    fun matches(expected0: Any?, actual0: Any?, path: String): List<String> {
        val expected = norm(expected0); val actual = norm(actual0)
        if (expected is String && expected.startsWith("$")) {
            val ok = when (expected) {
                "\$any" -> actual0 != null || actual0 === JSONObject.NULL
                "\$string" -> actual is String
                "\$nonempty" -> actual is String && actual.isNotEmpty()
                "\$int" -> actual is Int || actual is Long
                "\$bool" -> actual is Boolean
                "\$null" -> actual0 === JSONObject.NULL || (actual0 == null && false)
                "\$uuid" -> actual is String && uuid.matches(actual)
                "\$iso" -> actual is String && iso.containsMatchIn(actual)
                "\$absent" -> actual0 == null
                "\$object" -> actual is JSONObject
                "\$array" -> actual is JSONArray
                else -> error("unknown matcher $expected")
            }
            return if (ok) emptyList() else listOf("$path: expected $expected, got $actual0")
        }
        if (expected is JSONObject) {
            if (expected.has("\$regex")) return if (actual is String && Pattern.compile(expected.getString("\$regex")).matcher(actual).find()) emptyList() else listOf("$path: $actual doesn't match /${expected.getString("\$regex")}/")
            if (expected.has("\$length")) return if (actual is JSONArray && actual.length() == expected.getInt("\$length")) emptyList() else listOf("$path: expected ${expected.getInt("\$length")} items, got $actual")
            if (expected.has("\$oneOf")) {
                val opts = expected.getJSONArray("\$oneOf")
                return if ((0 until opts.length()).any { matches(opts.get(it), actual0, path).isEmpty() }) emptyList() else listOf("$path: $actual is none of $opts")
            }
            if (actual !is JSONObject) return listOf("$path: expected an object, got $actual")
            return expected.keys().asSequence().flatMap { k -> matches(expected.get(k), if (actual.has(k)) actual.get(k) else null, "$path.$k") }.toList()
        }
        if (expected is JSONArray) {
            if (actual !is JSONArray || actual.length() != expected.length()) return listOf("$path: expected ${expected.length()} items, got $actual")
            return (0 until expected.length()).flatMap { matches(expected.get(it), actual.get(it), "$path[$it]") }
        }
        val same = when {
            expected is Number && actual is Number -> expected.toDouble() == actual.toDouble()
            else -> expected == actual
        }
        return if (same) emptyList() else listOf("$path: expected $expected, got $actual")
    }

    companion object {
        fun loadVectors(dir: File): List<Pair<String, JSONObject>> =
            dir.listFiles { f -> f.name.endsWith(".json") }!!.sortedBy { it.name }.map { it.name to JSONObject(it.readText()) }
    }
}
