<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Observer;

use Loyaltte\Connector\Model\DebugLog;
use Loyaltte\Connector\Model\OrderEnqueuer;
use Magento\Framework\Event\Observer;
use Magento\Framework\Event\ObserverInterface;

/**
 * sales_order_creditmemo_save_after: queue the return (full or partial). Never breaks the save.
 */
class EnqueueReturn implements ObserverInterface
{
    /** @var OrderEnqueuer */
    private $enqueuer;

    /** @var DebugLog */
    private $log;

    /**
     * @param OrderEnqueuer $enqueuer
     * @param DebugLog $log
     */
    public function __construct(OrderEnqueuer $enqueuer, DebugLog $log)
    {
        $this->enqueuer = $enqueuer;
        $this->log = $log;
    }

    /**
     * @inheritdoc
     */
    public function execute(Observer $observer)
    {
        try {
            $creditmemo = $observer->getEvent()->getData('creditmemo');
            if (!$creditmemo || $creditmemo->getOrigData('entity_id')) {
                return;
            }
            $this->enqueuer->enqueueReturn($creditmemo, $creditmemo->getOrder());
        } catch (\Throwable $e) {
            $this->log->error('Could not queue the return', ['error' => $e->getMessage()]);
        }
    }
}
