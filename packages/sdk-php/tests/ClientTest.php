<?php

declare(strict_types=1);

namespace Loyaltte\Tests;

use Loyaltte\ApiError;
use Loyaltte\AuthenticationError;
use Loyaltte\ConflictError;
use Loyaltte\ConnectionError;
use Loyaltte\Http\TransportException;
use Loyaltte\Http\TransportInterface;
use Loyaltte\Loyaltte;
use Loyaltte\LoyaltteError;
use Loyaltte\NotFoundError;
use Loyaltte\PermissionError;
use Loyaltte\RateLimitError;
use Loyaltte\ValidationError;
use Loyaltte\Version;
use PHPUnit\Framework\TestCase;

/** Scripted transport: each entry is an array response or a TransportException; records every request. */
final class FakeTransport implements TransportInterface
{
    /** @var array<int, mixed> */
    public $script;
    /** @var array<int, array<string, mixed>> */
    public $requests = [];

    /** @param array<int, mixed> $script */
    public function __construct(array $script)
    {
        $this->script = $script;
    }

    public function send(string $method, string $url, array $headers, ?string $body, float $timeout): array
    {
        $this->requests[] = ['method' => $method, 'url' => $url, 'headers' => $headers, 'body' => $body];
        $next = array_shift($this->script);
        if ($next instanceof \Throwable) {
            throw $next;
        }
        return $next;
    }

    public function header(int $i, string $name): ?string
    {
        foreach ($this->requests[$i]['headers'] as $h) {
            if (stripos($h, $name . ':') === 0) {
                return trim(substr($h, strlen($name) + 1));
            }
        }
        return null;
    }
}

final class ClientTest extends TestCase
{
    private const KEY = 'lyt_test_FAKEFAKEFAKEFAKE';

    /** @param array<string, mixed>|string $body @param array<string, string> $headers @return array<string, mixed> */
    private static function res(int $status, $body = [], array $headers = []): array
    {
        return ['status' => $status, 'headers' => $headers, 'body' => is_string($body) ? $body : json_encode($body)];
    }

    /** @param array<int, mixed> $script @param array<string, mixed> $opts @return array{0: Loyaltte, 1: FakeTransport, 2: \ArrayObject} */
    private function client(array $script, array $opts = []): array
    {
        $t = new FakeTransport($script);
        $sleeps = new \ArrayObject();
        $c = new Loyaltte(self::KEY, $opts + [
            'transport' => $t,
            'sleep' => static function (float $s) use ($sleeps): void {
                $sleeps[] = $s;
            },
        ]);
        return [$c, $t, $sleeps];
    }

    public function testRefusesPublishableAndIdentifyKeys(): void
    {
        foreach (['lak_abc123', 'lps_abc123'] as $k) {
            try {
                new Loyaltte($k);
                self::fail('accepted ' . $k);
            } catch (LoyaltteError $e) {
                self::assertSame('INVALID_KEY', $e->errorCode);
                self::assertStringNotContainsString($k, $e->getMessage());
            }
        }
        $this->expectException(LoyaltteError::class);
        new Loyaltte('');
    }

    public function testRefusesCleartextBaseUrl(): void
    {
        $this->expectException(ValidationError::class);
        new Loyaltte(self::KEY, ['base_url' => 'http://api.example.com']);
    }

    public function testSendsAuthAndSdkHeaders(): void
    {
        [$c, $t] = $this->client([self::res(200, ['key_id' => 'k'])]);
        self::assertSame(['key_id' => 'k'], $c->key->retrieve());
        self::assertSame('GET', $t->requests[0]['method']);
        self::assertSame('https://api.loyaltte.com/v1/key', $t->requests[0]['url']);
        self::assertSame('Bearer ' . self::KEY, $t->header(0, 'Authorization'));
        self::assertSame('php/' . Version::VERSION, $t->header(0, 'X-Loyaltte-SDK'));
    }

