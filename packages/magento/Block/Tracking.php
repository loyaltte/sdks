<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Block;

use Loyaltte\Connector\Model\Config;
use Magento\Framework\View\Element\Template;
use Magento\Framework\View\Element\Template\Context;

/**
 * The loyaltte.js website snippet, when switched on for the store view.
 */
class Tracking extends Template
{
    /** @var Config */
    private $config;

    /**
     * @param Context $context
     * @param Config $config
     * @param array $data
     */
    public function __construct(Context $context, Config $config, array $data = [])
    {
        parent::__construct($context, $data);
        $this->config = $config;
    }

    /**
     * Attributes of the script tag, or an empty array when tracking is off.
     *
     * @return array
     */
    public function getScriptAttributes(): array
    {
        $storeId = (int)$this->_storeManager->getStore()->getId();
        if (!$this->config->isTrackingEnabled($storeId)) {
            return [];
        }
        return [
            'async' => 'async',
            'src' => $this->config->appUrl($storeId) . '/loyaltte.js',
            'data-key' => $this->config->publishableKey($storeId),
            'data-endpoint' => $this->config->baseUrl($storeId) . '/api/v1',
        ];
    }
}
