<?php

declare(strict_types=1);

namespace Loyaltte;

/**
 * Signs a customer in for the app SDKs. Your server does this with the identify secret (`lps_...`,
 * Settings > App push); the app only passes the result on.
 */
final class Identity
{
    /**
     * Hex HMAC-SHA256, keyed with the identify secret, of "<customer_id>:<timestamp>:<install_id>" (install-bound,
     * `bind` = "install") or, without an install id, of "<customer_id>:<timestamp>" (`bind` = null, older SDKs).
     * The strings are hashed as the UTF-8 bytes you pass in.
     *
     * @return array{customer_id: string, timestamp: int, signature: string, bind: string|null}
     */
    public static function sign(string $secret, string $customerId, ?string $installId = null, ?int $timestamp = null): array
    {
        if ($secret === '') {
            throw new ValidationError('The identify secret is empty.');
        }
        if ($customerId === '') {
            throw new ValidationError('customer_id is empty.');
        }
        $timestamp = $timestamp ?? time();
        $bound = $installId !== null && $installId !== '';
        $message = $bound ? "{$customerId}:{$timestamp}:{$installId}" : "{$customerId}:{$timestamp}";
        return [
            'customer_id' => $customerId,
            'timestamp' => $timestamp,
            'signature' => hash_hmac('sha256', $message, $secret),
            'bind' => $bound ? 'install' : null,
        ];
    }
}