    public function testCustomerLookupAndRetrieve(): void
    {
        [$c, $t] = $this->client([self::res(200, ['found' => true]), self::res(200, ['id' => 'x']), self::res(200, ['balance' => 5])]);
        $c->customers->lookup(['phone' => '98765 43210']);
        $c->customers->retrieve('a/b');
        $c->customers->points('abc');
        self::assertSame('https://api.loyaltte.com/v1/customers/lookup?phone=98765%2043210', $t->requests[0]['url']);
        self::assertSame('https://api.loyaltte.com/v1/customers/a%2Fb', $t->requests[1]['url']);
        self::assertSame('https://api.loyaltte.com/v1/customers/abc/points', $t->requests[2]['url']);
        foreach ([[], ['phone' => '1', 'email' => 'a@b.c'], ['name' => 'x']] as $bad) {
            try {
                $c->customers->lookup($bad);
                self::fail('accepted');
            } catch (ValidationError $e) {
                self::assertTrue(true);
            }
        }
    }

    public function testVisitorsIdentify(): void
    {
        [$c, $t] = $this->client([self::res(200, ['status' => 'linked'])]);
        $c->visitors->identify(['anonymous_id' => 'v_1', 'phone' => '9876543210']);
        self::assertSame('POST', $t->requests[0]['method']);
        self::assertSame('{"anonymous_id":"v_1","phone":"9876543210"}', $t->requests[0]['body']);
    }

    public function testEventsAreChunkedAt100AndAggregated(): void
    {
        [$c, $t] = $this->client([
            self::res(200, ['accepted' => 100, 'duplicates' => 0, 'rejected' => [], 'dropped_properties' => []]),
            self::res(200, ['accepted' => 99, 'duplicates' => 1, 'rejected' => [['index' => 2]], 'dropped_properties' => []]),
        ]);
        $events = [];
        for ($i = 0; $i < 200; $i++) {
            $events[] = ['id' => "e$i", 'type' => 'page_viewed', 'anonymous_id' => 'v_12345678'];
        }
        $r = $c->events->send($events);
        self::assertCount(2, $t->requests);
        self::assertCount(100, json_decode((string) $t->requests[0]['body'], true)['events']);
        self::assertSame(199, $r['accepted']);
        self::assertSame(1, $r['duplicates']);
        self::assertCount(1, $r['rejected']);
    }

    public function testEventsAlsoSplitByBodySize(): void
    {
        [$c, $t] = $this->client([self::res(200, ['accepted' => 1]), self::res(200, ['accepted' => 1]), self::res(200, ['accepted' => 1])]);
        $big = str_repeat('x', 30000);
        $c->events->send([
            ['id' => 'a', 'type' => 't', 'properties' => ['v' => $big]],
            ['id' => 'b', 'type' => 't', 'properties' => ['v' => $big]],
            ['id' => 'c', 'type' => 't', 'properties' => ['v' => $big]],
        ]);
        foreach ($t->requests as $r) {
            self::assertLessThanOrEqual(Loyaltte::MAX_BODY_BYTES, strlen((string) $r['body']));
        }
        self::assertGreaterThanOrEqual(2, count($t->requests));
    }

    public function testBillsReuseTheSameIdempotencyKeyAcrossRetries(): void
    {
        [$c, $t, $sleeps] = $this->client([
            self::res(503, ['error' => ['code' => 'UNAVAILABLE', 'message' => 'later']]),
            new TransportException('timed out'),
            self::res(201, ['bill_id' => 'b1']),
        ]);
        $r = $c->bills->create(['bill_number' => 'B1', 'amount' => '4200.00']);
        self::assertSame('b1', $r['bill_id']);
        self::assertCount(3, $t->requests);
        $key = $t->header(0, 'Idempotency-Key');
        self::assertMatchesRegularExpression('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', (string) $key);
        self::assertSame($key, $t->header(1, 'Idempotency-Key'));
        self::assertSame($key, $t->header(2, 'Idempotency-Key'));
        self::assertCount(2, $sleeps);
    }

    public function testCallerKeyIsUsedAndTwoCallsGetDifferentGeneratedKeys(): void
    {
        [$c, $t] = $this->client([self::res(201), self::res(201), self::res(201)]);
        $c->bills->create(['amount' => '1'], 'order-77');
        self::assertSame('order-77', $t->header(0, 'Idempotency-Key'));
        $c->returns->create(['bill_number' => 'B', 'return_number' => 'R', 'amount' => '1.00']);
        $c->returns->create(['bill_number' => 'B', 'return_number' => 'R', 'amount' => '1.00']);
        self::assertNotSame($t->header(1, 'Idempotency-Key'), $t->header(2, 'Idempotency-Key'));
        $this->expectException(ValidationError::class);
        $c->bills->create(['amount' => '1'], "bad\r\nkey");
    }

