<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Test\Unit\Model\Outbox\Fake;

use Loyaltte\Connector\Model\Outbox\ResultListenerInterface;

class FakeListener implements ResultListenerInterface
{
    public array $sent = [];
    public array $failed = [];
    public function onSent(array $row, array $response): void
    {
        $this->sent[] = $row['entity_id'];
    }
    public function onFailed(array $row, string $error): void
    {
        $this->failed[] = $row['entity_id'];
    }
}
