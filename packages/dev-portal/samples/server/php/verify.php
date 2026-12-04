<?php
// region verify
/** `$header` is Loyaltte-Signature ("t=<unix time>,v1=<hex>[,v1=<hex>]"); `$rawBody` is the body exactly as received. */
function verifyLoyaltteSignature(string $secret, string $header, string $rawBody, ?int $now = null): bool
{
    $now ??= time();
    $t = null;
    $candidates = [];
    foreach (explode(',', $header) as $piece) {
        [$key, $value] = array_pad(explode('=', trim($piece), 2), 2, '');
        if ($key === 't') { $t = ctype_digit($value) ? (int) $value : null; }
        if ($key === 'v1') { $candidates[] = $value; }
    }
    if ($t === null || abs($now - $t) > 300) { return false; } // missing, or older than five minutes: a replay
    $expected = hash_hmac('sha256', "{$t}." . $rawBody, $secret);
    foreach ($candidates as $candidate) { // either, during a rotation
        if (hash_equals($expected, $candidate)) { return true; }
    }
    return false;
}
// endregion