    public function testNonIdempotentPostIsNotRetriedAfter500(): void
    {
        [$c, $t] = $this->client([self::res(500, ['error' => ['code' => 'X', 'message' => 'boom']]), self::res(200, [])]);
        try {
            $c->events->send([['id' => 'a', 'type' => 't']]);
            self::fail('expected ApiError');
        } catch (ApiError $e) {
            self::assertSame(500, $e->status);
        }
        self::assertCount(1, $t->requests);
    }

    public function testNonIdempotentPostRetriedOnConnectErrorAndOn429WithRetryAfter(): void
    {
        [$c, $t, $sleeps] = $this->client([
            new TransportException('no route', true),
            self::res(429, ['error' => ['code' => 'RATE', 'message' => 'slow']], ['retry-after' => '2']),
            self::res(200, ['status' => 'linked']),
        ]);
        $c->visitors->identify(['anonymous_id' => 'v_1', 'phone' => '1']);
        self::assertCount(3, $t->requests);
        self::assertGreaterThanOrEqual(2.0, $sleeps[1]);
    }

    public function testTlsFailureIsNeverRetriedForAnyOperation(): void
    {
        $calls = [
            'GET' => fn (Loyaltte $c) => $c->customers->lookup(['phone' => '9876543210']),
            'bill POST' => fn (Loyaltte $c) => $c->bills->create(['bill_number' => 'B1', 'amount' => '10.00']),
            'event POST' => fn (Loyaltte $c) => $c->events->send([['id' => 'a', 'type' => 't']]),
        ];
        foreach ($calls as $name => $call) {
            [$c, $t, $sleeps] = $this->client([new TransportException('curl 60: self signed', true, null, true), self::res(200, [])]);
            try {
                $call($c);
                self::fail($name . ': expected ConnectionError');
            } catch (ConnectionError $e) {
                self::assertNull($e->status, $name);
                self::assertSame('TLS_VERIFICATION_FAILED', $e->errorCode, $name);
                self::assertStringContainsString('CA bundle', $e->getMessage());
                self::assertStringNotContainsString(self::KEY, $e->getMessage());
            }
            self::assertCount(1, $t->requests, $name);
            self::assertCount(0, $sleeps, $name);
        }
    }

    public function testNonIdempotentPostNotRetriedOnTimeoutOrBare429(): void
    {
        [$c, $t] = $this->client([new TransportException('timed out', false)]);
        try {
            $c->visitors->identify(['anonymous_id' => 'v_1', 'phone' => '9876543210']);
            self::fail();
        } catch (ConnectionError $e) {
            self::assertCount(1, $t->requests);
        }
        [$c, $t] = $this->client([self::res(429, ['error' => ['code' => 'R', 'message' => 'm']])]);
        $this->expectException(RateLimitError::class);
        try {
            $c->visitors->identify(['anonymous_id' => 'v_1', 'phone' => '9876543210']);
        } finally {
            self::assertCount(1, $t->requests);
        }
    }

    public function testGetIsRetriedAndHonoursRetryAfter(): void
    {
        [$c, $t, $sleeps] = $this->client([
            self::res(429, [], ['retry-after' => '3']),
            self::res(502, []),
            self::res(200, ['key_id' => 'k']),
        ]);
        $c->key->retrieve();
        self::assertCount(3, $t->requests);
        self::assertSame(3.0, $sleeps[0]);
        self::assertLessThanOrEqual(2.0, $sleeps[1]); // full jitter, attempt 1: <= base * 2
    }

    public function testBackoffIsCappedAndGivesUpAfterMaxRetries(): void
    {
        $script = array_fill(0, 3, self::res(503, ['error' => ['code' => 'U', 'message' => 'down']]));
        [$c, $t, $sleeps] = $this->client($script, ['max_retries' => 2]);
        try {
            $c->key->retrieve();
            self::fail();
        } catch (ApiError $e) {
            self::assertSame(503, $e->status);
        }
        self::assertCount(3, $t->requests);
        self::assertCount(2, $sleeps);
        $c2 = $this->client(array_fill(0, 12, self::res(503)), ['max_retries' => 11]);
        try {
            $c2[0]->key->retrieve();
        } catch (ApiError $e) {
        }
        foreach ($c2[2] as $s) {
            self::assertLessThanOrEqual(60.0, $s);
        }
    }

