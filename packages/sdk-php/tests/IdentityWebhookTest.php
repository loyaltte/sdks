<?php

declare(strict_types=1);

namespace Loyaltte\Tests;

use Loyaltte\Identity;
use Loyaltte\ValidationError;
use Loyaltte\Webhook;
use Loyaltte\WebhookSignatureError;
use PHPUnit\Framework\TestCase;

final class IdentityWebhookTest extends TestCase
{
    private const WHSEC = 'whsec_contract_test_secret_0001';
    private const NOW = 1794000000;

    private function body(): string
    {
        return '{"id":"7a8b9c0d-1e2f-4a3b-c4d5-e6f7a8b9c0d1","type":"purchase.completed","data":{"customer_id":"3f1c","store_id":null,"note":"Åsa ü 日本"}}';
    }

    private function mac(int $t, ?string $body = null, string $secret = self::WHSEC): string
    {
        return hash_hmac('sha256', $t . '.' . ($body ?? $this->body()), $secret);
    }

    /** @return array<string, mixed> */
    private function contract(): array
    {
        // The monorepo's contract when present; otherwise the copy shipped with the package (when split into its own repo).
        $path = __DIR__ . '/../../sdk-spec/contract/rules/identity.json';
        $json = json_decode((string) file_get_contents(is_file($path) ? $path : __DIR__ . '/fixtures/identity.json'), true);
        return $json;
    }

    public function testIdentityVectorsFromContract(): void
    {
        $c = $this->contract();
        foreach ($c['vectors'] as $v) {
            $bound = Identity::sign($c['secret'], $v['customer_id'], $v['install_id'], $v['timestamp']);
            self::assertSame($v['install_bound'], $bound['signature'], $v['customer_id']);
            self::assertSame('install', $bound['bind']);
            self::assertSame($v['customer_id'], $bound['customer_id']);
            self::assertSame($v['timestamp'], $bound['timestamp']);
            $plain = Identity::sign($c['secret'], $v['customer_id'], null, $v['timestamp']);
            self::assertSame($v['plain'], $plain['signature']);
            self::assertNull($plain['bind']);
        }
    }

    public function testSignRefusesAColonInTheInstallIdOnly(): void
    {
        $c = $this->contract();
        self::assertGreaterThanOrEqual(2, count($c['refusals']));
        foreach ($c['refusals'] as $r) {
            try {
                Identity::sign($c['secret'], $r['customer_id'], $r['install_id'], $r['timestamp']);
                self::fail('not refused: ' . $r['note']);
            } catch (ValidationError $e) {
                self::assertSame('INVALID_ARGUMENT', $e->errorCode, $r['note']);
                self::assertNull($e->status);
                self::assertArrayHasKey('install_id', $e->fields);
            }
        }
    }

    public function testIdentityDefaultsTimestampToNow(): void
    {
        $r = Identity::sign('lps_fake', 'C1', 'inst_1');
        self::assertEqualsWithDelta(time(), $r['timestamp'], 2);
    }

    public function testWebhookCases(): void
    {
        $now = self::NOW;
        $body = $this->body();
        $cases = [
            ['valid', "t=$now,v1=" . $this->mac($now), $body, true],
            ['rotation, second v1 matches', "t=$now,v1=" . $this->mac($now, 'tampered') . ',v1=' . $this->mac($now), $body, true],
            ['tampered body', "t=$now,v1=" . $this->mac($now), 'tampered', false],
            ['wrong secret', "t=$now,v1=" . $this->mac($now, null, 'whsec_other'), $body, false],
            ['too old', 't=' . ($now - 301) . ',v1=' . $this->mac($now - 301), $body, false],
            ['exactly 5 minutes', 't=' . ($now - 300) . ',v1=' . $this->mac($now - 300), $body, true],
            ['too far in the future', 't=' . ($now + 301) . ',v1=' . $this->mac($now + 301), $body, false],
            ['future within tolerance', 't=' . ($now + 300) . ',v1=' . $this->mac($now + 300), $body, true],
            ['no timestamp', 'v1=' . $this->mac($now), $body, false],
            ['no signature', "t=$now", $body, false],
            ['garbage signature', "t=$now,v1=zz", $body, false],
            ['malformed header', 'garbage', $body, false],
            ['empty header', '', $body, false],
            ['non-numeric t', 't=abc,v1=' . $this->mac($now), $body, false],
            ['negative t', 't=-5,v1=' . $this->mac($now), $body, false],
            ['two t values', "t=$now,t=$now,v1=" . $this->mac($now), $body, false],
            ['uppercase hex is the same bytes', "t=$now,v1=" . strtoupper($this->mac($now)), $body, true],
            ['trailing comma', "t=$now,v1=" . $this->mac($now) . ',', $body, true],
            ['spaces after commas', "t=$now, v1=" . $this->mac($now), $body, true],
        ];
        foreach ($cases as [$name, $header, $raw, $expect]) {
            self::assertSame($expect, Webhook::verify(self::WHSEC, $header, $raw, 300, $now), $name);
        }
    }

