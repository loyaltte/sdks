<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Api;

/**
 * What the module needs from Loyaltte. One implementation (Client) wraps the PHP SDK.
 */
interface ClientInterface
{
    /**
     * Record a bill. The same idempotency key and body again returns the first answer.
     *
     * @param int $storeId Magento store view id (picks the website's key)
     * @param array $body
     * @param string $idempotencyKey
     * @return array
     * @throws ApiException
     */
    public function createBill(int $storeId, array $body, string $idempotencyKey): array;

    /**
     * Record a return.
     *
     * @param int $storeId
     * @param array $body
     * @param string $idempotencyKey
     * @return array
     * @throws ApiException
     */
    public function createReturn(int $storeId, array $body, string $idempotencyKey): array;

    /**
     * Check a key: account, mode, scopes and stores. Pass a key to test one that is not saved yet.
     *
     * @param int $websiteId
     * @param string|null $secretKey
     * @param string|null $baseUrl API URL typed on the page and not saved yet
     * @return array
     * @throws ApiException
     */
    public function checkKey(int $websiteId, ?string $secretKey = null, ?string $baseUrl = null): array;

    /**
     * Points balance for a customer reference (phone or email), or null when Loyaltte does not know them.
     *
     * @param int $storeId
     * @param array $ref
     * @return array|null
     * @throws ApiException
     */
    public function pointsFor(int $storeId, array $ref): ?array;
}
