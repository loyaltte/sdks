<?php

declare(strict_types=1);

namespace Loyaltte;

/** Checks the `Loyaltte-Signature` header of a webhook delivery. Pass the RAW request body, not re-encoded JSON. */
final class Webhook
{
    public const DEFAULT_TOLERANCE = 300;

    /**
     * Header `t=<unix time>,v1=<hex>[,v1=<hex>]`; signature = hex HMAC-SHA256 of "<t>." + raw body with the
     * signing secret (`whsec_...`). Constant-time compare; `t` more than $tolerance seconds from $now (either way)
     * fails; during a rotation pass both secrets (or accept either v1 in the header). Malformed header: false.
     *
     * @param string|array<int, string> $secretOrSecrets
     */
    public static function verify($secretOrSecrets, string $header, string $rawBody, int $tolerance = self::DEFAULT_TOLERANCE, ?int $now = null): bool
    {
        $secrets = array_values(array_filter(
            is_array($secretOrSecrets) ? $secretOrSecrets : [$secretOrSecrets],
            static function ($s): bool {
                return is_string($s) && $s !== '';
            }
        ));
        if ($secrets === []) {
            return false;
        }
        $now = $now ?? time();
        $t = null;
        $candidates = [];
        if (strlen($header) > 1024) {
            return false;
        }
        foreach (explode(',', $header) as $piece) {
            if (trim($piece) === '') {
                continue;
            }
            $kv = explode('=', trim($piece), 2);
            if (count($kv) !== 2) {
                return false;
            }
            [$key, $value] = $kv;
            if ($key === 't') {
                if ($t !== null || $value === '' || strlen($value) > 12 || !ctype_digit($value)) {
                    return false;
                }
                $t = (int) $value;
            } elseif ($key === 'v1') {
                if (count($candidates) >= 10) {
                    return false;
                }
                $candidates[] = strtolower($value);
            }
            // unknown keys (a future v2) are ignored
        }
        if ($t === null || $candidates === [] || abs($now - $t) > $tolerance) {
            return false;
        }
        $ok = false; // check every pairing, no early exit
        foreach ($secrets as $secret) {
            $expected = hash_hmac('sha256', $t . '.' . $rawBody, $secret);
            foreach ($candidates as $candidate) {
                if (hash_equals($expected, $candidate)) {
                    $ok = true;
                }
            }
        }
        return $ok;
    }

    /**
     * Verify, then decode. Throws WebhookSignatureError when the signature or the JSON is bad.
     *
     * @param string|array<int, string> $secretOrSecrets
     * @return array<string, mixed> {id, type, created_at, account_id, data}
     */
    public static function constructEvent($secretOrSecrets, string $header, string $rawBody, int $tolerance = self::DEFAULT_TOLERANCE, ?int $now = null): array
    {
        if (!self::verify($secretOrSecrets, $header, $rawBody, $tolerance, $now)) {
            throw new WebhookSignatureError('Webhook signature verification failed.');
        }
        $event = json_decode($rawBody, true);
        if (!is_array($event)) {
            throw new WebhookSignatureError('Webhook body is not a JSON object.');
        }
        return $event;
    }
}
