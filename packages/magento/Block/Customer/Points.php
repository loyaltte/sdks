<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Block\Customer;

use Loyaltte\Connector\Model\Api\ApiException;
use Loyaltte\Connector\Model\Api\ClientInterface;
use Loyaltte\Connector\Model\Config;
use Loyaltte\Connector\Model\DebugLog;
use Loyaltte\Connector\Model\Support\Phone;
use Magento\Customer\Model\Session;
use Magento\Framework\App\CacheInterface;
use Magento\Framework\View\Element\Template;
use Magento\Framework\View\Element\Template\Context;

/**
 * The signed-in customer's points, looked up by phone (or email), cached for at most 60 seconds.
 */
class Points extends Template
{
    public const CACHE_TAG = 'LOYALTTE';
    private const CACHE_SECONDS = 60;

    /** @var Session */
    private $session;

    /** @var ClientInterface */
    private $client;

    /** @var Config */
    private $config;

    /** @var CacheInterface */
    private $cache;

    /** @var DebugLog */
    private $log;

    /** @var array<string, mixed>|null */
    private $result;

    /**
     * @param Context $context
     * @param Session $session
     * @param ClientInterface $client
     * @param Config $config
     * @param CacheInterface $cache
     * @param DebugLog $log
     * @param array $data
     */
    public function __construct(
        Context $context,
        Session $session,
        ClientInterface $client,
        Config $config,
        CacheInterface $cache,
        DebugLog $log,
        array $data = []
    ) {
        parent::__construct($context, $data);
        $this->session = $session;
        $this->client = $client;
        $this->config = $config;
        $this->cache = $cache;
        $this->log = $log;
    }

    /**
     * Points data, or null when it could not be shown. Keys: state (ok|unknown|unavailable), balance, ...
     *
     * @return array
     */
    public function getPoints(): array
    {
        if ($this->result !== null) {
            return $this->result;
        }
        $storeId = (int)$this->_storeManager->getStore()->getId();
        $customer = $this->session->getCustomer();
        $cacheId = 'loyaltte_points_' . $storeId . '_' . (int)$customer->getId();
        $cached = $this->cache->load($cacheId);
        if ($cached !== false && $cached !== null) {
            $data = json_decode((string)$cached, true);
            if (is_array($data)) {
                return $this->result = $data;
            }
        }
        $billing = $customer->getDefaultBillingAddress();
        $ref = Phone::customerRef($billing ? $billing->getTelephone() : null, $customer->getEmail());
        if (!$this->config->isMyPointsEnabled($storeId) || !$this->config->isConfigured($storeId) || $ref === null) {
            return $this->result = ['state' => 'unavailable'];
        }
        try {
            $points = $this->client->pointsFor($storeId, $ref);
        } catch (ApiException $e) {
            $this->log->error('My points lookup failed', ['status' => $e->getStatus(), 'error' => $e->getMessage()]);
            return $this->result = ['state' => 'unavailable'];
        }
        $this->result = $points === null ? ['state' => 'unknown'] : ['state' => 'ok'] + $points;
        $this->cache->save((string)json_encode($this->result), $cacheId, [self::CACHE_TAG], self::CACHE_SECONDS);
        return $this->result;
    }
}
