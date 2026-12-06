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

    /** Money as text: digits with an optional decimal part (rules/server.json > money.accepted_input). */
    private const DECIMAL_PATTERN = '/^\d+(\.\d+)?\z/';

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
     * The amount of a bill, preview or return, and of each item, must be a decimal string ("4200.00"); a number,
     * a sign, an exponent, a comma or an empty string is refused before anything is sent. Floats anywhere else
     * in the body that hold money are refused too.
     *
     * @param array<string|int, mixed> $body
     */
    protected static function assertMoney(array $body): void
    {
        self::requireMoney($body['amount'] ?? null, 'amount');
        if (isset($body['items'])) {
            if (!is_array($body['items'])) {
                throw new ValidationError('items must be a list.', null, 'INVALID_ARGUMENT', ['items' => 'invalid']);
            }
            foreach ($body['items'] as $i => $item) {
                if (is_array($item) && array_key_exists('amount', $item)) {
                    self::requireMoney($item['amount'], "items[{$i}].amount");
                }
            }
        }
        self::assertNoFloatMoney($body);
    }

    /** @param mixed $value */
    private static function requireMoney($value, string $field): void
    {
        if (!is_string($value) || preg_match(self::DECIMAL_PATTERN, $value) !== 1) {
            throw new ValidationError("{$field} must be a decimal string such as \"4200.00\", not a number.", null, 'INVALID_ARGUMENT', [$field => 'must be a decimal string']);
        }
    }

    /** @param array<string|int, mixed> $body */
    private static function assertNoFloatMoney(array $body, string $path = ''): void
    {
        foreach ($body as $k => $v) {
            $here = $path === '' ? (string) $k : $path . '.' . $k;
            if (is_array($v)) {
                self::assertNoFloatMoney($v, $here);
            } elseif (is_float($v) && in_array($k, self::DECIMAL_FIELDS, true)) {
                throw new ValidationError("{$here} must be a decimal string such as \"4200.00\", not a float.", null, 'INVALID_ARGUMENT', [$here => 'Pass a string, not a float.']);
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
            throw new ValidationError('idempotency_key must be 1 to 255 printable characters.', null, 'INVALID_ARGUMENT', ['idempotency_key' => 'invalid']);
        }
        return $key;
    }

    protected static function id(string $id, string $what): string
    {
        if ($id === '') {
            throw new ValidationError("{$what} is empty.", null, 'INVALID_ARGUMENT', [$what => 'required']);
        }
        if (preg_match('/^\.+\z/', $id) === 1) {
            throw new ValidationError("{$what} is not valid.", null, 'INVALID_ARGUMENT', [$what => 'invalid']);
        }
        return rawurlencode($id);
    }
}
