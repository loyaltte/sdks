<?php

declare(strict_types=1);

namespace Loyaltte\Resource;

final class Bills extends AbstractResource
{
    /**
     * POST /v1/bills/preview: works a bill out without recording it. `amount` and item amounts are decimal
     * strings ("4200.00"); a float is refused.
     *
     * @param array<string, mixed> $body
     * @return array<string|int, mixed>
     */
    public function preview(array $body): array
    {
        self::assertNoFloatMoney($body);
        return $this->client->request('POST', '/v1/bills/preview', [], $body);
    }

    /**
     * POST /v1/bills: records the sale. An Idempotency-Key (yours, or a UUID v4 made here) goes on the first call
     * and on every retry, so a bill is never recorded twice. To retry across processes, pass your own key (for
     * example your order reference). Amounts are decimal strings; a float is refused.
     *
     * @param array<string, mixed> $body
     * @return array<string|int, mixed>
     */
    public function create(array $body, ?string $idempotencyKey = null): array
    {
        self::assertNoFloatMoney($body);
        return $this->client->request('POST', '/v1/bills', [], $body, self::cleanKey($idempotencyKey));
    }
}
