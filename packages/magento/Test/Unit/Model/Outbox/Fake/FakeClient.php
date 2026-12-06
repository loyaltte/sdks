<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Test\Unit\Model\Outbox\Fake;

use Loyaltte\Connector\Model\Api\ClientInterface;

class FakeClient implements ClientInterface
{
    public array $calls = [];
    /** @var callable|null */
    public $onCall;

    public function createBill(int $storeId, array $body, string $idempotencyKey): array
    {
        $this->calls[] = ['bill', $idempotencyKey];
        return $this->onCall ? ($this->onCall)() : ['points_earned' => 12, 'replayed' => false];
    }
    public function createReturn(int $storeId, array $body, string $idempotencyKey): array
    {
        $this->calls[] = ['return', $idempotencyKey];
        return ['points_taken_back' => 3];
    }
    public function checkKey(int $websiteId, ?string $secretKey = null, ?string $baseUrl = null): array
    {
        return [];
    }
    public function pointsFor(int $storeId, array $ref): ?array
    {
        return null;
    }
}
