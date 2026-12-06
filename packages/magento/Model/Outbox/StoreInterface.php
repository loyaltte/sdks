<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Outbox;

/**
 * Persistence for the outbox (table loyaltte_outbox).
 */
interface StoreInterface
{
    public const TYPE_BILL = 'bill';
    public const TYPE_RETURN = 'return';

    public const STATUS_PENDING = 'pending';
    public const STATUS_PROCESSING = 'processing';
    public const STATUS_SENT = 'sent';
    public const STATUS_FAILED = 'failed';

    /**
     * Insert a pending row. The idempotency key is unique, so a repeat is ignored.
     *
     * @param array $row
     * @return bool true when a new row was created
     */
    public function enqueue(array $row): bool;

    /**
     * Whether a row with this idempotency key exists.
     *
     * @param string $idempotencyKey
     * @return bool
     */
    public function exists(string $idempotencyKey): bool;

    /**
     * Ids of rows that are due, oldest first. A return is due only once its order's bill has been sent.
     *
     * @param int $limit
     * @param int $now unix time
     * @return int[]
     */
    public function dueIds(int $limit, int $now): array;

    /**
     * Atomically take a row (UPDATE ... SET status='processing' WHERE id=? AND status='pending').
     *
     * Returns the row when this caller won it, null when another process already has it.
     *
     * @param int $id
     * @return array|null
     */
    public function claim(int $id): ?array;

    /**
     * Mark a row sent.
     *
     * @param int $id
     * @param int|null $points
     * @param string $message
     * @return void
     */
    public function markSent(int $id, ?int $points, string $message): void;

    /**
     * Put a row back to pending for a later attempt.
     *
     * @param int $id
     * @param int $nextAttemptAt unix time
     * @param string $error
     * @return void
     */
    public function markRetry(int $id, int $nextAttemptAt, string $error): void;

    /**
     * Mark a row failed for good (until someone presses Retry).
     *
     * @param int $id
     * @param string $error
     * @return void
     */
    public function markFailed(int $id, string $error): void;

    /**
     * Failed (or stuck) row back to pending with a fresh attempt count. Sent rows are never touched.
     *
     * @param int $id
     * @return bool
     */
    public function resetForRetry(int $id): bool;
}
