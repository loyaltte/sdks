<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model;

use Loyaltte\Connector\Model\Outbox\Repository;
use Loyaltte\Connector\Model\Outbox\StoreInterface;
use Loyaltte\Connector\Model\Support\IdempotencyKey;
use Loyaltte\Connector\Model\Support\PayloadBuilder;
use Magento\Sales\Api\Data\CreditmemoInterface;
use Magento\Sales\Api\Data\OrderInterface;

/**
 * Turns orders and credit memos into outbox rows. Never calls the API: that is the cron's job.
 */
class OrderEnqueuer
{
    public const QUEUED = 'queued';
    public const EXISTS = 'exists';
    public const NOT_CONFIGURED = 'not_configured';
    public const NOTHING_TO_EARN = 'nothing_to_earn';
    public const TOO_OLD = 'too_old';

    /** The API takes bills at most 7 days old; stay a day inside it. */
    private const MAX_AGE_SECONDS = 6 * 86400;

    /** @var Config */
    private $config;

    /** @var Repository */
    private $repository;

    /** @var PayloadBuilder */
    private $builder;

    /** @var DebugLog */
    private $log;

    /**
     * @param Config $config
     * @param Repository $repository
     * @param PayloadBuilder $builder
     * @param DebugLog $log
     */
    public function __construct(Config $config, Repository $repository, PayloadBuilder $builder, DebugLog $log)
    {
        $this->config = $config;
        $this->repository = $repository;
        $this->builder = $builder;
        $this->log = $log;
    }

    /**
     * Queue the bill for an order. The same order again changes nothing.
     *
     * @param OrderInterface $order
     * @param int|null $occurredAt unix time of the sale; now when null
     * @param bool $dryRun only report what would happen
     * @return string one of the class constants
     */
    public function enqueueBill(OrderInterface $order, ?int $occurredAt = null, bool $dryRun = false): string
    {
        $storeId = (int)$order->getStoreId();
        if (!$this->config->isConfigured($storeId)) {
            return self::NOT_CONFIGURED;
        }
        $when = $occurredAt ?? time();
        if (time() - $when > self::MAX_AGE_SECONDS) {
            return self::TOO_OLD;
        }
        $key = IdempotencyKey::forOrder($this->config->installId(), (string)$order->getIncrementId());
        if ($this->repository->exists($key)) {
            return self::EXISTS;
        }
        $payload = $this->builder->bill($this->orderData($order, $when));
        if ($payload === null) {
            return self::NOTHING_TO_EARN;
        }
        if ($dryRun) {
            return self::QUEUED;
        }
        $created = $this->repository->enqueue([
            'type' => StoreInterface::TYPE_BILL,
            'order_id' => (int)$order->getEntityId(),
            'order_increment_id' => (string)$order->getIncrementId(),
            'store_view_id' => $storeId,
            'entity_ref' => (string)$order->getIncrementId(),
            'idempotency_key' => $key,
            'payload' => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        ]);
        $this->log->debug('Queued bill', ['order' => $order->getIncrementId(), 'created' => $created], $storeId);
        return $created ? self::QUEUED : self::EXISTS;
    }

    /**
     * Queue the return for a credit memo (full or partial). It is sent once the order's bill has been recorded.
     *
     * @param CreditmemoInterface $creditmemo
     * @param OrderInterface $order
     * @param bool $dryRun
     * @return string
     */
    public function enqueueReturn(CreditmemoInterface $creditmemo, OrderInterface $order, bool $dryRun = false): string
    {
        $storeId = (int)$order->getStoreId();
        if (!$this->config->isConfigured($storeId)) {
            return self::NOT_CONFIGURED;
        }
        $key = IdempotencyKey::forCreditmemo($this->config->installId(), (string)$creditmemo->getIncrementId());
        if ($this->repository->exists($key)) {
            return self::EXISTS;
        }
        $payload = $this->builder->creditmemo(
            (string)$order->getIncrementId(),
            (string)$creditmemo->getIncrementId(),
            $creditmemo->getGrandTotal()
        );
        if ($payload === null) {
            return self::NOTHING_TO_EARN;
        }
        if ($dryRun) {
            return self::QUEUED;
        }
        $created = $this->repository->enqueue([
            'type' => StoreInterface::TYPE_RETURN,
            'order_id' => (int)$order->getEntityId(),
            'order_increment_id' => (string)$order->getIncrementId(),
            'store_view_id' => $storeId,
            'entity_ref' => (string)$creditmemo->getIncrementId(),
            'idempotency_key' => $key,
            'payload' => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        ]);
        return $created ? self::QUEUED : self::EXISTS;
    }

    /**
     * The plain-array view of an order that PayloadBuilder reads.
     *
     * @param OrderInterface $order
     * @param int $when
     * @return array
     */
    private function orderData(OrderInterface $order, int $when): array
    {
        $storeId = (int)$order->getStoreId();
        $address = $order->getBillingAddress();
        $items = [];
        foreach ($order->getItems() as $item) {
            if ($item->getParentItemId()) {
                continue;
            }
            $items[] = [
                'sku' => $item->getSku(),
                'name' => $item->getName(),
                'qty' => $item->getQtyOrdered(),
                'row_total_incl_tax' => $item->getRowTotalInclTax() ?? $item->getRowTotal(),
                'discount' => $item->getDiscountAmount(),
            ];
        }
        return [
            'loyaltte_store_id' => $this->config->loyaltteStoreId($storeId),
            'increment_id' => $order->getIncrementId(),
            'grand_total' => $order->getGrandTotal(),
            'shipping_incl_tax' => $order->getShippingInclTax(),
            'occurred_at' => gmdate('Y-m-d\TH:i:s', $when) . '+00:00',
            'phone' => $address ? $address->getTelephone() : null,
            'email' => $order->getCustomerEmail(),
            'items' => $items,
        ];
    }
}
