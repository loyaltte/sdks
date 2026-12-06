<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Block\Adminhtml\System\Config;

use Magento\Backend\Block\Template\Context;
use Magento\Config\Block\System\Config\Form\Field;
use Magento\Framework\Data\Form\Element\AbstractElement;

/**
 * "Check the key" button on the settings page.
 */
class TestConnection extends Field
{
    /** @var string */
    protected $_template = 'Loyaltte_Connector::system/config/test_connection.phtml';

    /**
     * @param Context $context
     * @param array $data
     */
    public function __construct(Context $context, array $data = [])
    {
        parent::__construct($context, $data);
    }

    /**
     * @inheritdoc
     */
    protected function _getElementHtml(AbstractElement $element)
    {
        return $this->_toHtml();
    }

    /**
     * @inheritdoc
     */
    public function render(AbstractElement $element)
    {
        $element->unsScope()->unsCanUseWebsiteValue()->unsCanUseDefaultValue();
        return parent::render($element);
    }

    /**
     * Where the button posts to.
     *
     * @return string
     */
    public function getTestUrl(): string
    {
        return $this->getUrl('loyaltte/connection/test');
    }

    /**
     * The website being configured (0 = default scope).
     *
     * @return int
     */
    public function getWebsiteId(): int
    {
        return (int)$this->getRequest()->getParam('website', 0);
    }
}
