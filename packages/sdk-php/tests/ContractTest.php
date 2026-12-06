<?php

declare(strict_types=1);

namespace Loyaltte\Tests;

use PHPUnit\Framework\TestCase;

/**
 * The shared server contract (packages/sdk-spec/contract): `server-run.mjs` starts tests/contract-harness.php,
 * drives it over stdin/stdout against the mock server and checks the 33 scenarios. Needs node and the sdk-spec
 * folder of the monorepo; skipped (with the reason) anywhere else, e.g. in the split loyaltte/sdk-php repository.
 * With LOYALTTE_CONTRACT_REQUIRED=1 (set in CI) a missing node or sdk-spec fails instead.
 */
final class ContractTest extends TestCase
{
    public function testServerContractScenarios(): void
    {
        $runner = __DIR__ . '/../../sdk-spec/contract/server-run.mjs';
        $required = getenv('LOYALTTE_CONTRACT_REQUIRED') === '1';
        if (!is_file($runner)) {
            $why = 'packages/sdk-spec is not next to this package, so the shared contract cannot run.';
            $required ? self::fail('LOYALTTE_CONTRACT_REQUIRED=1 but ' . $why) : self::markTestSkipped($why);
        }
        $node = trim((string) shell_exec('command -v node 2>/dev/null'));
        if ($node === '') {
            $why = 'node is not installed: the contract runner is a node script.';
            $required ? self::fail('LOYALTTE_CONTRACT_REQUIRED=1 but ' . $why) : self::markTestSkipped($why);
        }
        $harness = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__DIR__ . '/contract-harness.php');
        $output = [];
        exec(escapeshellarg($node) . ' ' . escapeshellarg($runner) . ' --harness ' . escapeshellarg($harness) . ' 2>&1', $output, $code);
        $text = implode("\n", $output);
        self::assertSame(0, $code, "The server contract failed:\n" . $text);
        self::assertMatchesRegularExpression('/(\d+)\/\1 server scenarios passed/', $text);
    }
}
