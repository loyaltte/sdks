<?php

declare(strict_types=1);

namespace Loyaltte\Resource;

use Loyaltte\Loyaltte;
use Loyaltte\ValidationError;

/** @internal */
abstract class AbstractResource
{
    /** Decimal-string fields: a float here would round money. */
    private const DECIMAL_FIELDS = ['amount', 'quantity', 'unit_price', 'price', 'discount', 'tax', 'total', 'subtotal'];

    /** @var Loyaltte */
    protected $client;

    public function __construct(Loyaltte $client)
    {
        $this->client = $client;
    }

    /** @return array<string, mixed> */
    public function __debugInfo(): array
    {
        return [];
    }

    /**
     * Refuse floats in amount/quantity fields anywhere in a body ("4200.00", never 4200.0).
     *
     * @param array<string|int, mixed> $body
     */
    protected static function assertNoFloatMoney(array $body, string $path = ''): void
    {
        foreach ($body as $k => $v) {
            $here = $path === '' ? (string) $k : $path . '.' . $k;
            if (is_array($v)) {
                self::assertNoFloatMoney($v, $here);
            } elseif (is_float($v) && in_array($k, self::DECIMAL_FIELDS, true)) {
                throw new ValidationError("{$here} must be a decimal string such as \"4200.00\", not a float.", null, 'INVALID_MONEY', [$here => 'Pass a string, not a float.']);
            }
        }
    }

    /** UUID v4 for an Idempotency-Key. */
    protected static function uuid4(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        $h = bin2hex($b);
        return substr($h, 0, 8) . '-' . substr($h, 8, 4) . '-' . substr($h, 12, 4) . '-' . substr($h, 16, 4) . '-' . substr($h, 20);
    }

    protected static function cleanKey(?string $key): string
    {
        if ($key === null) {
            return self::uuid4();
        }
        if ($key === '' || strlen($key) > 255 || preg_match('/[\x00-\x1f\x7f]/', $key) === 1) {
            throw new ValidationError('idempotency_key must be 1 to 255 printable characters.');
        }
        return $key;
    }

    protected static function id(string $id, string $what): string
    {
        if ($id === '') {
            throw new ValidationError("{$what} is empty.");
        }
        if ($id === '.' || $id === '..') {
            throw new ValidationError("{$what} is not valid.");
        }
        return rawurlencode($id);
    }
}
