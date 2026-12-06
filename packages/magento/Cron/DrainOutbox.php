<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Cron;

use Loyaltte\Connector\Model\DebugLog;
use Loyaltte\Connector\Model\Outbox\Dispatcher;

/**
 * Every minute: send the due outbox rows.
 */
class DrainOutbox
{
    private const BATCH = 50;

    /** @var Dispatcher */
    private $dispatcher;

    /** @var DebugLog */
    private $log;

    /**
     * @param Dispatcher $dispatcher
     * @param DebugLog $log
     */
    public function __construct(Dispatcher $dispatcher, DebugLog $log)
    {
        $this->dispatcher = $dispatcher;
        $this->log = $log;
    }

    /**
     * Run once.
     *
     * @return void
     */
    public function execute(): void
    {
        $summary = $this->dispatcher->run(self::BATCH, time());
        if (array_sum($summary) > 0) {
            $this->log->debug('Outbox run', $summary);
        }
    }
}
