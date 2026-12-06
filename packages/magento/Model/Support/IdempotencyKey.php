<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Support;

/**
 * Idempotency keys. Same scheme as the WooCommerce plugin, with an `mg-` prefix.
 */
class IdempotencyKey
{
    /**
     * A new random install id (8 hex characters), saved once and then stable.
     *
     * @return string
     */
    public static function newInstallId(): string
    {
        return bin2hex(random_bytes(4));
    }

    /**
     * Key for an order's bill.
     *
     * @param string $installId
     * @param string $incrementId
     * @return string
     */
    public static function forOrder(string $installId, string $incrementId): string
    {
        return self::build($installId, 'order', $incrementId);
    }

    /**
     * Key for a credit memo's return.
     *
     * @param string $installId
     * @param string $incrementId
     * @return string
     */
    public static function forCreditmemo(string $installId, string $incrementId): string
    {
        return self::build($installId, 'creditmemo', $incrementId);
    }

    /**
     * Build and bound a key (the API allows 255 characters).
     *
     * @param string $installId
     * @param string $kind
     * @param string $incrementId
     * @return string
     */
    private static function build(string $installId, string $kind, string $incrementId): string
    {
        return substr('mg-' . $installId . '-' . $kind . '-' . $incrementId, 0, 255);
    }
}
