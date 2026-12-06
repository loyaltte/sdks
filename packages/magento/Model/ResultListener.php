<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model;

use Loyaltte\Connector\Model\Outbox\ResultListenerInterface;
use Loyaltte\Connector\Model\Outbox\StoreInterface;
use Loyaltte\Connector\Model\Support\Mask;
use Magento\Sales\Api\OrderRepositoryInterface;
use Magento\Sales\Api\OrderStatusHistoryRepositoryInterface;

/**
 * Writes the outcome as an order history comment (plain text, no markup).
 */
class ResultListener implements ResultListenerInterface
{
    /** @var OrderRepositoryInterface */
    private $orders;

    /** @var OrderStatusHistoryRepositoryInterface */
    private $history;

    /** @var DebugLog */
    private $log;

    /**
     * @param OrderRepositoryInterface $orders
     * @param OrderStatusHistoryRepositoryInterface $history
     * @param DebugLog $log
     */
    public function __construct(
        OrderRepositoryInterface $orders,
        OrderStatusHistoryRepositoryInterface $history,
        DebugLog $log
    ) {
        $this->orders = $orders;
        $this->history = $history;
        $this->log = $log;
    }

    /**
     * @inheritdoc
     */
    public function onSent(array $row, array $response): void
    {
        if ($row['type'] === StoreInterface::TYPE_RETURN) {
            $taken = (int)($response['points_taken_back'] ?? 0);
            $text = 'Loyaltte: return ' . $row['entity_ref'] . ' recorded'
                . ($taken > 0 ? ', ' . $taken . ' points taken back' : '') . '.';
        } else {
            $points = (int)($response['points_earned'] ?? 0);
            $text = 'Loyaltte: ' . ($points > 0 ? $points . ' points earned' : 'bill recorded, no points earned')
                . (!empty($response['replayed']) ? ' (already recorded)' : '') . '.';
        }
        $this->comment($row, $text);
    }

    /**
     * @inheritdoc
     */
    public function onFailed(array $row, string $error): void
    {
        $what = $row['type'] === StoreInterface::TYPE_RETURN ? 'return' : 'bill';
        $this->comment(
            $row,
            'Loyaltte: could not record the ' . $what . ' (' . $error . '). Use Retry in the Loyaltte tab.'
        );
    }

    /**
     * Add a plain-text comment to the order, never failing the cron.
     *
     * @param array $row
     * @param string $text
     * @return void
     */
    private function comment(array $row, string $text): void
    {
        try {
            $text = mb_substr(strip_tags(Mask::text($text)), 0, 400);
            $order = $this->orders->get((int)$row['order_id']);
            $this->history->save($order->addCommentToStatusHistory($text, false, false));
        } catch (\Throwable $e) {
            $this->log->error('Could not add the order comment', ['order_id' => $row['order_id'], 'error' => $e->getMessage()]);
        }
    }
}
