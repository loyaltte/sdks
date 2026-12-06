<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Outbox;

use Loyaltte\Connector\Model\Api\ApiException;
use Loyaltte\Connector\Model\Api\ClientInterface;
use Loyaltte\Connector\Model\DebugLog;
use Loyaltte\Connector\Model\Support\RetryPolicy;

/**
 * Sends due outbox rows. Safe to run from overlapping crons: a row is claimed with one atomic UPDATE, and
 * only the process that wins it calls the API.
 */
class Dispatcher
{
    /** @var StoreInterface */
    private $store;

    /** @var ClientInterface */
    private $client;

    /** @var RetryPolicy */
    private $policy;

    /** @var ResultListenerInterface */
    private $listener;

    /** @var DebugLog|null */
    private $log;

    /**
     * @param StoreInterface $store
     * @param ClientInterface $client
     * @param RetryPolicy $policy
     * @param ResultListenerInterface $listener
     * @param DebugLog|null $log
     */
    public function __construct(
        StoreInterface $store,
        ClientInterface $client,
        RetryPolicy $policy,
        ResultListenerInterface $listener,
        ?DebugLog $log = null
    ) {
        $this->log = $log;
        $this->store = $store;
        $this->client = $client;
        $this->policy = $policy;
        $this->listener = $listener;
    }

    /**
     * Send what is due.
     *
     * @param int $limit
     * @param int $now unix time
     * @return array
     */
    public function run(int $limit, int $now): array
    {
        $summary = ['sent' => 0, 'retry' => 0, 'failed' => 0, 'skipped' => 0];
        foreach ($this->store->dueIds($limit, $now) as $id) {
            $row = $this->store->claim($id);
            if ($row === null) {
                $summary['skipped']++;
                continue;
            }
            $summary[$this->process($row, $now)]++;
        }
        return $summary;
    }

    /**
     * Send one claimed row and record the outcome.
     *
     * @param array $row
     * @param int $now
     * @return string sent|retry|failed
     */
    private function process(array $row, int $now): string
    {
        $id = (int)$row['entity_id'];
        try {
            $body = json_decode((string)$row['payload'], true);
            if (!is_array($body)) {
                throw new ApiException('The saved request is damaged.', 0, 'BAD_PAYLOAD');
            }
            $response = $row['type'] === StoreInterface::TYPE_RETURN
                ? $this->client->createReturn((int)$row['store_view_id'], $body, (string)$row['idempotency_key'])
                : $this->client->createBill((int)$row['store_view_id'], $body, (string)$row['idempotency_key']);
        } catch (ApiException $e) {
            return $this->handleFailure($row, $e, $now);
        } catch (\Throwable $e) {
            $this->store->markFailed($id, 'Unexpected error, see var/log/system.log');
            $this->unexpected($e);
            $this->listener->onFailed($row, 'Unexpected error, see var/log/system.log');
            return 'failed';
        }
        $points = isset($response['points_earned']) ? (int)$response['points_earned'] : null;
        $this->store->markSent($id, $points, !empty($response['replayed']) ? 'replayed' : 'created');
        $this->listener->onSent($row, $response);
        return 'sent';
    }

    /**
     * Retry with backoff or fail for good, per the retry policy.
     *
     * @param array $row
     * @param ApiException $e
     * @param int $now
     * @return string retry|failed
     */
    private function handleFailure(array $row, ApiException $e, int $now): string
    {
        $id = (int)$row['entity_id'];
        $decision = $this->policy->decide($e->getStatus(), (int)$row['attempts'], $e->getRetryAfter());
        if ($decision['action'] === RetryPolicy::RETRY) {
            $this->store->markRetry($id, $now + $decision['delay'], $e->getMessage());
            return 'retry';
        }
        $this->store->markFailed($id, $e->getMessage());
        $this->listener->onFailed($row, $e->getMessage());
        return 'failed';
    }

    /**
     * Keep the detail of an unexpected error out of the order and the outbox: it goes to the module log only.
     *
     * @param \Throwable $e
     * @return void
     */
    private function unexpected(\Throwable $e): void
    {
        if ($this->log !== null) {
            $this->log->error('Unexpected error while sending', ['error' => $e->getMessage()]);
        }
    }
}