    public function testNonRetryableStatusIsNotRetried(): void
    {
        [$c, $t] = $this->client([self::res(404, ['error' => ['code' => 'NOT_FOUND', 'message' => 'no']])]);
        $this->expectException(NotFoundError::class);
        try {
            $c->customers->retrieve('x');
        } finally {
            self::assertCount(1, $t->requests);
        }
    }

    /** @return array<string, array{0: int, 1: class-string}> */
    public function errorMap(): array
    {
        return [
            '400' => [400, ValidationError::class],
            '422' => [422, ValidationError::class],
            '401' => [401, AuthenticationError::class],
            '403' => [403, PermissionError::class],
            '404' => [404, NotFoundError::class],
            '409' => [409, ConflictError::class],
            '413' => [413, ApiError::class],
        ];
    }

    /**
     * @dataProvider errorMap
     * @param class-string $class
     */
    public function testErrorMapping(int $status, string $class): void
    {
        [$c] = $this->client([self::res($status, ['error' => ['code' => 'THE_CODE', 'message' => 'Nope.', 'requestId' => 'req_1', 'fields' => ['amount' => 'bad']]])]);
        try {
            $c->customers->retrieve('x');
            self::fail();
        } catch (LoyaltteError $e) {
            self::assertInstanceOf($class, $e);
            self::assertSame($status, $e->status);
            self::assertSame('THE_CODE', $e->errorCode);
            self::assertSame('Nope.', $e->getMessage());
            self::assertSame('req_1', $e->requestId);
            self::assertSame(['amount' => 'bad'], $e->fields);
        }
    }

    public function testRateLimitCarriesRetryAfter(): void
    {
        [$c] = $this->client([self::res(429, ['error' => ['code' => 'RATE', 'message' => 'slow']], ['retry-after' => '7'])], ['max_retries' => 0]);
        try {
            $c->key->retrieve();
            self::fail();
        } catch (RateLimitError $e) {
            self::assertSame(7.0, $e->retryAfter);
        }
    }

    public function testNetworkFailureBecomesConnectionError(): void
    {
        [$c] = $this->client([new TransportException('down'), new TransportException('down')], ['max_retries' => 1]);
        $this->expectException(ConnectionError::class);
        $c->key->retrieve();
    }

    public function testFloatMoneyIsRefused(): void
    {
        [$c, $t] = $this->client([]);
        foreach ([
            fn () => $c->bills->create(['bill_number' => 'B', 'amount' => 4200.0]),
            fn () => $c->bills->preview(['amount' => '1', 'items' => [['name' => 'x', 'amount' => 10.5]]]),
            fn () => $c->returns->create(['bill_number' => 'B', 'return_number' => 'R', 'amount' => 0.1]),
        ] as $call) {
            try {
                $call();
                self::fail('accepted a float');
            } catch (ValidationError $e) {
                self::assertStringContainsString('decimal string', $e->getMessage());
            }
        }
        self::assertCount(0, $t->requests);
    }

    public function testMoneyStringsAreSentUnchanged(): void
    {
        [$c, $t] = $this->client([self::res(201, [])]);
        $c->bills->create(['bill_number' => 'B', 'amount' => '4200.00', 'items' => [['name' => 'x', 'amount' => '4200.00', 'quantity' => 1]]]);
        self::assertStringContainsString('"amount":"4200.00"', (string) $t->requests[0]['body']);
    }

    public function testSecretNeverInDebugOutputOrErrors(): void
    {
        [$c] = $this->client([self::res(401, ['error' => ['code' => 'AUTH', 'message' => 'Bad key ' . self::KEY]])]);
        self::assertStringNotContainsString(self::KEY, print_r($c, true));
        ob_start();
        var_dump($c, $c->customers);
        $dump = (string) ob_get_clean();
        self::assertStringNotContainsString(self::KEY, $dump);
        try {
            $c->key->retrieve();
            self::fail();
        } catch (AuthenticationError $e) {
            self::assertStringNotContainsString(self::KEY, $e->getMessage());
            self::assertStringNotContainsString(self::KEY, print_r($e, true));
        }
        try {
            serialize($c);
            self::fail();
        } catch (\LogicException $e) {
            self::assertStringNotContainsString(self::KEY, $e->getMessage());
        }
        // transport errors that echo the key are scrubbed too
        [$c] = $this->client([new TransportException('oops ' . self::KEY)], ['max_retries' => 0]);
        try {
            $c->key->retrieve();
        } catch (ConnectionError $e) {
            self::assertStringNotContainsString(self::KEY, $e->getMessage());
        }
    }

