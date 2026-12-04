package com.loyaltte.sdk.contract

import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import org.junit.Assume

/**
 * Starts packages/sdk-spec/mock/server.mjs (node, no dependencies) once per test run, on port 4011
 * (override: LOYALTTE_MOCK_PORT). The contract tests skip, loudly, if the spec folder or node is missing;
 * set LOYALTTE_CONTRACT_REQUIRED=1 (CI) to make that a failure instead.
 */
object MockServer {
    val port: Int = System.getenv("LOYALTTE_MOCK_PORT")?.toIntOrNull() ?: 4011
    val baseUrl = "http://127.0.0.1:$port"
    const val KEY = "lak_mock_publishable_key_0001"
    const val IDENTIFY_SECRET = "lps_mock_identify_secret_0001"
    const val CUSTOMER = "9876500001"
    const val UNKNOWN_CUSTOMER = "0000000000"

    private var process: Process? = null

    val contractDir: File = File("../../sdk-spec/contract").canonicalFile
    private val serverJs = File("../../sdk-spec/mock/server.mjs").canonicalFile

    @Synchronized
    fun ensureRunning() {
        val required = System.getenv("LOYALTTE_CONTRACT_REQUIRED") == "1"
        fun skip(why: String): Nothing {
            System.err.println("CONTRACT TESTS SKIPPED: $why")
            if (required) throw AssertionError("contract tests are required but cannot run: $why")
            Assume.assumeTrue(why, false)
            error(why)
        }
        if (!serverJs.exists()) skip("${serverJs.path} not found (is packages/sdk-spec checked out?)")
        if (alive()) return
        if (process?.isAlive == true) return waitUntilUp()
        val node = findNode() ?: skip("node is not on the PATH")
        process = ProcessBuilder(node, serverJs.path, "--port", port.toString())
            .redirectErrorStream(true)
            .redirectOutput(File("/dev/null"))
            .start()
        Runtime.getRuntime().addShutdownHook(Thread { process?.destroy() })
        waitUntilUp()
    }

    private fun waitUntilUp() {
        val until = System.currentTimeMillis() + 15_000
        while (System.currentTimeMillis() < until) {
            if (alive()) return
            Thread.sleep(100)
        }
        throw AssertionError("the mock did not start on port $port")
    }

    private fun alive(): Boolean = try {
        (URL("$baseUrl/__mock/state").openConnection() as HttpURLConnection).run { connectTimeout = 500; readTimeout = 500; responseCode == 200 }
    } catch (_: Exception) { false }

    private fun findNode(): String? {
        val path = System.getenv("PATH").orEmpty().split(File.pathSeparator) + listOf("/opt/homebrew/bin", "/usr/local/bin")
        return path.map { File(it, "node") }.firstOrNull { it.canExecute() }?.path
    }

    fun control(path: String, body: String = "{}"): String {
        val c = URL("$baseUrl/__mock/$path").openConnection() as HttpURLConnection
        c.requestMethod = if (path == "state" || path == "requests") "GET" else "POST"
        if (c.requestMethod == "POST") { c.doOutput = true; c.setRequestProperty("content-type", "application/json"); c.outputStream.use { it.write(body.toByteArray()) } }
        return (if (c.responseCode >= 400) c.errorStream else c.inputStream).bufferedReader().readText()
    }
}
