<?php

declare(strict_types=1);

namespace Loyaltte\Tests;

use Loyaltte\Http\CurlTransport;
use Loyaltte\Loyaltte;
use Loyaltte\ValidationError;
use PHPUnit\Framework\TestCase;

/** Real HTTP against a PHP built-in server (tests/stub/router.php). */
final class CurlTransportTest extends TestCase
{
    /** @var resource|null */
    private static $proc;
    /** @var int */
    private static $port;

    public static function setUpBeforeClass(): void
    {
        $sock = stream_socket_server('tcp://127.0.0.1:0');
        self::$port = (int) substr((string) stream_socket_get_name($sock, false), strrpos((string) stream_socket_get_name($sock, false), ':') + 1);
        fclose($sock);
        @unlink(sys_get_temp_dir() . '/loyaltte-stub-count');
        self::$proc = proc_open([PHP_BINARY, '-S', '127.0.0.1:' . self::$port, __DIR__ . '/stub/router.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        for ($i = 0; $i < 50; $i++) {
            $c = @fsockopen('127.0.0.1', self::$port);
            if ($c) {
                fclose($c);
                return;
            }
            usleep(100000);
        }
        self::fail('stub server did not start');
    }

    public static function tearDownAfterClass(): void
    {
        if (is_resource(self::$proc)) {
            proc_terminate(self::$proc);
            proc_close(self::$proc);
        }
    }

    private function client(): Loyaltte
    {
        return new Loyaltte('lyt_test_FAKEFAKE', ['base_url' => 'http://127.0.0.1:' . self::$port, 'sleep' => static function (float $s): void {
        }]);
    }

    public function testRoundTripOverRealHttp(): void
    {
        $r = $this->client()->customers->lookup(['phone' => '9876543210']);
        self::assertTrue($r['found']);
        self::assertSame('Bearer lyt_test_FAKEFAKE', $r['auth']);
        self::assertSame('php/0.1.2', $r['sdk']);
    }

    public function testBillRetriedOverRealHttpWithSameKey(): void
    {
        $r = $this->client()->bills->create(['bill_number' => 'B1', 'amount' => '10.00']);
        self::assertSame(2, $r['attempts']);
        self::assertTrue($r['same_key']);
    }

    public function testCurlErrnoClassification(): void
    {
        foreach ([51, 58, 60, 77, 83] as $errno) {
            self::assertTrue(CurlTransport::isTlsFailure($errno), (string) $errno);
            self::assertFalse(CurlTransport::isNeverReached($errno), (string) $errno);
        }
        foreach ([5, 6, 7, 35] as $errno) {
            self::assertTrue(CurlTransport::isNeverReached($errno), (string) $errno);
            self::assertFalse(CurlTransport::isTlsFailure($errno), (string) $errno);
        }
        foreach ([28, 52, 56] as $errno) { // timeout, empty reply, receive error: ambiguous
            self::assertFalse(CurlTransport::isNeverReached($errno), (string) $errno);
            self::assertFalse(CurlTransport::isTlsFailure($errno), (string) $errno);
        }
    }

    public function testBaseUrlMustBeHttps(): void
    {
        $this->expectException(ValidationError::class);
        new Loyaltte('lyt_test_x', ['base_url' => 'http://example.com']);
    }
}