    public function testNonAsciiBodyIsHashedAsBytes(): void
    {
        $body = "{\"n\":\"Åsa ü 日本\"}";
        $t = self::NOW;
        self::assertTrue(Webhook::verify(self::WHSEC, "t=$t,v1=" . $this->mac($t, $body), $body, 300, $t));
        // re-encoded JSON (escaped unicode) is a different body and must fail
        $reencoded = (string) json_encode(json_decode($body, true));
        self::assertFalse(Webhook::verify(self::WHSEC, "t=$t,v1=" . $this->mac($t, $body), $reencoded, 300, $t));
    }

    public function testRotationWithTwoSecrets(): void
    {
        $t = self::NOW;
        $header = "t=$t,v1=" . $this->mac($t, null, 'whsec_old');
        self::assertTrue(Webhook::verify(['whsec_new', 'whsec_old'], $header, $this->body(), 300, $t));
        self::assertFalse(Webhook::verify(['whsec_new'], $header, $this->body(), 300, $t));
        self::assertFalse(Webhook::verify([], $header, $this->body(), 300, $t));
        self::assertFalse(Webhook::verify('', "t=$t,v1=" . $this->mac($t, null, ''), $this->body(), 300, $t));
    }

    public function testConstructEvent(): void
    {
        $t = self::NOW;
        $event = Webhook::constructEvent(self::WHSEC, "t=$t,v1=" . $this->mac($t), $this->body(), 300, $t);
        self::assertSame('purchase.completed', $event['type']);
        self::assertSame('Åsa ü 日本', $event['data']['note']);
        $this->expectException(WebhookSignatureError::class);
        Webhook::constructEvent(self::WHSEC, "t=$t,v1=bad", $this->body(), 300, $t);
    }

    public function testConstructEventRejectsNonJsonEvenIfSigned(): void
    {
        $t = self::NOW;
        $this->expectException(WebhookSignatureError::class);
        Webhook::constructEvent(self::WHSEC, "t=$t,v1=" . $this->mac($t, 'not json'), 'not json', 300, $t);
    }

    public function testHarnessMatchesContract(): void
    {
        $c = $this->contract();
        $lines = [];
        $expect = [];
        foreach ($c['vectors'] as $v) {
            $lines[] = implode("\t", ['sign', $c['secret'], base64_encode($v['customer_id']), $v['timestamp'], $v['install_id']]);
            $expect[] = $v['install_bound'];
            $lines[] = implode("\t", ['sign', $c['secret'], base64_encode($v['customer_id']), $v['timestamp'], '-']);
            $expect[] = $v['plain'];
        }
        foreach ($c['refusals'] as $r) {
            $lines[] = implode("\t", ['sign', $c['secret'], base64_encode($r['customer_id']), $r['timestamp'], $r['install_id']]);
            $expect[] = 'REFUSED';
        }
        $now = self::NOW;
        $body = $this->body();
        foreach ([["t=$now,v1=" . $this->mac($now), $body, 'true'], ["t=$now,v1=" . $this->mac($now), 'tampered', 'false'], ['t=' . ($now + 301) . ',v1=' . $this->mac($now + 301), $body, 'false']] as [$h, $b, $e]) {
            $lines[] = implode("\t", ['verify', self::WHSEC, $now, base64_encode($h), base64_encode($b)]);
            $expect[] = $e;
        }
        $proc = proc_open([PHP_BINARY, __DIR__ . '/_harness.php'], [0 => ['pipe', 'r'], 1 => ['pipe', 'w']], $pipes);
        fwrite($pipes[0], implode("\n", $lines) . "\n");
        fclose($pipes[0]);
        $out = stream_get_contents($pipes[1]);
        proc_close($proc);
        self::assertSame($expect, explode("\n", rtrim($out, "\n")));
    }
}
