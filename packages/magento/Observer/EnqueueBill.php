<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Observer;

use Loyaltte\Connector\Model\Config;
use Loyaltte\Connector\Model\DebugLog;
use Loyaltte\Connector\Model\OrderEnqueuer;
use Magento\Framework\Event\Observer;
use Magento\Framework\Event\ObserverInterface;
use Magento\Sales\Model\Order;

/**
 * sales_order_save_after (trigger "order complete") and sales_order_invoice_pay (trigger "invoice paid").
 * Writes an outbox row only; the cron calls the API. Never breaks the save.
 */
class EnqueueBill implements ObserverInterface
{
    /** @var Config */
    private $config;

    /** @var OrderEnqueuer */
    private $enqueuer;

    /** @var DebugLog */
    private $log;

    /**
     * @param Config $config
     * @param OrderEnqueuer $enqueuer
     * @param DebugLog $log
     */
    public function __construct(Config $config, OrderEnqueuer $enqueuer, DebugLog $log)
    {
        $this->config = $config;
        $this->enqueuer = $enqueuer;
        $this->log = $log;
    }

    /**
     * @inheritdoc
     */
    public function execute(Observer $observer)
    {
        try {
            $event = $observer->getEvent();
            $invoice = $event->getData('invoice');
            $order = $invoice ? $invoice->getOrder() : $event->getData('order');
            if (!$order) {
                return;
            }
            $trigger = $this->config->billTrigger((int)$order->getStoreId());
            if ($invoice) {
                if ($trigger !== Config::STATE_INVOICE_PAID) {
                    return;
                }
            } elseif ($trigger !== Config::STATE_COMPLETE
                || $order->getState() !== Order::STATE_COMPLETE
                || $order->getOrigData('state') === Order::STATE_COMPLETE
            ) {
                // Only the moment an order ENTERS complete counts; flapping later changes nothing, and the
                // unique idempotency key would stop a second row anyway.
                return;
            }
            $this->enqueuer->enqueueBill($order);
        } catch (\Throwable $e) {
            $this->log->error('Could not queue the bill', ['error' => $e->getMessage()]);
        }
    }
}
