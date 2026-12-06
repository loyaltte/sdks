<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Test\Unit\Model\Support;

use Loyaltte\Connector\Model\Support\PayloadBuilder;
use PHPUnit\Framework\TestCase;

class PayloadBuilderTest extends TestCase
{
    private function order(array $over = []): array
    {
        return $over + [
            'loyaltte_store_id' => '8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f',
            'increment_id' => '000000042',
            'grand_total' => '1180.0000',
            'shipping_incl_tax' => '80.0000',
            'occurred_at' => '2026-12-06T10:00:00+00:00',
            'phone' => '+91 98765 43210',
            'email' => 'a@example.com',
            'items' => [
                ['sku' => 'KV-1', 'name' => 'Sheet', 'qty' => '2.0000', 'row_total_incl_tax' => '1000.00', 'discount' => '0.00'],
                ['sku' => '', 'name' => 'Cover', 'qty' => '1.0000', 'row_total_incl_tax' => '150.00', 'discount' => '50.00'],
            ],
        ];
    }

    public function testBillBodyMatchesTheApiSchema(): void
    {
        $body = (new PayloadBuilder())->bill($this->order());
        self::assertSame([
            'store_id' => '8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f',
            'bill_number' => '000000042',
            'amount' => '1100.00',
            'occurred_at' => '2026-12-06T10:00:00+00:00',
            'customer' => ['phone' => '9876543210'],
            'items' => [
                ['name' => 'Sheet', 'amount' => '1000.00', 'quantity' => '2', 'sku' => 'KV-1'],
                ['name' => 'Cover', 'amount' => '100.00', 'quantity' => '1'],
            ],
        ], $body);
        self::assertIsString($body['amount']);
    }

    public function testFallsBackToEmailAndToWalkIn(): void
    {
        $b = new PayloadBuilder();
        self::assertSame(['email' => 'a@example.com'], $b->bill($this->order(['phone' => '123']))['customer']);
        self::assertArrayNotHasKey('customer', $b->bill($this->order(['phone' => null, 'email' => null])));
    }

    public function testNothingToRecordWhenOnlyShippingWasPaid(): void
    {
        self::assertNull((new PayloadBuilder())->bill($this->order(['grand_total' => '80.00'])));
    }

    public function testFullAndPartialCreditmemo(): void
    {
        $b = new PayloadBuilder();
        self::assertSame(
            ['bill_number' => '000000042', 'return_number' => '000000007', 'amount' => '1180.00'],
            $b->creditmemo('000000042', '000000007', '1180.0000')
        );
        self::assertSame('250.50', $b->creditmemo('000000042', '000000008', 250.5)['amount']);
        self::assertNull($b->creditmemo('000000042', '000000009', '0.00'));
    }
}
