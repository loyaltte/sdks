<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Test\Unit\Model\Outbox;

use Loyaltte\Connector\Model\Api\ApiException;
use Loyaltte\Connector\Model\Api\ClientInterface;
use Loyaltte\Connector\Model\Outbox\Dispatcher;
use Loyaltte\Connector\Model\Outbox\ResultListenerInterface;
use Loyaltte\Connector\Model\Outbox\StoreInterface;
use Loyaltte\Connector\Model\Support\RetryPolicy;
use Loyaltte\Connector\Test\Unit\Model\Outbox\Fake\FakeClient;
use Loyaltte\Connector\Test\Unit\Model\Outbox\Fake\FakeListener;
use Loyaltte\Connector\Test\Unit\Model\Outbox\Fake\MemoryStore;
use PHPUnit\Framework\TestCase;

class DispatcherTest extends TestCase
{
    private MemoryStore $store;
    private FakeClient $client;
    private FakeListener $listener;
    private Dispatcher $dispatcher;

    protected function setUp(): void
    {
        $this->store = new MemoryStore();
        $this->client = new FakeClient();
        $this->listener = new FakeListener();
        $this->dispatcher = new Dispatcher($this->store, $this->client, new RetryPolicy(), $this->listener);
    }

    public function testSendsABillAndRecordsPoints(): void
    {
        $this->store->add(1);
        $summary = $this->dispatcher->run(10, 100);
        self::assertSame(1, $summary['sent']);
        self::assertSame('sent', $this->store->rows[1]['status']);
        self::assertSame(12, $this->store->rows[1]['points']);
        self::assertSame([1], $this->listener->sent);
        self::assertSame([['bill', 'mg-x-bill-1']], $this->client->calls);
    }

    public function testReturnsGoToTheReturnsEndpoint(): void
    {
        $this->store->add(2, 'return');
        $this->dispatcher->run(10, 100);
        self::assertSame([['return', 'mg-x-return-2']], $this->client->calls);
    }

    public function testRowAlreadyClaimedByAnotherCronIsNotSent(): void
    {
        $this->store->add(1);
        // Cron A listed the row as due, then cron B claimed it before A could.
        $ids = $this->store->dueIds(10, 100);
        self::assertNotNull($this->store->claim($ids[0]));
        self::assertNull($this->store->claim($ids[0]));
        // A full run while the row is "processing" sends nothing.
        $summary = $this->dispatcher->run(10, 100);
        self::assertSame([], $this->client->calls);
        self::assertSame(0, array_sum($summary));
    }

    public function testTwoOverlappingRunsSendEachRowOnce(): void
    {
        $this->store->add(1);
        $this->store->add(2);
        // Run B starts inside run A's API call and sees the same due list.
        $inner = null;
        $this->client->onCall = function () use (&$inner) {
            if ($inner === null) {
                $inner = new Dispatcher($this->store, $this->client, new RetryPolicy(), new FakeListener());
                $inner->run(10, 100);
            }
            return ['points_earned' => 1];
        };
        $this->dispatcher->run(10, 100);
        $keys = array_column($this->client->calls, 1);
        self::assertSame(array_unique($keys), $keys, 'no idempotency key was sent twice');
        self::assertCount(2, $keys);
    }

    public function testServerErrorIsRetriedWithBackoffAndRetryAfter(): void
    {
        $this->store->add(1);
        $this->client->onCall = static function () {
            throw new ApiException('busy', 429, null, 300.0);
        };
        $summary = $this->dispatcher->run(10, 1000);
        self::assertSame(1, $summary['retry']);
        self::assertSame('pending', $this->store->rows[1]['status']);
        self::assertSame(1300, $this->store->rows[1]['next']);
        self::assertSame([], $this->listener->failed);
        // Not due yet at 1200, due at 1300.
        self::assertSame([], $this->store->dueIds(10, 1200));
        self::assertSame([1], $this->store->dueIds(10, 1300));
    }

    public function testNetworkErrorIsRetried(): void
    {
        $this->store->add(1);
        $this->client->onCall = static function () {
            throw new ApiException('down', null);
        };
        self::assertSame(1, $this->dispatcher->run(10, 0)['retry']);
    }

    public function testClientErrorStopsAndTellsTheListener(): void
    {
        $this->store->add(1);
        $this->client->onCall = static function () {
            throw new ApiException('bad amount', 400);
        };
        $summary = $this->dispatcher->run(10, 0);
        self::assertSame(1, $summary['failed']);
        self::assertSame('failed', $this->store->rows[1]['status']);
        self::assertSame([1], $this->listener->failed);
    }

    public function testGivesUpAfterTheAttemptCap(): void
    {
        $this->store->add(1);
        $this->client->onCall = static function () {
            throw new ApiException('down', 503);
        };
        for ($i = 0; $i < RetryPolicy::MAX_ATTEMPTS; $i++) {
            $this->dispatcher->run(10, 2000000000 + $i * 100000);
        }
        self::assertSame('failed', $this->store->rows[1]['status']);
        self::assertSame(RetryPolicy::MAX_ATTEMPTS, $this->store->rows[1]['attempts']);
        self::assertCount(RetryPolicy::MAX_ATTEMPTS, $this->client->calls);
    }

    public function testUnexpectedErrorFailsTheRowWithoutLeakingDetail(): void
    {
        $this->store->add(1);
        $this->client->onCall = static function () {
            throw new \RuntimeException('boom for a@b.co');
        };
        $this->dispatcher->run(10, 0);
        self::assertSame('failed', $this->store->rows[1]['status']);
        self::assertStringNotContainsString('a@b.co', $this->store->rows[1]['error']);
    }

    public function testSameIdempotencyKeyOnEveryAttempt(): void
    {
        $this->store->add(1);
        $n = 0;
        $this->client->onCall = static function () use (&$n) {
            if (++$n < 3) {
                throw new ApiException('busy', 503);
            }
            return ['points_earned' => 5];
        };
        for ($t = 0; $t < 3; $t++) {
            $this->dispatcher->run(10, 2000000000 + $t * 100000);
        }
        self::assertCount(1, array_unique(array_column($this->client->calls, 1)));
        self::assertSame('sent', $this->store->rows[1]['status']);
    }
}
