<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Outbox;

use Magento\Framework\App\ResourceConnection;
use Magento\Framework\DB\Adapter\AdapterInterface;
use Magento\Framework\DB\Adapter\DuplicateException;

/**
 * The outbox table, through the database adapter (no models needed).
 */
class Repository implements StoreInterface
{
    private const TABLE = 'loyaltte_outbox';
    private const STALE_PROCESSING_SECONDS = 600;

    /** @var ResourceConnection */
    private $resource;

    /**
     * @param ResourceConnection $resource
     */
    public function __construct(ResourceConnection $resource)
    {
        $this->resource = $resource;
    }

    /**
     * @inheritdoc
     */
    public function enqueue(array $row): bool
    {
        $now = $this->now();
        $data = [
            'type' => $row['type'],
            'order_id' => (int)$row['order_id'],
            'order_increment_id' => (string)$row['order_increment_id'],
            'store_view_id' => (int)$row['store_view_id'],
            'entity_ref' => (string)$row['entity_ref'],
            'idempotency_key' => (string)$row['idempotency_key'],
            'payload' => (string)$row['payload'],
            'status' => self::STATUS_PENDING,
            'attempts' => 0,
            'next_attempt_at' => $this->sqlTime($now),
            'created_at' => $this->sqlTime($now),
            'updated_at' => $this->sqlTime($now),
        ];
        try {
            return $this->connection()->insert($this->table(), $data) === 1;
        } catch (DuplicateException $e) {
            // The idempotency key is unique: this order or credit memo is already queued.
            return false;
        }
    }

    /**
     * @inheritdoc
     */
    public function exists(string $idempotencyKey): bool
    {
        $select = $this->connection()->select()
            ->from($this->table(), ['entity_id'])
            ->where('idempotency_key = ?', $idempotencyKey);
        return (bool)$this->connection()->fetchOne($select);
    }

    /**
     * @inheritdoc
     */
    public function dueIds(int $limit, int $now): array
    {
        $connection = $this->connection();
        // A worker that died mid-call leaves a row 'processing': give it back after a while. The idempotency
        // key makes a second attempt safe.
        $connection->update(
            $this->table(),
            ['status' => self::STATUS_FAILED, 'last_error' => 'Stopped: the worker kept dying on this row.'],
            [
                'status = ?' => self::STATUS_PROCESSING,
                'attempts >= ?' => 8,
                'updated_at < ?' => $this->sqlTime($now - self::STALE_PROCESSING_SECONDS),
            ]
        );
        $connection->update(
            $this->table(),
            ['status' => self::STATUS_PENDING],
            [
                'status = ?' => self::STATUS_PROCESSING,
                'updated_at < ?' => $this->sqlTime($now - self::STALE_PROCESSING_SECONDS),
            ]
        );
        $table = $this->table();
        $select = $connection->select()
            ->from(['o' => $table], ['entity_id'])
            ->where('o.status = ?', self::STATUS_PENDING)
            ->where('o.next_attempt_at <= ?', $this->sqlTime($now))
            ->where(
                'o.type = ? OR EXISTS (SELECT 1 FROM ' . $table . ' b WHERE b.type = \'bill\''
                . ' AND b.order_id = o.order_id AND b.status = \'sent\')',
                self::TYPE_BILL
            )
            ->order('o.entity_id ASC')
            ->limit(max(1, $limit));
        return array_map('intval', $connection->fetchCol($select));
    }

    /**
     * @inheritdoc
     */
    public function claim(int $id): ?array
    {
        $connection = $this->connection();
        $claimed = $connection->update(
            $this->table(),
            [
                'status' => self::STATUS_PROCESSING,
                'attempts' => new \Magento\Framework\DB\Sql\Expression('attempts + 1'),
                'updated_at' => $this->sqlTime($this->now()),
            ],
            ['entity_id = ?' => $id, 'status = ?' => self::STATUS_PENDING]
        );
        if ($claimed !== 1) {
            return null;
        }
        return $this->find($id);
    }

    /**
     * @inheritdoc
     */
    public function markSent(int $id, ?int $points, string $message): void
    {
        $this->set($id, ['status' => self::STATUS_SENT, 'points' => $points, 'last_error' => null]);
    }

    /**
     * @inheritdoc
     */
    public function markRetry(int $id, int $nextAttemptAt, string $error): void
    {
        $this->set($id, [
            'status' => self::STATUS_PENDING,
            'next_attempt_at' => $this->sqlTime($nextAttemptAt),
            'last_error' => mb_substr($error, 0, 500),
        ]);
    }

    /**
     * @inheritdoc
     */
    public function markFailed(int $id, string $error): void
    {
        $this->set($id, ['status' => self::STATUS_FAILED, 'last_error' => mb_substr($error, 0, 500)]);
    }

    /**
     * @inheritdoc
     */
    public function resetForRetry(int $id): bool
    {
        return $this->connection()->update(
            $this->table(),
            [
                'status' => self::STATUS_PENDING,
                'attempts' => 0,
                'next_attempt_at' => $this->sqlTime($this->now()),
                'updated_at' => $this->sqlTime($this->now()),
            ],
            ['entity_id = ?' => $id, 'status = ?' => self::STATUS_FAILED]
        ) === 1;
    }

    /**
     * One row by id.
     *
     * @param int $id
     * @return array|null
     */
    public function find(int $id): ?array
    {
        $select = $this->connection()->select()->from($this->table())->where('entity_id = ?', $id);
        $row = $this->connection()->fetchRow($select);
        return $row ?: null;
    }

    /**
     * All rows of an order, oldest first.
     *
     * @param int $orderId
     * @return array
     */
    public function findByOrder(int $orderId): array
    {
        $select = $this->connection()->select()
            ->from($this->table(), ['entity_id', 'type', 'entity_ref', 'status', 'attempts', 'points', 'last_error'])
            ->where('order_id = ?', $orderId)
            ->order('entity_id ASC');
        return $this->connection()->fetchAll($select);
    }

    /**
     * Update a row.
     *
     * @param int $id
     * @param array $data
     * @return void
     */
    private function set(int $id, array $data): void
    {
        $data['updated_at'] = $this->sqlTime($this->now());
        // Only the worker that claimed the row may finish it.
        $this->connection()->update(
            $this->table(),
            $data,
            ['entity_id = ?' => $id, 'status = ?' => self::STATUS_PROCESSING]
        );
    }

    /**
     * The database connection.
     *
     * @return AdapterInterface
     */
    private function connection(): AdapterInterface
    {
        return $this->resource->getConnection();
    }

    /**
     * The outbox table name.
     *
     * @return string
     */
    private function table(): string
    {
        return $this->resource->getTableName(self::TABLE);
    }

    /**
     * Current unix time.
     *
     * @return int
     */
    private function now(): int
    {
        return time();
    }

    /**
     * Format a unix time for the database.
     *
     * @param int $time
     * @return string UTC datetime
     */
    private function sqlTime(int $time): string
    {
        return gmdate('Y-m-d H:i:s', $time);
    }
}
