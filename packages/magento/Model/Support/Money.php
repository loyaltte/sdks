<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Support;

/**
 * Money and quantity as decimal strings, the way the Loyaltte API wants them (never floats on the wire).
 */
class Money
{
    /**
     * Two-decimal string for an amount.
     *
     * @param string|int|float|null $value
     * @return string
     */
    public static function format($value): string
    {
        $rounded = round((float)$value, 2);
        if ($rounded == 0.0) {
            return '0.00';
        }
        return number_format($rounded, 2, '.', '');
    }

    /**
     * Quantity as a decimal string without trailing zeros ("2", "1.5").
     *
     * @param string|int|float|null $value
     * @return string
     */
    public static function quantity($value): string
    {
        $text = rtrim(rtrim(number_format((float)$value, 4, '.', ''), '0'), '.');
        return $text === '' ? '0' : $text;
    }
}
