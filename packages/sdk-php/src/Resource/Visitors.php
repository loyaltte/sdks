<?php

declare(strict_types=1);

namespace Loyaltte\Resource;

use Loyaltte\ValidationError;

final class Visitors extends AbstractResource
{
    /**
     * POST /v1/identify: ties a visitor's anonymous_id to a customer (phone, email or external_id).
     *
     * @param array<string, string> $params anonymous_id plus one of phone, email, external_id
     * @return array<string|int, mixed> {status, earlier_events}
     */
    public function identify(array $params): array
    {
        if (($params['anonymous_id'] ?? '') === '') {
            throw new ValidationError('anonymous_id is required.', null, 'INVALID_ARGUMENT', ['anonymous_id' => 'Required.']);
        }
        return $this->client->request('POST', '/v1/identify', [], $params);
    }
}
