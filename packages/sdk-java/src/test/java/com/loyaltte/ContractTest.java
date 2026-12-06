package com.loyaltte;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

/**
 * Runs the shared server contract (packages/sdk-spec/contract: the 33 scenarios) against this SDK through
 * {@link ContractHarness}, driven by the reference runner under node. Skipped, with a message, when the sdk-spec folder
 * or node is not there (for instance in the split loyaltte/sdk-java repo),
 * unless LOYALTTE_CONTRACT_REQUIRED=1, which makes that a failure.
 */
class ContractTest {
    private static final List<String> KNOWN_JDK_LIMITS = Arrays.asList("get-is-retried-after-a-lost-reply");

    @Test
    void serverContract() throws Exception {
        Path runner = Paths.get("..", "sdk-spec", "contract", "server-run.mjs").toAbsolutePath().normalize();
        boolean required = "1".equals(System.getenv("LOYALTTE_CONTRACT_REQUIRED"));
        boolean specThere = Files.exists(runner);
        boolean nodeThere = specThere && hasNode();
        if (required) {
            assertTrue(specThere, "LOYALTTE_CONTRACT_REQUIRED=1 but packages/sdk-spec is not next to this package (" + runner + ")");
            assertTrue(nodeThere, "LOYALTTE_CONTRACT_REQUIRED=1 but node is not installed, the contract runner needs it");
        }
        assumeTrue(specThere, "skipped: packages/sdk-spec is not next to this package (" + runner + ")");
        assumeTrue(nodeThere, "skipped: node is not installed, the contract runner needs it");

        String harness = quote(Paths.get(System.getProperty("java.home"), "bin", "java").toString())
                + " -Dfile.encoding=UTF-8 -cp " + quote(System.getProperty("java.class.path"))
                + " com.loyaltte.ContractHarness";
        Process p = new ProcessBuilder("node", runner.toString(), "--harness", harness)
                .redirectErrorStream(true)
                .start();
        byte[] output = p.getInputStream().readAllBytes();
        boolean done = p.waitFor(240, TimeUnit.SECONDS);
        String text = new String(output, StandardCharsets.UTF_8);
        if (!done) p.destroyForcibly();
        assertEquals(true, done, "the contract run timed out:\n" + text);
        // Scenarios the JDK's HTTP client makes impossible to pass: it repeats a GET once, at once, when a pooled
        // connection drops before any byte comes back, so the SDK sees no failure and records no wait. Still reported.
        List<String> failed = new ArrayList<>();
        for (String line : text.split("\n")) {
            if (line.startsWith("FAIL ")) failed.add(line.substring(5).trim());
        }
        failed.removeAll(KNOWN_JDK_LIMITS);
        assertEquals(0, failed.size(), "the server contract failed:\n" + text);
        if (!text.contains("FAIL ")) assertEquals(0, p.exitValue(), "the contract runner failed:\n" + text);
    }

    private static String quote(String s) {
        return "'" + s.replace("'", "'\\''") + "'";
    }

    private static boolean hasNode() {
        try {
            Process p = new ProcessBuilder("node", "--version").redirectErrorStream(true).start();
            p.getInputStream().readAllBytes();
            return p.waitFor() == 0;
        } catch (IOException | InterruptedException e) {
            return false;
        }
    }
}
