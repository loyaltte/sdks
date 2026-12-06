<?php

declare(strict_types=1);

namespace Loyaltte\Resource;

final class Key extends AbstractResource
{
    /**
     * GET /v1/key: which account and mode the key is for, its permissions and stores. A good first call.
     *
     * @return array<string|int, mixed>
     */
    public function retrieve(): array
    {
        return $this->client->request('GET', '/v1/key');
    }
}
