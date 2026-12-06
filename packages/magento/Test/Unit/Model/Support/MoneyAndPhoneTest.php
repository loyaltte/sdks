<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Test\Unit\Model\Support;

use Loyaltte\Connector\Model\Support\Money;
use Loyaltte\Connector\Model\Support\Phone;
use PHPUnit\Framework\TestCase;

class MoneyAndPhoneTest extends TestCase
{
    /**
     * @dataProvider amounts
     */
    public function testMoneyIsADecimalStringWithTwoPlaces($in, string $out): void
    {
        self::assertSame($out, Money::format($in));
    }

    public static function amounts(): array
    {
        return [
            ['4200', '4200.00'], ['4200.5', '4200.50'], ['0.005', '0.01'], ['19.999', '20.00'],
            [null, '0.00'], ['-0.001', '0.00'], [1234567.891, '1234567.89'], ['0.1', '0.10'],
        ];
    }

    public function testQuantityDropsTrailingZeros(): void
    {
        self::assertSame('2', Money::quantity('2.0000'));
        self::assertSame('1.5', Money::quantity(1.5));
        self::assertSame('0', Money::quantity(null));
    }

    /**
     * @dataProvider phones
     */
    public function testPhoneIsNormalisedToTenDigits(?string $in, ?string $out): void
    {
        self::assertSame($out, Phone::normalize($in));
    }

    public static function phones(): array
    {
        return [
            ['9876543210', '9876543210'], ['+91 98765 43210', '9876543210'], ['09876543210', '9876543210'],
            ['91-9876543210', '9876543210'], ['+919876543210', '9876543210'], ['(987) 654-3210', '9876543210'],
            ['1234567890', null], ['+1 415 555 0100', null], ['98765', null], ['', null], [null, null],
        ];
    }

    public function testCustomerRefPrefersPhoneThenEmailThenWalkIn(): void
    {
        self::assertSame(['phone' => '9876543210'], Phone::customerRef('+91 9876543210', 'A@b.co'));
        self::assertSame(['email' => 'a@b.co'], Phone::customerRef('12', ' A@B.co '));
        self::assertNull(Phone::customerRef('12', 'not-an-email'));
        self::assertNull(Phone::customerRef(null, null));
    }
}
