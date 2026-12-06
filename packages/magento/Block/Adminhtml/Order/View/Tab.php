<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Block\Adminhtml\Order\View;

use Loyaltte\Connector\Model\Outbox\Repository;
use Magento\Backend\Block\Template;
use Magento\Backend\Block\Template\Context;
use Magento\Backend\Block\Widget\Tab\TabInterface;
use Magento\Framework\Registry;

/**
 * "Loyaltte" tab on the admin order view: what was sent, points, and Retry.
 */
class Tab extends Template implements TabInterface
{
    /** @var string */
    protected $_template = 'Loyaltte_Connector::order/tab.phtml';

    /** @var Registry */
    private $registry;

    /** @var Repository */
    private $repository;

    /**
     * @param Context $context
     * @param Registry $registry
     * @param Repository $repository
     * @param array $data
     */
    public function __construct(Context $context, Registry $registry, Repository $repository, array $data = [])
    {
        parent::__construct($context, $data);
        $this->registry = $registry;
        $this->repository = $repository;
    }

    /**
     * Rows for the order on screen.
     *
     * @return array
     */
    public function getRows(): array
    {
        return $this->repository->findByOrder($this->getOrderId());
    }

    /**
     * The order on screen.
     *
     * @return int
     */
    public function getOrderId(): int
    {
        $order = $this->registry->registry('current_order');
        return $order ? (int)$order->getEntityId() : 0;
    }

    /**
     * Where Retry posts to.
     *
     * @return string
     */
    public function getRetryUrl(): string
    {
        return $this->getUrl('loyaltte/order/retry');
    }

    /**
     * Whether this admin may retry.
     *
     * @return bool
     */
    public function canRetry(): bool
    {
        return (bool)$this->_authorization->isAllowed('Loyaltte_Connector::retry');
    }

    /**
     * @inheritdoc
     */
    public function getTabLabel()
    {
        return __('Loyaltte');
    }

    /**
     * @inheritdoc
     */
    public function getTabTitle()
    {
        return __('Loyaltte loyalty sync');
    }

    /**
     * @inheritdoc
     */
    public function canShowTab()
    {
        return $this->getOrderId() > 0 && $this->getRows() !== [];
    }

    /**
     * @inheritdoc
     */
    public function isHidden()
    {
        return !$this->canShowTab();
    }
}
