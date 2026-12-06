<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Controller\Adminhtml\Order;

use Loyaltte\Connector\Model\Outbox\Repository;
use Magento\Backend\App\Action;
use Magento\Backend\App\Action\Context;
use Magento\Framework\App\Action\HttpPostActionInterface;

/**
 * Order view "Retry": puts a failed row back in the queue. POST, admin form key, ACL Loyaltte_Connector::retry.
 * The idempotency key stays the same, so a retry can never record the bill twice.
 */
class Retry extends Action implements HttpPostActionInterface
{
    public const ADMIN_RESOURCE = 'Loyaltte_Connector::retry';

    /** @var Repository */
    private $repository;

    /**
     * @param Context $context
     * @param Repository $repository
     */
    public function __construct(Context $context, Repository $repository)
    {
        parent::__construct($context);
        $this->repository = $repository;
    }

    /**
     * @inheritdoc
     */
    public function execute()
    {
        $redirect = $this->resultRedirectFactory->create();
        $orderId = (int)$this->getRequest()->getParam('order_id');
        $rowId = (int)$this->getRequest()->getParam('row_id');
        $row = $this->repository->find($rowId);
        // The row must belong to the order the admin is looking at.
        if ($row !== null && (int)$row['order_id'] === $orderId && $this->repository->resetForRetry($rowId)) {
            $this->messageManager->addSuccessMessage(__('Loyaltte sync queued again. It runs on the next cron cycle.'));
        } else {
            $this->messageManager->addErrorMessage(__('Only a failed Loyaltte sync can be retried.'));
        }
        return $redirect->setPath('sales/order/view', ['order_id' => $orderId]);
    }
}
