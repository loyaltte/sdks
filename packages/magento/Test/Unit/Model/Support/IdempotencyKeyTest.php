<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Test\Unit\Model\Support;

use Loyaltte\Connector\Model\Support\IdempotencyKey;
use PHPUnit\Framework\TestCase;

class IdempotencyKeyTest extends TestCase
{
    public function testKeysUseTheMgPrefixAndAreStable(): void
    {
        self::assertSame('mg-ab12cd34-order-000000042', IdempotencyKey::forOrder('ab12cd34', '000000042'));
        self::assertSame('mg-ab12cd34-creditmemo-000000007', IdempotencyKey::forCreditmemo('ab12cd34', '000000007'));
        self::assertSame(IdempotencyKey::forOrder('x', '1'), IdempotencyKey::forOrder('x', '1'));
        self::assertNotSame(IdempotencyKey::forOrder('x', '1'), IdempotencyKey::forOrder('y', '1'));
    }

    public function testInstallIdIsShortHexAndRandom(): void
    {
        $a = IdempotencyKey::newInstallId();
        self::assertMatchesRegularExpression('/^[0-9a-f]{8}$/', $a);
        self::assertNotSame($a, IdempotencyKey::newInstallId());
    }

    public function testKeyNeverExceedsTheApiLimit(): void
    {
        self::assertLessThanOrEqual(255, strlen(IdempotencyKey::forOrder('ab12cd34', str_repeat('9', 400))));
    }
}
