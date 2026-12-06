<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Api;

use Loyaltte\Connector\Model\Config;
use Loyaltte\Connector\Model\Support\Mask;
use Loyaltte\Loyaltte;
use Loyaltte\LoyaltteError;
use Magento\Store\Model\StoreManagerInterface;

/**
 * The ONE place that talks to the Loyaltte PHP SDK. Aligning with a new SDK version touches only this file.
 *
 * The SDK retries inline; here it is limited to zero retries because the outbox does the retrying, with
 * backoff, between cron runs (a cron must not sleep for minutes).
 */
class Client implements ClientInterface
{
    /** @var Config */
    private $config;

    /** @var MagentoTransport */
    private $transport;

    /** @var StoreManagerInterface */
    private $storeManager;

    /**
     * @param Config $config
     * @param MagentoTransport $transport
     * @param StoreManagerInterface $storeManager
     */
    public function __construct(Config $config, MagentoTransport $transport, StoreManagerInterface $storeManager)
    {
        $this->config = $config;
        $this->transport = $transport;
        $this->storeManager = $storeManager;
    }

    /**
     * @inheritdoc
     */
    public function createBill(int $storeId, array $body, string $idempotencyKey): array
    {
        return $this->call(function (Loyaltte $sdk) use ($body, $idempotencyKey): array {
            return $sdk->bills->create($body, $idempotencyKey);
        }, $this->sdkForStore($storeId));
    }

    /**
     * @inheritdoc
     */
    public function createReturn(int $storeId, array $body, string $idempotencyKey): array
    {
        return $this->call(function (Loyaltte $sdk) use ($body, $idempotencyKey): array {
            return $sdk->returns->create($body, $idempotencyKey);
        }, $this->sdkForStore($storeId));
    }

    /**
     * @inheritdoc
     */
    public function checkKey(int $websiteId, ?string $secretKey = null, ?string $baseUrl = null): array
    {
        $store = $this->storeManager->getWebsite($websiteId)->getDefaultStore();
        $storeId = $store ? (int)$store->getId() : 0;
        $key = $secretKey !== null && $secretKey !== '' ? $secretKey : $this->config->secretKey($storeId);
        $sdk = $this->build($key, $storeId, $baseUrl);
        return $this->call(function (Loyaltte $sdk): array {
            return $sdk->key->retrieve();
        }, $sdk);
    }

    /**
     * @inheritdoc
     */
    public function pointsFor(int $storeId, array $ref): ?array
    {
        $sdk = $this->sdkForStore($storeId);
        return $this->call(function (Loyaltte $sdk) use ($ref): ?array {
            $found = $sdk->customers->lookup($ref);
            if (empty($found['found']) || empty($found['customer']['id'])) {
                return null;
            }
            $points = $sdk->customers->points((string)$found['customer']['id']);
            return [
                'balance' => (int)($points['balance'] ?? 0),
                'lifetime_earned' => (int)($points['lifetime_earned'] ?? 0),
                'expiring_soon' => (int)($points['expiring_soon'] ?? 0),
                'tier' => isset($found['customer']['tier']) ? (string)$found['customer']['tier'] : null,
                'program' => isset($found['customer']['program']) ? (string)$found['customer']['program'] : null,
            ];
        }, $sdk);
    }

    /**
     * Run an SDK call and turn every SDK failure into an ApiException that holds no secret.
     *
     * @param callable $fn
     * @param Loyaltte $sdk
     * @return mixed
     * @throws ApiException
     */
    private function call(callable $fn, Loyaltte $sdk)
    {
        try {
            return $fn($sdk);
        } catch (LoyaltteError $e) {
            $status = $e instanceof \Loyaltte\ConnectionError ? null : $e->status;
            throw new ApiException(
                Mask::text($e->getMessage()),
                $status,
                $e->errorCode,
                $e->retryAfter !== null ? (float)$e->retryAfter : null
            );
        }
    }

    /**
     * The SDK client for a store view's website key.
     *
     * @param int $storeId
     * @return Loyaltte
     * @throws ApiException
     */
    private function sdkForStore(int $storeId): Loyaltte
    {
        return $this->build($this->config->secretKey($storeId), $storeId);
    }

    /**
     * Build the SDK client.
     *
     * @param string $key
     * @param int $storeId
     * @param string|null $baseUrl
     * @return Loyaltte
     * @throws ApiException
     */
    private function build(string $key, int $storeId, ?string $baseUrl = null): Loyaltte
    {
        if ($key === '') {
            throw new ApiException('No Loyaltte secret key is saved for this store.', 0, 'NOT_CONFIGURED');
        }
        try {
            return new Loyaltte($key, [
                'base_url' => $baseUrl !== null && $baseUrl !== '' ? rtrim($baseUrl, '/') : $this->config->baseUrl($storeId),
                'timeout' => 20,
                'max_retries' => 0,
                'transport' => $this->transport,
            ]);
        } catch (LoyaltteError $e) {
            throw new ApiException(Mask::text($e->getMessage()), 0, 'NOT_CONFIGURED');
        }
    }
}