    public function testUnexpectedTransportThrowableBecomesScrubbedConnectionError(): void
    {
        [$c] = $this->client([new \RuntimeException('adapter blew up ' . self::KEY)]);
        try {
            $c->key->retrieve();
            self::fail();
        } catch (ConnectionError $e) {
            self::assertStringNotContainsString(self::KEY, print_r($e, true));
            self::assertNull($e->getPrevious());
        }
    }

    public function testFailedBillCarriesItsIdempotencyKey(): void
    {
        [$c, $t] = $this->client([new TransportException('x'), new TransportException('x')], ['max_retries' => 1]);
        try {
            $c->bills->create(['amount' => '1.00']);
            self::fail();
        } catch (ConnectionError $e) {
            self::assertSame($t->header(0, 'Idempotency-Key'), $e->idempotencyKey);
        }
    }

    public function testBadKeyCharactersAndDotIds(): void
    {
        try {
            new Loyaltte("lyt_test_x\r\nX-Evil: 1");
            self::fail();
        } catch (LoyaltteError $e) {
            self::assertSame('INVALID_KEY', $e->errorCode);
            self::assertStringNotContainsString('lyt_test', $e->getMessage());
        }
        [$c] = $this->client([]);
        $this->expectException(ValidationError::class);
        $c->customers->points('..');
    }

    public function testMoneyMustBeADecimalString(): void
    {
        [$c, $t] = $this->client([]);
        foreach (['4,200.10', '', '-5', '1e3', ' 1', 1000] as $bad) {
            try {
                $c->returns->create(['bill_number' => 'B', 'return_number' => 'R', 'amount' => $bad]);
                self::fail('accepted ' . var_export($bad, true));
            } catch (ValidationError $e) {
                self::assertNull($e->status);
                self::assertSame('INVALID_ARGUMENT', $e->errorCode);
                self::assertArrayHasKey('amount', $e->fields);
            }
        }
        self::assertCount(0, $t->requests);
    }

    public function testLocalRefusalsHaveNoStatusAndTheInvalidArgumentCode(): void
    {
        [$c, $t] = $this->client([]);
        foreach ([
            fn () => $c->customers->points('...'),
            fn () => $c->events->send([]),
            fn () => $c->visitors->identify(['anonymous_id' => 'v_1']),
            fn () => $c->bills->create(['amount' => '1.00'], str_repeat('k', 256)),
        ] as $call) {
            try {
                $call();
                self::fail('accepted');
            } catch (ValidationError $e) {
                self::assertNull($e->status);
                self::assertSame('INVALID_ARGUMENT', $e->errorCode);
            }
        }
        self::assertCount(0, $t->requests);
    }

    public function testRetryAfterBeyondTheSleepBudgetEndsTheCall(): void
    {
        [$c, $t, $sleeps] = $this->client([
            self::res(429, ['error' => ['code' => 'TOO_MANY_REQUESTS']], ['retry-after' => '200']),
            self::res(429, ['error' => ['code' => 'TOO_MANY_REQUESTS']], ['retry-after' => '200']),
            self::res(200, []),
        ]);
        try {
            $c->key->retrieve();
            self::fail();
        } catch (RateLimitError $e) {
            self::assertSame(200.0, $e->retryAfter);
        }
        self::assertCount(2, $t->requests);
        self::assertSame([200.0], $sleeps->getArrayCopy());
    }

    public function testSecretKeyIsNotInVarExport(): void
    {
        [$c] = $this->client([]);
        $p = new \ReflectionProperty(Loyaltte::class, 'secretKey');
        $p->setAccessible(true);
        self::assertStringNotContainsString(self::KEY, var_export($p->getValue($c), true));
        self::assertStringNotContainsString(self::KEY, json_encode($c) ?: '');
        self::assertStringNotContainsString(self::KEY, print_r($c, true));
    }
}
