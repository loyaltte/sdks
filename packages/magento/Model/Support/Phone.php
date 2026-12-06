<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Support;

/**
 * Customer identity for the Loyaltte API: an Indian mobile as 10 digits, else the email.
 */
class Phone
{
    /**
     * Normalise an Indian mobile number to 10 digits (+91 and 0 prefixes dropped), or null if it is not one.
     *
     * @param string|null $raw
     * @return string|null
     */
    public static function normalize(?string $raw): ?string
    {
        $digits = preg_replace('/\D+/', '', (string)$raw);
        if ($digits === null || $digits === '') {
            return null;
        }
        if (strlen($digits) === 12 && strpos($digits, '91') === 0) {
            $digits = substr($digits, 2);
        } elseif (strlen($digits) === 11 && $digits[0] === '0') {
            $digits = substr($digits, 1);
        } elseif (strlen($digits) === 13 && strpos($digits, '091') === 0) {
            $digits = substr($digits, 3);
        }
        return preg_match('/^[6-9]\d{9}$/', $digits) === 1 ? $digits : null;
    }

    /**
     * The customer reference for a bill: phone first, else email, else null (walk-in).
     *
     * @param string|null $phone
     * @param string|null $email
     * @return array|null
     */
    public static function customerRef(?string $phone, ?string $email): ?array
    {
        $normalized = self::normalize($phone);
        if ($normalized !== null) {
            return ['phone' => $normalized];
        }
        $email = strtolower(trim((string)$email));
        if ($email !== '' && strlen($email) <= 254 && filter_var($email, FILTER_VALIDATE_EMAIL) !== false) {
            return ['email' => $email];
        }
        return null;
    }
}
