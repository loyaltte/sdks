<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Support;

/**
 * Decides what to do with an outbox row after an API call.
 */
class RetryPolicy
{
    public const RETRY = 'retry';
    public const FAIL = 'fail';

    public const MAX_ATTEMPTS = 8;
    private const BASE_SECONDS = 60;
    private const MAX_SECONDS = 3600;
    private const RETRY_STATUSES = [408, 425, 429, 500, 502, 503, 504];

    /**
     * Retry (with a delay in seconds) or fail for good.
     *
     * 4xx are permanent except 408, 425 and 429. A network error (null status) is retried.
     *
     * @param int|null $status HTTP status, or null when no answer came back
     * @param int $attempts attempts made so far including this one
     * @param float|null $retryAfter seconds from the Retry-After header
     * @return array
     */
    public function decide(?int $status, int $attempts, ?float $retryAfter = null): array
    {
        $retryable = $status === null || in_array($status, self::RETRY_STATUSES, true);
        if (!$retryable || $attempts >= self::MAX_ATTEMPTS) {
            return ['action' => self::FAIL, 'delay' => 0];
        }
        $delay = min(self::MAX_SECONDS, self::BASE_SECONDS * (2 ** max(0, $attempts - 1)));
        if ($retryAfter !== null) {
            $delay = (int)min(self::MAX_SECONDS, max($delay, ceil($retryAfter)));
        }
        return ['action' => self::RETRY, 'delay' => (int)$delay];
    }
}
