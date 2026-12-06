<?php

declare(strict_types=1);

namespace Loyaltte\Resource;

use Loyaltte\ValidationError;

final class Customers extends AbstractResource
{
    /**
     * GET /v1/customers/lookup by exactly one of phone, email or external_id. `found` is false when there is no
     * such customer. Lookups are limited to 60 a minute per key.
     *
     * @param array{phone?: string, email?: string, external_id?: string} $by
     * @return array<string|int, mixed>
     */
    public function lookup(array $by): array
    {
        $allowed = ['phone', 'email', 'external_id'];
        $given = array_filter(array_intersect_key($by, array_flip($allowed)), static function ($v): bool {
            return $v !== null && $v !== '';
        });
        if (count($given) !== 1 || count($by) !== 1) {
            throw new ValidationError('Pass exactly one of phone, email or external_id.', null, 'INVALID_ARGUMENT', ['lookup' => 'one of phone, email, external_id']);
        }
        return $this->client->request('GET', '/v1/customers/lookup', $given);
    }

    /** @return array<string|int, mixed> */
    public function retrieve(string $customerId): array
    {
        return $this->client->request('GET', '/v1/customers/' . self::id($customerId, 'customer id'));
    }

    /** @return array<string|int, mixed> balance, lifetime earned and redeemed, points expiring in 30 days */
    public function points(string $customerId): array
    {
        return $this->client->request('GET', '/v1/customers/' . self::id($customerId, 'customer id') . '/points');
    }
}
