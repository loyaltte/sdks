package com.loyaltte.sdk.contract

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.BeforeClass
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

private fun names(sub: String): List<String> {
    val dir = File(MockServer.contractDir, sub)
    return dir.listFiles { f -> f.name.endsWith(".json") }?.map { it.name }?.sorted() ?: listOf("(contract folder missing)")
}

/** Every wire vector in packages/sdk-spec/contract/vectors, over the SDK's own HTTP stack, against the mock. */
@RunWith(Parameterized::class)
class ContractVectorTest(private val file: String) {
    companion object {
        @JvmStatic @Parameterized.Parameters(name = "{0}") fun files() = names("vectors")
        @JvmStatic @BeforeClass fun mock() = MockServer.ensureRunning()
    }

    @Test fun vector() {
        Assume.assumeTrue("contract folder missing", File(MockServer.contractDir, "vectors/$file").exists())
        val vector = JSONObject(File(MockServer.contractDir, "vectors/$file").readText())
        val spec = JSONObject(File(MockServer.contractDir, "../openapi.json").readText())
        MockServer.control("reset")
        val results = VectorRunner(spec, MockServer.baseUrl).run(vector)
        val failed = results.filter { it.problems.isNotEmpty() }
        assertTrue("${results.size - failed.size}/${results.size} steps passed\n" + failed.joinToString("\n") { "  FAIL ${it.name}: ${it.problems}" }, failed.isEmpty())
        println("CONTRACT vector ${vector.optString("name")}: ${results.size}/${results.size} steps")
    }
}

/** Every scenario in packages/sdk-spec/contract/scenarios, played with the real core, HTTP and files. */
@RunWith(Parameterized::class)
class ContractScenarioTest(private val file: String) {
    @get:Rule val tmp = TemporaryFolder()

    companion object {
        @JvmStatic @Parameterized.Parameters(name = "{0}") fun files() = names("scenarios")
        @JvmStatic @BeforeClass fun mock() = MockServer.ensureRunning()
    }

    @Test fun scenario() {
        Assume.assumeTrue("contract folder missing", File(MockServer.contractDir, "scenarios/$file").exists())
        val scenario = JSONObject(File(MockServer.contractDir, "scenarios/$file").readText())
        val problems = ScenarioPlayer(tmp.newFolder()).play(scenario)
        assertTrue("${scenario.optString("name")}: $problems", problems.isEmpty())
        println("CONTRACT scenario ${scenario.optString("name")}: passed")
    }
}
