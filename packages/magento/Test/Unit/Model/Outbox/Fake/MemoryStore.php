<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Test\Unit\Model\Outbox\Fake;

use Loyaltte\Connector\Model\Outbox\StoreInterface;

/** In-memory outbox with the same atomic-claim contract as the SQL one. */
class MemoryStore implements StoreInterface
{
    public array $rows = [];

    public function add(int $id, string $type = 'bill'): void
    {
        $this->rows[$id] = ['entity_id' => $id, 'type' => $type, 'order_id' => 1, 'store_view_id' => 1,
            'idempotency_key' => "mg-x-$type-$id", 'payload' => '{"amount":"10.00"}', 'status' => 'pending',
            'attempts' => 0, 'next' => 0, 'error' => null, 'points' => null, 'entity_ref' => (string)$id];
    }
    public function enqueue(array $row): bool
    {
        return false;
    }
    public function exists(string $idempotencyKey): bool
    {
        return false;
    }
    public function dueIds(int $limit, int $now): array
    {
        return array_keys(array_filter($this->rows, static fn($r) => $r['status'] === 'pending' && $r['next'] <= $now));
    }
    public function claim(int $id): ?array
    {
        if (($this->rows[$id]['status'] ?? '') !== 'pending') {
            return null;
        }
        $this->rows[$id]['status'] = 'processing';
        $this->rows[$id]['attempts']++;
        return $this->rows[$id];
    }
    public function markSent(int $id, ?int $points, string $message): void
    {
        $this->rows[$id]['status'] = 'sent';
        $this->rows[$id]['points'] = $points;
    }
    public function markRetry(int $id, int $nextAttemptAt, string $error): void
    {
        $this->rows[$id]['status'] = 'pending';
        $this->rows[$id]['next'] = $nextAttemptAt;
        $this->rows[$id]['error'] = $error;
    }
    public function markFailed(int $id, string $error): void
    {
        $this->rows[$id]['status'] = 'failed';
        $this->rows[$id]['error'] = $error;
    }
    public function resetForRetry(int $id): bool
    {
        return false;
    }
}
