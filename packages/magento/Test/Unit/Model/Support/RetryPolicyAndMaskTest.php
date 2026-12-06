<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Test\Unit\Model\Support;

use Loyaltte\Connector\Model\Support\Mask;
use Loyaltte\Connector\Model\Support\RetryPolicy;
use PHPUnit\Framework\TestCase;

class RetryPolicyAndMaskTest extends TestCase
{
    /**
     * @dataProvider statuses
     */
    public function testDecision(?int $status, int $attempts, ?float $retryAfter, string $action, int $delay): void
    {
        self::assertSame(
            ['action' => $action, 'delay' => $delay],
            (new RetryPolicy())->decide($status, $attempts, $retryAfter)
        );
    }

    public static function statuses(): array
    {
        return [
            'network error retries' => [null, 1, null, 'retry', 60],
            'backoff doubles' => [503, 3, null, 'retry', 240],
            'backoff is capped' => [500, 7, null, 'retry', 3600],
            'retry-after wins when longer' => [429, 1, 300.0, 'retry', 300],
            'retry-after never shortens' => [429, 3, 5.0, 'retry', 240],
            'retry-after is capped' => [429, 1, 99999.0, 'retry', 3600],
            'gives up after the cap' => [503, 8, null, 'fail', 0],
            'validation is permanent' => [400, 1, null, 'fail', 0],
            'auth is permanent' => [401, 1, null, 'fail', 0],
            'forbidden is permanent' => [403, 1, null, 'fail', 0],
            'not found is permanent' => [404, 1, null, 'fail', 0],
            'conflict is final' => [409, 1, null, 'fail', 0],
            'local config problem is permanent' => [0, 1, null, 'fail', 0],
        ];
    }

    public function testMasksKeysPhonesAndEmails(): void
    {
        self::assertStringEndsWith('10', Mask::phone('+91 98765 43210'));
        self::assertStringEndsWith('10', Mask::phone('9876543210'));
        self::assertStringNotContainsString('98765', Mask::phone('9876543210'));
        self::assertSame('a•••@example.com', Mask::email('ananya@example.com'));
        $text = Mask::text('key lyt_test_stub_abcdef123456 for ananya@example.com phone 9876543210 order 000000042');
        self::assertStringNotContainsString('abcdef', $text);
        self::assertStringNotContainsString('ananya', $text);
        self::assertStringNotContainsString('98765', $text);
        self::assertStringContainsString('000000042', $text);
        self::assertSame('[key]', Mask::text('lak_pub_1234567890'));
    }

    public function testContextIsMaskedByKeyName(): void
    {
        $c = Mask::context(['phone' => '9876543210', 'email' => 'x@y.com', 'secret_key' => 'lyt_live_zzzzzzzzzz', 'n' => 3, 'nested' => ['phone' => '9876543210']]);
        self::assertSame('[redacted]', $c['secret_key']);
        self::assertSame(3, $c['n']);
        self::assertStringNotContainsString('98765', json_encode($c));
        self::assertStringNotContainsString('x@y.com', json_encode($c));
    }
}
