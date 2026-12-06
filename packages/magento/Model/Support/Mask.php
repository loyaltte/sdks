<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Support;

/**
 * Masks keys, phone numbers and emails before anything is logged or shown in an error.
 */
class Mask
{
    /**
     * Mask a phone to its last two digits.
     *
     * @param string $phone
     * @return string
     */
    public static function phone(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        return strlen($digits) <= 2 ? '••' : str_repeat('•', max(2, strlen($digits) - 2)) . substr($digits, -2);
    }

    /**
     * Mask an email to its first letter and domain.
     *
     * @param string $email
     * @return string
     */
    public static function email(string $email): string
    {
        $at = strrpos($email, '@');
        if ($at === false || $at === 0) {
            return '•••';
        }
        return mb_substr($email, 0, 1) . '•••' . substr($email, $at);
    }

    /**
     * Scrub API keys, emails and long digit runs (phone numbers) from free text.
     *
     * @param string $text
     * @return string
     */
    public static function text(string $text): string
    {
        $text = (string)preg_replace('/\b(?:lyt_(?:live|test)_|lak_|lps_|whsec_)[A-Za-z0-9_\-]+/', '[key]', $text);
        $text = (string)preg_replace_callback(
            '/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/',
            static function (array $m): string {
                return self::email($m[0]);
            },
            $text
        );
        return (string)preg_replace_callback(
            '/(?<![\d.])\+?\d[\d \-]{8,}\d(?![\d.])/',
            static function (array $m): string {
                return self::phone($m[0]);
            },
            $text
        );
    }

    /**
     * Mask the values of a context array, by key name, then scrub strings.
     *
     * @param array $context
     * @return array
     */
    public static function context(array $context): array
    {
        $out = [];
        foreach ($context as $key => $value) {
            if (in_array(strtolower((string)$key), ['secret', 'secret_key', 'key', 'authorization', 'token'], true)) {
                $out[$key] = '[redacted]';
            } elseif (in_array(strtolower((string)$key), ['phone', 'telephone'], true) && is_string($value)) {
                $out[$key] = self::phone($value);
            } elseif (strtolower((string)$key) === 'email' && is_string($value)) {
                $out[$key] = self::email($value);
            } elseif (is_array($value)) {
                $out[$key] = self::context($value);
            } elseif (is_string($value)) {
                $out[$key] = self::text($value);
            } else {
                $out[$key] = $value;
            }
        }
        return $out;
    }
}
