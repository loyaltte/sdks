<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Outbox;

/**
 * Told when a row reaches a final state (the order gets a history comment).
 */
interface ResultListenerInterface
{
    /**
     * A bill or return was recorded.
     *
     * @param array $row
     * @param array $response
     * @return void
     */
    public function onSent(array $row, array $response): void;

    /**
     * A row failed for good.
     *
     * @param array $row
     * @param string $error
     * @return void
     */
    public function onFailed(array $row, string $error): void;
}
