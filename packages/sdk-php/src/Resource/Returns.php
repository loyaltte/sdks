<?php

declare(strict_types=1);

namespace Loyaltte\Resource;

final class Returns extends AbstractResource
{
    /**
     * POST /v1/returns: records a return against a bill. Same Idempotency-Key rules as Bills::create().
     *
     * @param array{bill_number: string, return_number: string, amount: string|int} $body
     * @return array<string|int, mixed>
     */
    public function create(array $body, ?string $idempotencyKey = null): array
    {
        self::assertNoFloatMoney($body);
        return $this->client->request('POST', '/v1/returns', [], $body, self::cleanKey($idempotencyKey));
    }
}
