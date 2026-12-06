<?php
// region sign
/**
 * Hex HMAC-SHA256, keyed with your identify secret, of "<customerId>:<timestamp>:<installId>".
 * Pass $installId = null for the older plain form "<customerId>:<timestamp>".
 */
function signLoyaltteIdentity(string $identifySecret, string $customerId, ?string $installId, ?int $timestamp = null): array
{
    if ($installId !== null && strpos($installId, ':') !== false) {
        throw new InvalidArgumentException("installId must not contain ':' (it separates the signed parts)");
    }
    $timestamp ??= time();
    $message = $installId ? "{$customerId}:{$timestamp}:{$installId}" : "{$customerId}:{$timestamp}";
    $signature = hash_hmac('sha256', $message, $identifySecret);
    return ['customerId' => $customerId, 'timestamp' => $timestamp, 'signature' => $signature];
}
// endregion
